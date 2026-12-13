import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchGalleryCloseLook, galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'

const startsAtMs = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs, approved: true }

function fixture({ dispatchFault = false, receiptFault = false } = {}) {
  const states = new Map()
  let calls = 0
  return {
    now: () => startsAtMs,
    calls: () => calls,
    ledger: {
      async reserve({ key }) {
        if (states.has(key)) return states.get(key)
        states.set(key, 'pending')
        return 'acquired'
      },
      async recordSubmitted({ key }) {
        if (receiptFault) throw Error('receipt unavailable')
        states.set(key, 'submitted')
      },
    },
    worker: { async dispatch() { calls++; if (dispatchFault) throw Error('result unknown'); return { receiptId: 'test-receipt' } } },
  }
}

test('different invocations share a room and only one wins dispatch', async () => {
  const f = fixture()
  const received = await Promise.all(Array.from({ length: 8 }, () => dispatchGalleryCloseLook(booking, f)))
  assert.equal(received.filter(x => x === 'submitted').length, 1)
  assert.equal(f.calls(), 1)
  assert.equal(await dispatchGalleryCloseLook(booking, f), 'already-submitted')
  assert.match(galleryVoiceOccurrence(booking).room, /^cs-gallery-close-look-/)
})

test('provider and receipt ambiguity both stop automatic redispatch', async () => {
  for (const mode of [{ dispatchFault: true }, { receiptFault: true }]) {
    const f = fixture(mode)
    assert.equal(await dispatchGalleryCloseLook(booking, f), 'reconcile')
    assert.equal(await dispatchGalleryCloseLook(booking, f), 'reconcile')
    assert.equal(f.calls(), 1)
  }
})

test('missing approval, invalid IDs, and early or late arrivals cannot dispatch', async () => {
  const f = fixture()
  assert.equal(await dispatchGalleryCloseLook({ ...booking, approved: false }, f), 'held')
  assert.equal(await dispatchGalleryCloseLook({ ...booking, eventId: 'guest' }, f), 'held')
  assert.equal(await dispatchGalleryCloseLook(booking, { ...f, now: () => startsAtMs - 1 }), 'outside-opening')
  assert.equal(await dispatchGalleryCloseLook(booking, { ...f, now: () => startsAtMs + 120_000 }), 'outside-opening')
  assert.equal(f.calls(), 0)
})

test('reservation taking past the opening cannot start the event late', async () => {
  const f = fixture()
  let checks = 0
  assert.equal(await dispatchGalleryCloseLook(booking, { ...f, now: () => startsAtMs + 120_000 * checks++ }), 'reconcile')
  assert.equal(f.calls(), 0)
})
