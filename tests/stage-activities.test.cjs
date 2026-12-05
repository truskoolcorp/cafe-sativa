const assert = require('node:assert/strict')
const { test } = require('node:test')
const { validStageProgram, validStageActivityPlan, stageActivityForAudience, stageActivityTally } = require('../lib/events/stage-program.ts')

const poll = {
  id: 'opening-poll', kind: 'poll', prompt: 'What set would you like next?',
  opensAtMs: -10_000, closesAtMs: -1_000, revealsAtMs: -1_000,
  options: [{ id: 'a', label: 'Acoustic' }, { id: 'b', label: 'Interview' }],
}
const trivia = {
  id: 'closing-trivia', kind: 'trivia', prompt: 'Which instrument accompanied the performance?',
  opensAtMs: 120_000, closesAtMs: 130_000, revealsAtMs: 132_000, correctOptionId: 'a',
  options: [{ id: 'a', label: 'Acoustic guitar', reviewerNote: 'private' }, { id: 'b', label: 'Piano' }],
}
const plan = { doorsAtMs: -15_000, roomClosesAtMs: 145_000, cues: [poll, trivia] }

test('a show can omit an activity plan but cannot carry a broken one', () => {
  const program = {
    id: 'sample-show', slug: 'sample-show', title: 'Sample', performer: 'Artist', state: 'preview',
    prerecorded: true, media: { video: '/video', poster: '/poster', accessibleLabel: 'Artist' },
    interaction: { mode: 'local_rehearsal' }, ctas: [],
  }
  assert.equal(validStageProgram(program), true)
  assert.equal(validStageProgram({ ...program, interaction: { ...program.interaction, activityPlan: plan } }), true)
  assert.equal(validStageProgram({ ...program, interaction: { ...program.interaction, activityPlan: { ...plan, roomClosesAtMs: 0 } } }), false)
})

test('one ordered cue accepts chat responses at a time and every reveal is inside room hours', () => {
  assert.equal(validStageActivityPlan(plan), true)
  for (const cues of [[trivia, poll], [poll, { ...trivia, id: poll.id }], [poll, { ...trivia, opensAtMs: -1_001 }],
    [{ ...poll, opensAtMs: -15_001 }], [poll, { ...trivia, revealsAtMs: 145_000 }],
    [poll, { ...trivia, opensAtMs: 120_000.5 }], [null], Array(1)]) {
    assert.equal(validStageActivityPlan({ ...plan, cues }), false)
  }
})

test('fails closed for ambiguous options, bad trivia answers, or malformed inputs', () => {
  for (const cue of [{ ...poll, correctOptionId: 'a' }, { ...trivia, correctOptionId: 'unknown' },
    { ...poll, options: [{ id: 'a', label: 'Acoustic' }, { id: 'b', label: 'Ａcoustic' }] },
    { ...poll, options: [{ id: 'a', label: 'Acoustic' }, { id: 'a', label: 'Piano' }] },
    { ...poll, prompt: 'Question\nextra line' }, { ...poll, options: Array(2) }]) {
    const invalid = { ...plan, cues: [cue] }
    assert.equal(validStageActivityPlan(invalid), false)
    assert.deepEqual(stageActivityForAudience(invalid, 0), [])
  }
})

test('future prompts, private fields, and trivia answer IDs stay out of the audience projection', () => {
  assert.deepEqual(stageActivityForAudience(plan, -10_001), [])
  const preShow = stageActivityForAudience(plan, -10_000)
  assert.equal(preShow.length, 1)
  assert.equal(preShow[0].phase, 'open')
  const confirm = new Set([trivia.id])
  assert.equal(stageActivityForAudience(plan, 129_999, confirm).at(-1).phase, 'open')
  const closed = stageActivityForAudience(plan, 130_000, confirm).at(-1)
  assert.equal(closed.phase, 'closed')
  assert.equal(Object.hasOwn(closed, 'correctOptionId'), false)
  assert.equal(Object.hasOwn(closed.options[0], 'reviewerNote'), false)
  assert.equal(Object.hasOwn(stageActivityForAudience(plan, 132_000).at(-1), 'correctOptionId'), false)
  const revealed = stageActivityForAudience(plan, 132_000, confirm).at(-1)
  assert.equal(revealed.phase, 'revealed')
  assert.equal(revealed.correctOptionId, 'a')
  assert.deepEqual(stageActivityForAudience(plan, 145_000, confirm), [])
  assert.deepEqual(stageActivityForAudience(plan, NaN, confirm), [])
})

const scope = {
  programId: 'sample-program', roomId: 'sample-room', cueId: trivia.id, offsetMs: 132_000,
  confirmedReveals: new Set([trivia.id]), complete: true,
}
const row = (messageId, overrides = {}) => ({
  messageId, programId: scope.programId, roomId: scope.roomId, attendeeId: 'first-attendee',
  role: 'signed_in_attendee', visible: true, offsetMs: 120_000, text: ' A ', ...overrides,
})

test('tally uses the earliest valid stand-alone choice per scoped attendee and returns only totals', () => {
  const rows = [
    row('later-message', { offsetMs: 125_000, text: 'b' }), row('first-message'),
    row('second-message', { attendeeId: 'second-attendee', text: 'b' }),
    row('first-message'),
    row('guest-message', { attendeeId: 'guest', role: 'guest' }), row('staff-message', { attendeeId: 'staff', role: 'staff' }),
    row('hidden-message', { attendeeId: 'hidden', visible: false }), row('other-room', { attendeeId: 'other', roomId: 'elsewhere' }),
    row('other-show', { attendeeId: 'other-show', programId: 'elsewhere' }),
    row('early-message', { attendeeId: 'early', offsetMs: 119_999 }),
    row('late-message', { attendeeId: 'late', offsetMs: 130_000 }),
    row('qa-message', { attendeeId: 'qa', text: 'Q: Is the answer A?' }),
    row('ordinary-chat', { attendeeId: 'ordinary', text: 'I think the answer is A' }),
  ]
  const expected = { cueId: trivia.id, total: 2, counts: [{ optionId: 'a', count: 1 }, { optionId: 'b', count: 1 }] }
  assert.deepEqual(stageActivityTally(plan, scope, rows), expected)
  assert.deepEqual(stageActivityTally(plan, scope, rows.toReversed()), expected)
})

test('tally holds until confirmed reveal and rejects incomplete or contradictory evidence', () => {
  assert.equal(stageActivityTally(plan, { ...scope, offsetMs: 131_999 }, [row('one')]), null)
  assert.equal(stageActivityTally(plan, { ...scope, confirmedReveals: new Set() }, [row('one')]), null)
  assert.equal(stageActivityTally(plan, { ...scope, complete: false }, [row('one')]), null)
  assert.equal(stageActivityTally(plan, { ...scope, confirmedReveals: null }, [row('one')]), null)
  assert.equal(stageActivityTally(plan, scope, Array(5_001)), null)
  assert.equal(stageActivityTally(plan, scope, [row('one'), row('one', { text: 'b' })]), null)
  const tied = stageActivityTally(plan, scope, [row('second', { text: 'b' }), row('first')])
  assert.deepEqual(tied.counts, [{ optionId: 'a', count: 1 }, { optionId: 'b', count: 0 }])
})

test('a conflicting message holds the tally even when one copy would not count', () => {
  for (const changed of [{ visible: false }, { text: 'ordinary chat' }, { offsetMs: 130_000 }, { role: 'staff' }]) {
    const conflict = [row('same'), row('same', changed)]
    assert.equal(stageActivityTally(plan, scope, conflict), null)
    assert.equal(stageActivityTally(plan, scope, conflict.toReversed()), null)
  }
  assert.equal(stageActivityTally(plan, scope, [row('invalid', { attendeeId: '' })]), null)
})

test('a reused message ID cannot be counted when show or room identity disagrees', () => {
  for (const changed of [{ programId: 'other-show' }, { roomId: 'other-room' }]) {
    const conflict = [row('same'), row('same', changed)]
    assert.equal(stageActivityTally(plan, scope, conflict), null)
    assert.equal(stageActivityTally(plan, scope, conflict.toReversed()), null)
  }
  assert.equal(stageActivityTally(plan, scope, [row('valid'), row('wrong', { roomId: 'other-room' })]).total, 1)
})

test('a declared-complete snapshot cannot contain a gap or an unreadable scope', () => {
  for (const rows of [[null], Array(1), [row('missing-program', { programId: undefined })], [row('missing-room', { roomId: '' })]]) {
    assert.equal(stageActivityTally(plan, scope, rows), null)
  }
  assert.equal(stageActivityTally(plan, scope, []).total, 0)
})
