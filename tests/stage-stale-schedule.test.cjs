const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { stripTypeScriptTypes } = require('node:module')
const vm = require('node:vm')
const { STALE_STAGE_WITHOUT_END_MS } = require('../lib/events/stage-join-window.ts')

const route = readFileSync(join(__dirname, '../app/api/content/stage-replay/route.ts'), 'utf8')
const constants = route.slice(route.indexOf('const STALE_SAMPLE_LIMIT'), route.indexOf('async function reconcileEndedStageEvents'))
const body = route.slice(route.indexOf('async function scanStaleStageSchedules'), route.indexOf('export async function GET'))
const scan = vm.runInNewContext(stripTypeScriptTypes(constants + body) + '\nscanStaleStageSchedules', { STALE_STAGE_WITHOUT_END_MS })
const now = Date.parse('2026-12-04T12:30:00.000Z')
const starts = '2026-11-05T06:00:00Z'
const oldStageRow = n => ({ slug: 'previous-show-' + n, starts_at: starts })
function dbFixture(rows, error = null) {
  const calls = []
  const db = { from: (...args) => { calls.push(['from', ...args]); return query } }
  const query = {}
  for (const method of ['select', 'eq', 'in', 'is', 'lte', 'order']) query[method] = (...args) => { calls.push([method, ...args]); return query }
  query.limit = n => { calls.push(['limit', n]); return { data: rows?.slice(0, n), error } }
  return { db, calls }
}

test('counts individual stale Stage rows while preserving a read-only, narrowly scoped scan', async () => {
  const { db, calls } = dbFixture([oldStageRow(0), oldStageRow(1)])
  const result = await scan(db, now)
  assert.equal(result.observed, 2)
  assert.equal(result.sampleCapped, false)
  assert.equal(result.affected[0].slug, 'previous-show-0')
  assert.equal(result.affected[0].startsAt, '2026-11-05T06:00:00.000Z')
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['from','events'],['select','slug,starts_at'],['eq','category','stage'],
    ['in','status',['scheduled','live']],['is','ends_at',null],['lte','starts_at','2026-12-03T12:30:00.000Z'],
    ['order','starts_at',{ascending:true}],['order','slug',{ascending:true}],['limit',11]].map(x => JSON.parse(JSON.stringify(x))))
})

test('bounds staff diagnostics and skips non-slug metadata without hiding the count', async () => {
  const rows = Array.from({ length: 15 }, (_, i) => oldStageRow(i))
  rows[0].slug = 'untrusted text\nother-log'
  const { db } = dbFixture(rows)
  const result = await scan(db, now)
  assert.equal(result.observed, 11)
  assert.equal(result.sampleCapped, true)
  assert.equal(result.affected.length, 9)
  assert.doesNotMatch(JSON.stringify(result), /untrusted text|other-log/)
})

test('an unavailable scan does not mean there were no stale rows', async () => {
  const { db } = dbFixture(null, { message: 'unavailable' })
  await assert.rejects(scan(db, now), /Stage stale event scan failed/)
})
