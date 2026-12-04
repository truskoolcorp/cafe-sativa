const assert = require('node:assert/strict')
const { test } = require('node:test')
const { validStageProgram, validStageActivityPlan, stageActivityForAudience } = require('../lib/events/stage-program.ts')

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
