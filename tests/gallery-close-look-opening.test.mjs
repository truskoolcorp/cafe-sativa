import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { runProtectedGalleryOpening as run } from '../lib/events/gallery-close-look-opening.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const occurrence = galleryVoiceOccurrence(booking)
const scope = { environment: 'preview', enabled: true, databaseUrl: 'https://abcdefghijklmnopqrst.supabase.co',
  approvedDatabaseRef: 'abcdefghijklmnopqrst', deploymentId: 'dpl_fixture', siteCommit: '1'.repeat(40),
  workerVersion: 'worker-fixture' }
const approval = { approvalRef: 'approval-fixture', databaseRef: scope.approvedDatabaseRef,
  deploymentId: scope.deploymentId, siteCommit: scope.siteCommit, workerVersion: scope.workerVersion,
  eventId: booking.eventId, slug: 'gallery-close-look-brass-meets-the-tide', venueRoomId: 'gallery',
  providerRoomId: occurrence.room, startsAtMs: start, doorsAtMs: start - 300000, closesAtMs: start + 900000,
  artworkSlug: 'where-the-brass-meets-the-tide', displayPath: '/gallery/where-the-brass-meets-the-tide-display.webp',
  displaySha256: 'a'.repeat(64), approvedVoiceId: 'voice-fixture' }
const event = { id: booking.eventId, slug: approval.slug, category: 'gallery', room_id: approval.venueRoomId,
  presenter_name: 'Zaria Solenne', starts_at: new Date(start).toISOString(),
  ends_at: new Date(approval.closesAtMs).toISOString(), status: 'draft', ticket_price_cents: 0,
  zoom_join_url: null, recording_url: null }
const participant = (ref, role) => ({ accountRef: 'account-' + ref, sessionRef: 'session-' + ref,
  occurrenceKey: occurrence.key, roomId: occurrence.room, role, authenticated: true, joined: true,
  authorizedFromMs: approval.doorsAtMs, authorizedUntilMs: approval.closesAtMs + 1 })
const readiness = { approvalRef: approval.approvalRef, occurrenceKey: occurrence.key, roomId: occurrence.room,
  databaseRef: approval.databaseRef, deploymentId: scope.deploymentId, siteCommit: scope.siteCommit,
  workerVersion: scope.workerVersion, observedAtMs: start, moderator: participant('moderator', 'moderator'),
  guests: [participant('one', 'guest'), participant('two', 'guest')],
  capacity: { reservationRef: 'included-usage-fixture', occurrenceKey: occurrence.key, workerVersion: scope.workerVersion,
    reservedUntilMs: approval.closesAtMs + 1, withinExistingAllowance: true, noAdditionalSpend: true } }

function fixture(overrides = {}) {
  const rows = new Map()
  let calls = 0, claims = 0, reads = 0, writes = 0, approvals = 0, eventReads = 0
  const db = { from(table) {
    if (table === 'events') return { select: () => ({ eq: () => ({
      maybeSingle: async () => ({ data: overrides.eventAt ? overrides.eventAt(++eventReads) : event, error: null }),
    }) }) }
    assert.equal(table, 'cs_gallery_voice_dispatches')
    return {
      upsert({ occurrence_key }) {
        claims++
        const acquired = !rows.has(occurrence_key)
        if (acquired) rows.set(occurrence_key, null)
        return { select: () => ({ maybeSingle: async () => ({
          data: acquired ? { occurrence_key } : null, error: null,
        }) }) }
      },
      select: () => ({ eq: (_, key) => ({ maybeSingle: async () => ({
        data: rows.has(key) ? { provider_receipt_id: rows.get(key) } : null, error: null,
      }) }) }),
      update({ provider_receipt_id }) {
        return { eq: (_, key) => ({ is: () => ({ select: () => ({ maybeSingle: async () => {
          writes++
          if (overrides.receiptFault) return { data: null, error: { message: 'ambiguous' } }
          if (rows.get(key) !== null) return { data: null, error: null }
          rows.set(key, provider_receipt_id)
          return { data: { occurrence_key: key }, error: null }
        } }) }) }) }
      },
    }
  } }
  const deps = {
    db, now: () => overrides.now?.() ?? start,
    readApproval: async () => overrides.approvalAt ? overrides.approvalAt(++approvals) : approval,
    readApprovedDisplay: async () => ({ slug: approval.artworkSlug, path: approval.displayPath,
      sha256: approval.displaySha256, siteCommit: scope.siteCommit, approvedForPublicDisplay: true }),
    readCanonicalVoice: async () => ({ host: 'zaria', voiceId: approval.approvedVoiceId,
      model: 'eleven_v4', workerVersion: scope.workerVersion }),
    readReadiness: async target => {
      assert.deepEqual(target, occurrence)
      reads++
      return overrides.readinessAt ? overrides.readinessAt(reads) : readiness
    },
    worker: { dispatch: async target => {
      assert.deepEqual(target, occurrence)
      calls++
      if (overrides.workerFault) throw Error('ambiguous')
      return { receiptId: 'provider-fixture' }
    } },
  }
  return { deps, rows, calls: () => calls, claims: () => claims, writes: () => writes, reads: () => reads }
}

test('eight invocations share one durable dispatch and final readiness gates', async () => {
  const f = fixture()
  const results = await Promise.all(Array.from({ length: 8 }, () => run(scope, f.deps)))
  assert.equal(results.filter(x => x === 'submitted').length, 1)
  assert.equal(f.calls(), 1)
  assert.equal(f.writes(), 1)
  assert.equal(f.rows.get(occurrence.key), 'provider-fixture')
  assert.equal(await run(scope, f.deps), 'already-submitted')
})

test('invalid protected lane, premature or late time, absent or failed readiness cannot reserve or dispatch', async () => {
  for (const changes of [{ environment: 'production' }, { enabled: false }, { databaseUrl: 'https://nwfxvhqbjtfvoopcadff.supabase.co' }]) {
    const f = fixture()
    assert.equal(await run({ ...scope, ...changes }, f.deps), 'held')
    assert.equal(f.claims(), 0)
  }
  for (const elapsed of [-1, 120000]) {
    const f = fixture({ now: () => start + elapsed })
    assert.equal(await run(scope, f.deps), 'outside-opening')
    assert.equal(f.claims(), 0)
  }
  for (const changed of [null, { ...readiness, roomId: 'wrong' }, { ...readiness, workerVersion: 'wrong' },
    { ...readiness, observedAtMs: start - 30001 }, { ...readiness, observedAtMs: start + 1 },
    { ...readiness, guests: [readiness.guests[0]] }, { ...readiness, guests: [readiness.guests[0], readiness.guests[0]] },
    { ...readiness, moderator: { ...readiness.moderator, joined: false } },
    { ...readiness, moderator: { ...readiness.moderator, authorizedUntilMs: approval.closesAtMs } },
    { ...readiness, moderator: { ...readiness.moderator, authorizedFromMs: approval.doorsAtMs + 1 } },
    { ...readiness, capacity: { ...readiness.capacity, noAdditionalSpend: false } },
    { ...readiness, capacity: { ...readiness.capacity, reservationRef: '' } }]) {
    const f = fixture({ readinessAt: () => changed })
    assert.equal(await run(scope, f.deps), 'held')
    assert.equal(f.claims(), 0)
    assert.equal(f.calls(), 0)
  }
})

test('revocation, cancellation, staff departure or usage drift after reservation holds without a call', async () => {
  for (const opts of [
    { approvalAt: i => i === 1 ? approval : null },
    { eventAt: i => i <= 2 ? event : { ...event, status: 'canceled' } },
    { readinessAt: i => i === 1 ? readiness : { ...readiness, moderator: { ...readiness.moderator, joined: false } } },
    { readinessAt: i => i === 1 ? readiness : { ...readiness, capacity: { ...readiness.capacity, reservationRef: 'different' } } },
  ]) {
    const f = fixture(opts)
    assert.equal(await run(scope, f.deps), 'reconcile')
    assert.equal(f.claims(), 1)
    assert.equal(f.rows.get(occurrence.key), null)
    assert.equal(f.calls(), 0)
    assert.equal(f.writes(), 0)
  }
})

test('ambiguous provider or receipt write failure does not retry', async () => {
  for (const opts of [{ workerFault: true }, { receiptFault: true }]) {
    const f = fixture(opts)
    assert.equal(await run(scope, f.deps), 'reconcile')
    assert.equal(await run(scope, f.deps), 'reconcile')
    assert.equal(f.calls(), 1)
    assert.equal(f.rows.get(occurrence.key), null)
  }
})

test('an in-place allowance object change cannot replace the first verified reservation', async () => {
  const mutable = { ...readiness, capacity: { ...readiness.capacity } }
  const f = fixture({ readinessAt: i => {
    if (i > 1) mutable.capacity.reservationRef = 'replacement'
    return mutable
  } })
  assert.equal(await run(scope, f.deps), 'reconcile')
  assert.equal(f.calls(), 0)
})
