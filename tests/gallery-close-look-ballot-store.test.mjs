import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { readGalleryCloseLookHostTally } from '../lib/events/gallery-close-look-ballot-store.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const seal = start + 600_000
const first = { saxophone: 2, sunset: 1, 'something-else': 0 }
const second = { saxophone: 1, sunset: 2, 'something-else': 0 }
const snapshot = { occurrenceKey: galleryVoiceOccurrence(booking).key, sealedAtMs: seal, counts: { first, second } }
const db = (data, error = null) => ({ rpc: async (name, args) => {
  assert.equal(name, 'cs_seal_gallery_close_look_ballots')
  assert.deepEqual(args, { p_occurrence_key: snapshot.occurrenceKey })
  return { data, error }
} })

test('host gets only aggregate counts from the exact sealed occurrence', async () => {
  const data = { ...snapshot, guestRef: 'never-return-this' }
  assert.deepEqual(await readGalleryCloseLookHostTally(db(data), booking, () => seal), {
    status: 'ready', counts: { first, second },
  })
})

test('never asks the store for an unapproved or out-of-window tally', async () => {
  const locked = { rpc: () => { assert.fail('RPC must not run') } }
  for (const now of [seal - 1, start + 900_000]) {
    assert.equal((await readGalleryCloseLookHostTally(locked, booking, () => now)).status, 'withheld')
  }
  assert.equal((await readGalleryCloseLookHostTally(locked, { ...booking, approved: false }, () => seal)).status, 'withheld')
})

test('late result, wrong occurrence, bad counts and transport failure never become audience silence', async () => {
  const times = [seal, start + 900_000]
  assert.equal((await readGalleryCloseLookHostTally(db(snapshot), booking, () => times.shift())).status, 'withheld')
  for (const invalid of [null, { ...snapshot, occurrenceKey: 'other' },
    { ...snapshot, sealedAtMs: seal + 1 }, { ...snapshot, sealedAtMs: seal - 1 },
    { ...snapshot, counts: { first, second: { ...second, sunset: -1 } } },
    { ...snapshot, counts: { first, second: { ...second, guestRef: 'not-a-count' } } },
    { ...snapshot, counts: { first } },
  ]) assert.equal((await readGalleryCloseLookHostTally(db(invalid), booking, () => seal)).status, 'unavailable')
  assert.equal((await readGalleryCloseLookHostTally(db(snapshot, Error('read failed')), booking, () => seal)).status, 'unavailable')
  assert.equal((await readGalleryCloseLookHostTally({ rpc: async () => { throw Error('timeout') } }, booking, () => seal)).status, 'unavailable')
})

test('complete empty round is not compared with the other round', async () => {
  const empty = { saxophone: 0, sunset: 0, 'something-else': 0 }
  assert.equal((await readGalleryCloseLookHostTally(db({ ...snapshot, counts: { first, second: empty } }), booking, () => seal)).status, 'no-comparison')
})
