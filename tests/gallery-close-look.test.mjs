import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLOSE_LOOK_DURATION_MS, CLOSE_LOOK_PHASES, closeLookState, closeLookVoteRound } from '../lib/events/gallery-close-look.ts'

const start = Date.parse('2026-12-19T19:00:00.000Z')
const minute = 60_000

test('late join and reconnect resolve the current shared cue, not a new 15-minute session', () => {
  assert.equal(closeLookState(start, start - 1).phase, 'waiting')
  for (const [i, cue] of CLOSE_LOOK_PHASES.entries()) {
    const at = start + cue.minute * minute
    assert.deepEqual(closeLookState(start, at), cue)
    assert.deepEqual(closeLookState(start, at + 40_000), cue)
    if (i) assert.equal(closeLookState(start, at - 1).phase, CLOSE_LOOK_PHASES[i - 1].phase)
  }
  assert.equal(closeLookState(start, start + CLOSE_LOOK_DURATION_MS - 1).phase, 'close')
  assert.equal(closeLookState(start, start + CLOSE_LOOK_DURATION_MS).phase, 'ended')
  assert.equal(closeLookState(start, start + 22 * minute).phase, 'ended')
})

test('vote availability follows server time and cannot reopen outside its rounds', () => {
  const check = offset => closeLookVoteRound(start, start + offset)
  assert.equal(check(-1), null)
  assert.equal(check(0), 'first')
  assert.equal(check(2 * minute - 1), 'first')
  assert.equal(check(2 * minute), null)
  assert.equal(check(6 * minute), 'second')
  assert.equal(check(10 * minute - 1), 'second')
  assert.equal(check(10 * minute), null)
  assert.equal(check(15 * minute), null)
})

test('missing or malformed times fail closed', () => {
  for (const value of [NaN, Infinity, start + 0.25, undefined]) {
    assert.equal(closeLookState(value, start).phase, 'unavailable')
    assert.equal(closeLookState(start, value).phase, 'unavailable')
    assert.equal(closeLookVoteRound(start, value), null)
  }
})
