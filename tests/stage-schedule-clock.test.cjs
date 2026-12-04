const assert = require('node:assert/strict')
const test = require('node:test')
const { stageAudienceSchedule, stageLobbyPhase, stageAudiencePhase } = require('../lib/events/stage-lobby.ts')

const utc = '2026-12-01T06:00:00.000Z'
const when = Date.parse(utc)

test('the approved UTC kickoff and the equivalent local offset have identical Stage boundaries', () => {
  const schedule = stageAudienceSchedule(utc, 99_700)
  assert.equal(schedule.kickoff, when)
  for (const value of ['2026-12-01T00:00:00-06:00', '2026-12-01T06:00:00+00:00', '2026-12-01T06:00:00.000000Z']) {
    assert.deepEqual(stageAudienceSchedule(value, 99_700), schedule)
  }
  assert.equal(stageLobbyPhase(utc, when - 30_000), 'intro')
  assert.equal(stageAudiencePhase(schedule, schedule.closes), 'closed')
})

test('ambiguous, normalized, or precision-losing times fail closed for both Stage entry points', () => {
  for (const value of ['2026-12-01', '2026-12-01T00:00:00', '2026-02-30T06:00:00Z', '2026-12-01T24:00:00Z',
    '2026-12-01T06:00:00.000001Z', '2026-12-01T06:00:00+25:00', utc+'\n']) {
    assert.equal(stageLobbyPhase(value, when), 'unavailable', value)
    assert.equal(stageAudienceSchedule(value, 99_700), null, value)
  }
  for (const duration of [0, -1, .5, Infinity, Number.MAX_SAFE_INTEGER]) {
    assert.equal(stageAudienceSchedule(utc, duration), null)
  }
})

test('explicit offsets keep the two instances of a fall-back clock time distinct', () => {
  const first = stageAudienceSchedule('2026-11-01T01:30:00-05:00', 99_700)
  const second = stageAudienceSchedule('2026-11-01T01:30:00-06:00', 99_700)
  assert.equal(second.kickoff - first.kickoff, 3_600_000)
})
