const assert = require('node:assert/strict')
const fs = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const test = require('node:test')
const vm = require('node:vm')
const { STALE_STAGE_WITHOUT_END_MS } = require('../lib/events/stage-join-window.ts')

const now = Date.parse('2026-12-04T01:00:00Z')
const code = stripTypeScriptTypes(fs.readFileSync(require.resolve('../app/api/content/stage-replay/route.ts'), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '')

function fixture({ production = true, authorized = true, stale = false, scanError = false, recorderGap = false, recorderOnly = false, recorderReadError = false, recorderResult, preparedCapped = false, receiptsCapped = false, dueApproval } = {}) {
  const queries = [], warnings = [], recorderCalls = []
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
    STALE_STAGE_WITHOUT_END_MS,
    process: { env: { VERCEL_ENV: production ? 'production' : 'preview', CS_STAGE_REPLAY_PUBLISH_ENABLED: String(recorderGap), CS_STAGE_AS_AIRED_REPLAY_ENABLED: String(recorderGap), CS_STAGE_RECORDER_ENABLED: String(recorderOnly) } },
    cronAuthorized: () => authorized,
    createAdminClient: () => db,
    readStageReplayApprovals: () => recorderGap ? [] : assert.fail('Replay must not be read when disabled'),
    isExistingAhnikaArchive: () => false,
    scanRecentStageRecorderGaps: async () => {
      recorderCalls.push('scan')
      if (recorderReadError) throw Error('private storage unavailable')
      return recorderResult ?? { missing: 1, unavailable: 0, capped: false }
    },
    prepareRecentStageAsAiredReceipt: async () => {
      if (!recorderGap) assert.fail('Recorder-only checks must not prepare archive receipts')
      return { prepared: 0, held: 0, capped: preparedCapped }
    },
    readRecentStageAsAiredReceipts: async () => {
      if (!recorderGap) assert.fail('Recorder-only checks must not read the publish list')
      return { approvals: dueApproval ? [dueApproval] : [], invalid: 0, scanCapped: receiptsCapped }
    },
    stageReplayDue: (approval, checkedAt) => Date.parse(approval.releaseAt) <= checkedAt,
    publishStageReplay: async approval => {
      assert.ok(dueApproval, 'A recorder gap must not authorize publishing')
      assert.equal(approval, dueApproval)
      recorderCalls.push('publish exact approval')
      return 'registered'
    },
    NextResponse: { json: (body, init) => ({ body: structuredClone(body), status: init.status ?? 200 }) },
    console: { info() {}, warn(...args) { warnings.push(args) }, error() {} },
  })
  return { run: () => get({ headers: { get() {} } }), queries, warnings, recorderCalls }
}

test('ended shows with missing recorder evidence surface a held worker outcome without publishing', async () => {
  const { run, warnings } = fixture({ recorderGap: true })
  assert.deepEqual(await run(), { status: 503, body: { state: 'held', outcomes: { events_ended: 1, as_aired_recorder_missing: 1 } } })
  assert.equal(warnings.length, 1)
})

test('production closes only started Stage events with an elapsed explicit end, even with replay off', async () => {
  const { run, queries, recorderCalls } = fixture()
  assert.deepEqual(await run(), { status: 200, body: { state: 'replay_disabled', outcomes: { events_ended: 1 } } })
  assert.deepEqual(recorderCalls, [])
  assert.deepEqual(structuredClone(queries[0]), [
    ['from', 'events'], ['update', { status: 'ended' }], ['eq', 'category', 'stage'],
    ['in', 'status', ['scheduled', 'live']], ['not', 'ends_at', 'is', null],
    ['lte', 'ends_at', '2026-12-04T01:00:00.000Z'], ['lte', 'starts_at', '2026-12-04T01:00:00.000Z'], ['select', 'id'],
  ])
})

test('recorder-only health reports missing evidence without enabling replay writes', async () => {
  const { run, recorderCalls, warnings } = fixture({ recorderOnly: true })
  assert.deepEqual(await run(), { status: 503, body: { state: 'recorder_held', outcomes: { events_ended: 1, as_aired_recorder_missing: 1 } } })
  assert.deepEqual(recorderCalls, ['scan'])
  assert.match(warnings[0][0], /prepublication/)
})

test('recorder-only health distinguishes invalid, unreadable, mismatched, and clear evidence', async () => {
  for (const [options, status, issue] of [
    [{ recorderResult: { invalid: 1 } }, 503, 'as_aired_recorder_invalid'],
    [{ recorderResult: { eventMismatch: 1 } }, 503, 'as_aired_recorder_event_mismatch'],
    [{ recorderReadError: true }, 503, 'as_aired_recorder_gap_read_unavailable'],
    [{ recorderResult: {} }, 200, null],
  ]) {
    const { run, recorderCalls } = fixture({ recorderOnly: true, ...options })
    assert.deepEqual(await run(), { status, body: {
      state: issue ? 'recorder_held' : 'replay_disabled', outcomes: { events_ended: 1, ...(issue ? { [issue]: 1 } : {}) },
    } })
    assert.deepEqual(recorderCalls, ['scan'])
  }
})

test('recorder-only health reports partial coverage without a service failure or replay writes', async () => {
  const { run, recorderCalls, warnings } = fixture({ recorderOnly: true, recorderResult: { capped: true } })
  assert.deepEqual(await run(), { status: 200, body: { state: 'recorder_partial', outcomes: { events_ended: 1, as_aired_scan_capped: 1 } } })
  assert.deepEqual(recorderCalls, ['scan'])
  assert.match(warnings[0][0], /prepublication/)
})

test('bounded replay work cannot report full coverage when any evidence scan is capped', async () => {
  for (const options of [
    { recorderResult: { capped: true } },
    { recorderResult: {}, preparedCapped: true },
    { recorderResult: {}, receiptsCapped: true },
  ]) {
    const { run, warnings } = fixture({ recorderGap: true, ...options })
    assert.deepEqual(await run(), { status: 200, body: { state: 'partial', outcomes: { events_ended: 1, as_aired_scan_capped: 1 } } })
    assert.equal(warnings.length, 1)
    assert.match(warnings[0][0], /incomplete/)
  }
  const { run } = fixture({ recorderGap: true, recorderResult: {} })
  assert.deepEqual(await run(), { status: 200, body: { state: 'checked', outcomes: { events_ended: 1 } } })
  const held = fixture({ recorderGap: true, recorderResult: { capped: true, missing: 1 } })
  assert.deepEqual(await held.run(), { status: 503, body: { state: 'held', outcomes: { events_ended: 1, as_aired_recorder_missing: 1, as_aired_scan_capped: 1 } } })
})

test('incomplete lane coverage does not block a separately verified due replay', async () => {
  const dueApproval = { eventId: 'test-ended', releaseAt: '2026-12-04T00:00:00Z' }
  const { run, recorderCalls } = fixture({ recorderGap: true, recorderResult: {}, receiptsCapped: true, dueApproval })
  assert.deepEqual(await run(), { status: 200, body: { state: 'partial', outcomes: { events_ended: 1, as_aired_scan_capped: 1, registered: 1 } } })
  assert.deepEqual(recorderCalls, ['scan', 'publish exact approval'])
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
    const { run, queries, recorderCalls } = fixture({ recorderOnly: true, ...options })
    assert.equal((await run()).status, status)
    assert.equal(queries.length, 0)
    assert.deepEqual(recorderCalls, [])
  }
})
