import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { resolveProtectedGalleryCloseLookBooking as resolve } from '../lib/events/gallery-close-look-protected-booking.ts'

const startsAtMs = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs, approved: true }
const scope = { environment: 'preview', enabled: true, approvedDatabaseRef: 'abcdefghijklmnopqrst',
  databaseUrl: 'https://abcdefghijklmnopqrst.supabase.co', deploymentId: 'dpl_fixture',
  siteCommit: '1'.repeat(40), workerVersion: 'worker-fixture' }
const approval = { approvalRef: 'protected-approval-fixture', databaseRef: scope.approvedDatabaseRef,
  deploymentId: scope.deploymentId, siteCommit: scope.siteCommit, workerVersion: scope.workerVersion,
  eventId: booking.eventId, slug: 'gallery-close-look-brass-meets-the-tide', venueRoomId: 'gallery',
  providerRoomId: galleryVoiceOccurrence(booking).room, startsAtMs, doorsAtMs: startsAtMs - 300000,
  closesAtMs: startsAtMs + 900000, artworkSlug: 'where-the-brass-meets-the-tide',
  displayPath: '/gallery/where-the-brass-meets-the-tide-display.webp', displaySha256: 'a'.repeat(64),
  approvedVoiceId: 'voice-fixture' }
const row = { id: booking.eventId, slug: approval.slug, category: 'gallery', room_id: approval.venueRoomId,
  presenter_name: 'Zaria Solenne', starts_at: new Date(startsAtMs).toISOString(),
  ends_at: new Date(approval.closesAtMs).toISOString(), status: 'draft', ticket_price_cents: 0,
  zoom_join_url: null, recording_url: null }
const display = { slug: approval.artworkSlug, path: approval.displayPath, sha256: approval.displaySha256,
  siteCommit: scope.siteCommit, approvedForPublicDisplay: true }
const voice = { host: 'zaria', voiceId: approval.approvedVoiceId, model: 'eleven_v4', workerVersion: scope.workerVersion }
function fixture(changes = {}) {
  let queries = 0, metadata = 0
  const deps = {
    db: { from(table) {
      queries++
      assert.equal(table, 'events')
      return { select(fields) {
        assert.match(fields, /room_id/)
        assert.match(fields, /ends_at/)
        return { eq(field, id) {
          assert.equal(field, 'id')
          assert.equal(id, approval.eventId)
          return { maybeSingle: async () => changes.result ?? { data: changes.rows?.[queries - 1] ?? changes.row ?? row, error: null } }
        } }
      } }
    } },
    readApprovedDisplay: async () => { metadata++; return changes.display ?? display },
    readCanonicalVoice: async () => { metadata++; return changes.voice ?? voice },
    ...changes.deps,
  }
  return { deps, queries: () => queries, metadata: () => metadata }
}
test('read-only resolver checks the exact protected draft and canonical metadata', async () => {
  const f = fixture()
  assert.deepEqual(await resolve(scope, approval, f.deps), booking)
  assert.equal(f.queries(), 2)
  assert.equal(f.metadata(), 2)
})
test('production, wrong or unbound preview, absent approval and malformed binding never query the database', async () => {
  for (const bad of [{ environment: 'production' }, { enabled: false }, { databaseUrl: 'https://nwfxvhqbjtfvoopcadff.supabase.co' },
    { databaseUrl: scope.databaseUrl + '/rest/v1' }, { databaseUrl: scope.databaseUrl + '@evil.example' },
    { approvedDatabaseRef: 'other' }, { siteCommit: '2'.repeat(40) }, { deploymentId: 'dpl_other' },
    { workerVersion: 'other' }]) {
    const f = fixture()
    assert.equal(await resolve({ ...scope, ...bad }, approval, f.deps), null)
    assert.equal(f.queries(), 0)
  }
  const production = { ...scope, approvedDatabaseRef: 'nwfxvhqbjtfvoopcadff', databaseUrl: 'https://nwfxvhqbjtfvoopcadff.supabase.co' }
  const f = fixture()
  assert.equal(await resolve(production, { ...approval, databaseRef: production.approvedDatabaseRef }, f.deps), null)
  for (const bad of [null, { ...approval, approvalRef: '' }, { ...approval, providerRoomId: 'other' },
    { ...approval, closesAtMs: startsAtMs + 600000 }, { ...approval, doorsAtMs: startsAtMs + 1 },
    { ...approval, displayPath: '/private/master.webp' }, { ...approval, displaySha256: 'unknown' }]) {
    assert.equal(await resolve(scope, bad, f.deps), null)
  }
  assert.equal(f.queries(), 0)
})
test('a changed or published booking cannot reach the voice or display readers', async () => {
  for (const changes of [{ id: 'other' }, { slug: 'other' }, { status: 'scheduled' }, { status: 'live' },
    { status: 'canceled' }, { category: 'stage' }, { room_id: 'other' }, { presenter_name: 'other host' },
    { starts_at: new Date(startsAtMs + 1000).toISOString() }, { starts_at: new Date(startsAtMs).toISOString().slice(0, -1) }, { ends_at: null }, { ticket_price_cents: 500 },
    { zoom_join_url: 'private' }, { recording_url: 'private' }]) {
    const f = fixture({ row: { ...row, ...changes } })
    assert.equal(await resolve(scope, approval, f.deps), null)
    assert.equal(f.metadata(), 0)
  }
  const missing = fixture({ result: { data: null, error: null } })
  const denied = fixture({ result: { data: null, error: { message: 'denied' } } })
  for (const f of [missing, denied]) {
    assert.equal(await resolve(scope, approval, f.deps), null)
    assert.equal(f.metadata(), 0)
  }
})
test('artwork must match the approved display bytes and deployment; voice must match the canonical model and worker', async () => {
  for (const changes of [{ slug: 'other' }, { path: '/private/master.webp' }, { sha256: 'b'.repeat(64) },
    { siteCommit: '2'.repeat(40) }, { approvedForPublicDisplay: false }]) {
    assert.equal(await resolve(scope, approval, fixture({ display: { ...display, ...changes } }).deps), null)
  }
  for (const changes of [{ host: 'other' }, { voiceId: 'other' }, { model: 'other' }, { workerVersion: 'other' }]) {
    assert.equal(await resolve(scope, approval, fixture({ voice: { ...voice, ...changes } }).deps), null)
  }
  const f = fixture({ deps: { readApprovedDisplay: async () => { throw new Error('unavailable') } } })
  assert.equal(await resolve(scope, approval, f.deps), null)
})

test('checks again after independent metadata reads; a drifted booking never escapes the resolver', async () => {
  const f = fixture({ rows: [row, { ...row, status: 'canceled' }] })
  assert.equal(await resolve(scope, approval, f.deps), null)
  assert.equal(f.queries(), 2)
  assert.equal(f.metadata(), 2)
})
