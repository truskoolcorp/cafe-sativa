import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { submitGalleryCloseLookGuestVote } from '../lib/events/gallery-close-look-guest-vote.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const occurrence = galleryVoiceOccurrence(booking)
const accountId = '339fc640-80d0-472a-9d92-ea2d1bcd8f95'
const admission = { accountId, occurrenceKey: occurrence.key, roomId: occurrence.room, role: 'guest', active: true,
  admittedFromMs: start - 300_000, expiresAtMs: start + 900_000 }
const vote = { round: 'first', choice: 'saxophone' }
function makeDeps(overrides = {}) {
  const calls = []
  const deps = {
    authenticate: async () => ({ accountId }), resolveBooking: async () => booking,
    readAdmission: async (id, target) => {
      assert.equal(id, accountId)
      assert.deepEqual(target, occurrence)
      return admission
    },
    db: { rpc: async (name, args) => { calls.push({ name, args }); return { data: 'accepted', error: null } } },
    now: () => start + 1, ...overrides,
  }
  return { deps, calls }
}

test('guest write derives account and exact room occurrence from trusted readers', async () => {
  const { deps, calls } = makeDeps()
  assert.deepEqual(await submitGalleryCloseLookGuestVote(vote, deps), { status: 'accepted' })
  assert.deepEqual(calls, [{ name: 'cs_record_gallery_close_look_ballot', args: {
    p_occurrence_key: occurrence.key, p_guest_ref: accountId, p_expected_round: 'first', p_choice: 'saxophone',
  } }])
})
test('rejects forged identity, approval, timestamps and unsupported fields', async () => {
  const { deps, calls } = makeDeps()
  for (const input of [null, { ...vote, accountId }, { ...vote, startsAtMs: start },
    { ...vote, approved: true }, { ...vote, roomId: occurrence.room },
    { ...vote, round: 'third' }, { ...vote, choice: 'invalid' }]) {
    assert.equal((await submitGalleryCloseLookGuestVote(input, deps)).status, 'invalid')
  }
  assert.equal(calls.length, 0)
})
test('no DB writes for missing auth, changed booking, unauthorized admission', async () => {
  const denied = [
    { authenticate: async () => null }, { readAdmission: async () => null },
    ...[
      { accountId: '339fc640-80d0-472a-9d92-ea2d1bcd8f96' }, { roomId: 'another-room' },
      { occurrenceKey: 'another-occurrence' }, { role: 'moderator' }, { active: false },
      { expiresAtMs: start + 1 }, { admittedFromMs: start + 2 },
    ].map(changes => ({ readAdmission: async () => ({ ...admission, ...changes }) })),
  ]
  for (const overrides of denied) {
    const { deps, calls } = makeDeps(overrides)
    assert.equal((await submitGalleryCloseLookGuestVote(vote, deps)).status, 'denied')
    assert.equal(calls.length, 0)
  }
  for (const changed of [null, { ...booking, approved: false }]) {
    const { deps, calls } = makeDeps({ resolveBooking: async () => changed })
    assert.equal((await submitGalleryCloseLookGuestVote(vote, deps)).status, 'unavailable')
    assert.equal(calls.length, 0)
  }
})
test('first-round retry cannot vote in second round; elapsed auth wait closes original request', async () => {
  const late = makeDeps({ now: () => start + 360_000 })
  assert.equal((await submitGalleryCloseLookGuestVote(vote, late.deps)).status, 'closed')
  assert.equal(late.calls.length, 0)
  const times = [start + 1, start + 360_000]
  const waiting = makeDeps({ now: () => times.shift() })
  assert.equal((await submitGalleryCloseLookGuestVote(vote, waiting.deps)).status, 'closed')
  assert.equal(waiting.calls.length, 0)
})
test('returns database result faithfully and never retries a timeout', async () => {
  for (const state of ['already-recorded', 'conflict', 'closed', 'invalid', 'unexpected']) {
    const { deps } = makeDeps({ db: { rpc: async () => ({ data: state, error: null }) } })
    assert.equal((await submitGalleryCloseLookGuestVote(vote, deps)).status, state === 'unexpected' ? 'unavailable' : state)
  }
  let writes = 0
  const { deps } = makeDeps({ db: { rpc: async () => { writes++; throw Error('ambiguous transport timeout') } } })
  assert.equal((await submitGalleryCloseLookGuestVote(vote, deps)).status, 'unavailable')
  assert.equal(writes, 1)
})
