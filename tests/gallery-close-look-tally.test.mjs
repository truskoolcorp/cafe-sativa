import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { closeLookHostTally } from '../lib/events/gallery-close-look-tally.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const min = 60_000
const seal = start + 10 * min
const first = { guestRef: 'guest-a', round: 'first', choice: 'saxophone', acceptedAtMs: start }
const second = { guestRef: 'guest-a', round: 'second', choice: 'sunset', acceptedAtMs: start + 6 * min }
const snap = { occurrenceKey: galleryVoiceOccurrence(booking).key, sealedAtMs: seal, ballots: [first, second] }

test('reports only aggregate totals after both voting windows close; repeat read never recounts a copied ballot', () => {
  const read = { ...snap, ballots: [second, first, { ...first }, { ...first, guestRef: 'guest-b' }] }
  assert.deepEqual(closeLookHostTally(booking, seal, read), { status: 'ready', counts: {
    first: { saxophone: 2, sunset: 0, 'something-else': 0 }, second: { saxophone: 0, sunset: 1, 'something-else': 0 },
  } })
  for (const now of [seal - 1, start + 15 * min]) assert.equal(closeLookHostTally(booking, now, read).status, 'withheld')
})

test('distinguishes missing evidence from a complete round with no responses', () => {
  assert.equal(closeLookHostTally(booking, seal).status, 'unavailable')
  for (const ballots of [[], [first], [second]]) assert.equal(closeLookHostTally(booking, seal, { ...snap, ballots }).status, 'no-comparison')
  for (const invalid of [{ occurrenceKey: 'unrelated' }, { sealedAtMs: seal - 1 }, { sealedAtMs: seal + 1 }]) {
    assert.equal(closeLookHostTally(booking, seal, { ...snap, ...invalid }).status, 'unavailable')
  }
})

test('holds conflicting, malformed or out-of-window persisted ballots instead of guessing', () => {
  for (const invalid of [
    { ...first, choice: 'sunset' }, { ...first, acceptedAtMs: start + 1 }, { ...first, guestRef: ' ' },
    { ...first, guestRef: 'guest-b', choice: 'unknown' }, { ...second, acceptedAtMs: start + 10 * min },
  ]) assert.equal(closeLookHostTally(booking, seal, { ...snap, ballots: [...snap.ballots, invalid] }).status, 'unavailable')
})
