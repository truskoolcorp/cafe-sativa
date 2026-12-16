import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dispatchGalleryCloseLook } from '../lib/events/gallery-close-look-dispatch.ts'
import { galleryVoiceLedger } from '../lib/events/gallery-close-look-ledger.ts'

const startsAtMs = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs, approved: true }

// Emulates Data API responses only; PostgreSQL grants and contention require
// disposable database verification before this draft schema can be promoted.
function dataApi() {
  const rows = new Map()
  const reply = data => ({ maybeSingle: async () => ({ data, error: null }) })
  return {
    from(table) {
      assert.equal(table, 'cs_gallery_voice_dispatches')
      return {
        upsert({ occurrence_key: key }, options) {
          assert.deepEqual(options, { onConflict: 'occurrence_key', ignoreDuplicates: true })
          const inserted = !rows.has(key)
          if (inserted) rows.set(key, null)
          return { select: () => reply(inserted ? { occurrence_key: key } : null) }
        },
        select() {
          return { eq: (_, key) => reply(rows.has(key) ? { provider_receipt_id: rows.get(key) } : null) }
        },
        update({ provider_receipt_id: receipt }) {
          return { eq: (_, key) => ({ is: (field, expected) => {
            assert.equal(field, 'provider_receipt_id')
            assert.equal(expected, null)
            const saved = rows.get(key) === null
            if (saved) rows.set(key, receipt)
            return { select: () => reply(saved ? { occurrence_key: key } : null) }
          } }) }
        },
      }
    },
  }
}

test('fresh adapters share the durable-API reservation and cannot replace a recorded receipt', async () => {
  const db = dataApi()
  const occurrence = { key: 'test-occurrence' }
  assert.equal(await galleryVoiceLedger(db).reserve(occurrence), 'acquired')
  assert.equal(await galleryVoiceLedger(db).reserve(occurrence), 'pending')
  await galleryVoiceLedger(db).recordSubmitted(occurrence, 'receipt-one')
  assert.equal(await galleryVoiceLedger(db).reserve(occurrence), 'submitted')
  await assert.rejects(galleryVoiceLedger(db).recordSubmitted(occurrence, 'receipt-two'), /not saved/)
})

test('an uncertain dispatch stays on hold after application adapter reconstruction', async () => {
  const db = dataApi()
  let calls = 0
  const worker = { async dispatch() { calls++; throw Error('uncertain result') } }
  for (let i = 0; i < 2; i++) {
    assert.equal(await dispatchGalleryCloseLook(booking, { now: () => startsAtMs, worker, ledger: galleryVoiceLedger(db) }), 'reconcile')
  }
  assert.equal(calls, 1)
})
