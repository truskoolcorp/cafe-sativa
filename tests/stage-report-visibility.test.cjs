const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')
const text = readFileSync(join(__dirname, '../app/lounge/LoungeRoom.tsx'), 'utf8')
const effect = text.slice(text.indexOf('  useEffect(() => {\n    // Never display a stale private report queue'), text.indexOf('  async function sendStageReport('))
const tick = () => new Promise(resolve => setImmediate(resolve))
const response = payload => ({ ok: true, json: async () => payload })

async function setup() {
  const stage = { hidden: new Set() }, revision = { current: 0 }
  let refresh, visibility, cleanup, requests = 0
  const staff = { hidden: ['muted'], pending: [{ id: 'private-report' }] }
  let read = async () => response(staff)
  const document = { hidden: false, addEventListener: (_, cb) => { visibility = cb }, removeEventListener() {} }
  vm.runInNewContext(effect, {
    useEffect: fn => { cleanup = fn() }, setInterval: fn => { refresh = fn }, clearInterval() {},
    document, AbortSignal, AbortController, URLSearchParams,
    fetch: (...args) => { requests++; return read(...args) },
    stageReportRevision: revision, roomId: 'room', userId: 'moderator', stageReports: true,
    setStageReportQueue: v => { stage.pending = v }, setStageReportsReady: v => { stage.ready = v },
    setStageHidden: v => { stage.hidden = typeof v === 'function' ? v(stage.hidden) : v },
  })
  await tick()
  assert.equal(stage.pending[0].id, 'private-report')
  return { stage, document, visibility, cleanup, staff, revision, refresh: async () => { refresh(); await tick() },
    get requests() { return requests }, set read(v) { read = v } }
}

test('clears private reports and keeps chat held when moderation is unavailable', async () => {
  for (const read of [async () => ({ ok: false }), async () => response({ pending: [{ id: 'unverified' }] }), async () => { throw Error('timeout') }]) {
    const f = await setup()
    f.read = read
    await f.refresh()
    assert.equal(f.stage.ready, false)
    assert.equal(f.stage.pending.length, 0)
    assert.equal(f.stage.hidden.has('muted'), true)
    f.cleanup()
  }
})

test('drops late staff reports when hidden and rechecks access on return', async () => {
  const f = await setup()
  let finish
  f.read = () => new Promise(resolve => { finish = resolve })
  const refreshing = f.refresh()
  f.document.hidden = true
  f.visibility()
  assert.equal(f.stage.pending.length, 0)
  finish(response(f.staff))
  await refreshing
  assert.equal(f.stage.ready, false)
  assert.equal(f.stage.pending.length, 0)
  await f.refresh()
  assert.equal(f.requests, 2)
  f.read = async () => response({ hidden: ['muted'] })
  f.document.hidden = false
  f.visibility()
  await tick()
  assert.equal(f.stage.ready, true)
  assert.equal(f.stage.pending.length, 0)
  f.cleanup()
})

test('does not restore a report from a snapshot predating its confirmed disposition', async () => {
  const f = await setup()
  let finish
  f.read = () => new Promise(resolve => { finish = resolve })
  const refreshing = f.refresh()
  f.revision.current++
  f.stage.pending = []
  finish(response(f.staff))
  await refreshing
  assert.equal(f.stage.pending.length, 0)
  f.cleanup()
})
