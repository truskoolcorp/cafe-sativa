const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { stagePreviewActivityPrompts } = require('../lib/events/stage-preview-activity-prompts.ts')

const roomId = '5cafe000-0000-4000-8000-000000000001'
const startsAt = '2026-12-10T06:00:00Z'
const start = Date.parse(startsAt)
const opens = start - 900_000
const closes = start + 1_020_000
const scope = { roomId, startsAt, start, opens, closes, now: opens }
const encode = (overrides = {}) => JSON.stringify({
  roomId, startsAt,
  plan: { doorsAtMs: opens - start, roomClosesAtMs: closes - start, cues: [
    { id: 'mood', kind: 'poll', prompt: 'What would you like next?', opensAtMs: -60_000, closesAtMs: -1_000, revealsAtMs: -1_000,
      options: [{ id: 'a', label: 'Acoustic sets' }, { id: 'b', label: 'Spoken word' }, { id: 'c', label: 'Interviews' }] },
    { id: 'instrument', kind: 'trivia', prompt: 'What instrument accompanied the performance?', opensAtMs: 130_000, closesAtMs: 150_000, revealsAtMs: 160_000, correctOptionId: 'a',
      options: [{ id: 'a', label: 'Acoustic guitar', privateNote: 'never serialize' }, { id: 'b', label: 'Piano' }] },
  ] },
  ...overrides,
})
const env = { VERCEL_ENV: 'preview', STAGE_STAFF_PREVIEW_ACTIVITIES_ENABLED: 'true', STAGE_STAFF_PREVIEW_ACTIVITY_PLAN: encode() }
const read = (offset, customEnv = env) => stagePreviewActivityPrompts(customEnv, { ...scope, now: start + offset })

test('time-boxes rehearsal prompts and returns a boundary without revealing future copy or answers', () => {
  assert.deepEqual(read(-900_000), { prompt: null, next: start - 60_000 })
  const poll = read(-60_000)
  assert.equal(poll.prompt.id, 'mood')
  assert.equal(poll.next, start - 1_000)
  assert.doesNotMatch(JSON.stringify(poll), /instrument|Acoustic guitar/)
  assert.deepEqual(read(-1_000), { prompt: null, next: start + 130_000 })
  const trivia = read(130_000)
  assert.equal(trivia.prompt.id, 'instrument')
  assert.doesNotMatch(JSON.stringify(trivia), /correctOptionId|privateNote|mood/)
  assert.deepEqual(read(160_000), { prompt: null, next: null })
  assert.equal(read(1_020_000), null)
  assert.equal(read(-900_001), null)
})

test('stays off without authorized Preview configuration or an exact matching room, start and window', () => {
  for (const customEnv of [
    {},
    { ...env, VERCEL_ENV: 'production' },
    { ...env, STAGE_STAFF_PREVIEW_ACTIVITIES_ENABLED: 'false' },
    ...['{', ' '.repeat(16_385), encode({ roomId: 'other-room' }), encode({ startsAt: '2026-12-11T06:00:00Z' }),
      encode({ plan: { ...JSON.parse(encode()).plan, roomClosesAtMs: 1_020_001 } })]
      .map(raw => ({ ...env, STAGE_STAFF_PREVIEW_ACTIVITY_PLAN: raw })),
  ]) assert.equal(read(-60_000, customEnv), null)
})

test('the protected page resolves the prompt after sign-in and staff window checks only', () => {
  const page = readFileSync(require.resolve('../app/stage/rehearsal/page.tsx'), 'utf8')
  const guard = page.indexOf('if (!invitation) notFound()')
  const call = page.indexOf('stagePreviewActivityPrompts(process.env')
  assert(guard >= 0 && guard < call)
  assert.match(page, /slot && staffWindow && staffInboxOpen\s*\? stagePreviewActivityPrompts/)
})
