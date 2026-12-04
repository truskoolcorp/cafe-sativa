const assert = require('node:assert/strict')
const fs = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const test = require('node:test')
const vm = require('node:vm')

const now = Date.parse('2026-12-04T01:00:00Z')
const code = stripTypeScriptTypes(fs.readFileSync(require.resolve('../app/api/content/stage-replay/route.ts'), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '')

function fixture({ production = true, authorized = true, stale = false, scanError = false, recorderGap = false } = {}) {
  const queries = [], warnings = []
  const db = { from(table) {
    const calls = [['from', table]]
    queries.push(calls)
    const query = { then(resolve) {
      const updating = calls.some(([verb]) => verb === 'update')
      resolve(updating ? { data: [{ id: 'test-ended' }] } : scanError ? { error: 'scan-error' } : { data: stale ? [{ slug: 'test-stale', starts_at: '2026-12-02T21:00:00Z' }] : [] })
    } }
    for (const op of ['update', 'select', 'eq', 'in', 'not', 'is', 'lte', 'order', 'limit']) {
      query[op] = (...args) => { calls.push([op, ...args]); return query }
    }
    return query
  } }
  class Clock extends Date { static now() { return now } }
  const get = vm.runInNewContext(code + '\nGET', {
    Date: Clock,
    process: { env: { VERCEL_ENV: production ? 'production' : 'preview', CS_STAGE_REPLAY_PUBLISH_ENABLED: String(recorderGap), CS_STAGE_AS_AIRED_REPLAY_ENABLED: String(recorderGap) } },
    cronAuthorized: () => authorized,
    createAdminClient: () => db,
    readStageReplayApprovals: () => recorderGap ? [] : assert.fail('Replay must not be read when disabled'),
    isExistingAhnikaArchive: () => false,
    scanRecentStageRecorderGaps: async () => ({ missing: 1, unavailable: 0, capped: false }),
    prepareRecentStageAsAiredReceipt: async () => ({ prepared: 0, held: 0, capped: false }),
    readRecentStageAsAiredReceipts: async () => ({ approvals: [], invalid: 0, scanCapped: false }),
    publishStageReplay: () => assert.fail('A recorder gap must not authorize publishing'),
    NextResponse: { json: (body, init) => ({ body: structuredClone(body), status: init.status ?? 200 }) },
    console: { info() {}, warn(...args) { warnings.push(args) }, error() {} },
  })
  return { run: () => get({ headers: { get() {} } }), queries, warnings }
}

test('ended shows with missing recorder evidence surface a held worker outcome without publishing', async () => {
  const { run, warnings } = fixture({ recorderGap: true })
  assert.deepEqual(await run(), { status: 503, body: { state: 'held', outcomes: { events_ended: 1, as_aired_recorder_missing: 1 } } })
  assert.equal(warnings.length, 1)
})

test('production closes only started Stage events with an elapsed explicit end, even with replay off', async () => {
  const { run, queries } = fixture()
  assert.deepEqual(await run(), { status: 200, body: { state: 'replay_disabled', outcomes: { events_ended: 1 } } })
  assert.deepEqual(structuredClone(queries[0]), [
    ['from', 'events'], ['update', { status: 'ended' }], ['eq', 'category', 'stage'],
    ['in', 'status', ['scheduled', 'live']], ['not', 'ends_at', 'is', null],
    ['lte', 'ends_at', '2026-12-04T01:00:00.000Z'], ['lte', 'starts_at', '2026-12-04T01:00:00.000Z'], ['select', 'id'],
  ])
})

test('stale missing ends are read-only and reported after 24 hours', async () => {
  const { run, queries, warnings } = fixture({ stale: true })
  const result = await run()
  assert.equal(result.status, 200)
  assert.equal(result.body.outcomes.stale_stage_schedule_detected, 1)
  assert.deepEqual(structuredClone(queries[1]), [
    ['from', 'events'], ['select', 'slug,starts_at'], ['eq', 'category', 'stage'], ['in', 'status', ['scheduled', 'live']],
    ['is', 'ends_at', null], ['lte', 'starts_at', '2026-12-03T01:00:00.000Z'],
    ['order', 'starts_at', { ascending: true }], ['order', 'slug', { ascending: true }], ['limit', 11],
  ])
  assert.equal(warnings.length, 1)
  assert.deepEqual(structuredClone(warnings[0][1]), { observed: 1, sampleCapped: false,
    affected: [{ slug: 'test-stale', startsAt: '2026-12-02T21:00:00.000Z' }] })
})

test('stage lifecycle dependency errors surface without publishing a replay', async () => {
  const { run } = fixture({ scanError: true })
  assert.deepEqual(await run(), { status: 503, body: { state: 'unavailable', outcomes: { events_ended: 1, lifecycle_stale_scan_unavailable: 1 } } })
})

test('preview and unauthorized requests do not access the database', async () => {
  for (const [options, status] of [[{ production: false }, 200], [{ authorized: false }, 401]]) {
    const { run, queries } = fixture(options)
    assert.equal((await run()).status, status)
    assert.equal(queries.length, 0)
  }
})
