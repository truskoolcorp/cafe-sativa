const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const { test } = require('node:test')
const vm = require('node:vm')
const { vipReplayId } = require('../lib/events/vip-replay-selection.ts')

const source = stripTypeScriptTypes(readFileSync(require.resolve('../app/api/account/replays/route.ts'), 'utf8')
  .replace(/^import .*\n/gm, '').replace(/^export /gm, ''))
const id = n => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const day = n => new Date(Date.UTC(2025, 0, n)).toISOString()
const row = n => ({
  id: id(n), title: `Show ${n}`, description: null, release_at: day(n),
  status: 'published', approved_at: day(1), storage_bucket: 'fixture', storage_path: `show-${n}.mp4`,
})

function fixture() {
  const rows = Array.from({ length: 51 }, (_, i) => row(i + 1))
  const state = { viewer: 'vip', privateBucket: true, exacts: [], lists: [], signed: [], mutateOnSecondRead: false }
  const db = {
    from(table) {
      const filters = []
      const chain = {
        select: () => chain,
        eq: (key, value) => { filters.push(r => r[key] === value); return chain },
        not: (key, op, value) => { assert.equal(op, 'is'); filters.push(r => r[key] !== value); return chain },
        lte: (key, value) => { filters.push(r => r[key] <= value); return chain },
        order: () => chain,
        limit: async n => {
          state.lists.push(n)
          return { data: rows.filter(r => filters.every(f => f(r))).toReversed().slice(0, n) }
        },
        maybeSingle: async () => {
          if (table === 'cs_music_releases') return { data: null }
          const matched = rows.find(r => filters.every(f => f(r)))
          state.exacts.push(matched?.id ?? null)
          return { data: matched && state.mutateOnSecondRead && state.exacts.length === 2
            ? { ...matched, storage_path: 'changed.mp4' } : matched }
        },
      }
      return chain
    },
    storage: {
      getBucket: async () => ({ data: { public: !state.privateBucket } }),
      from: bucket => ({ createSignedUrl: async (path, ttl) => {
        state.signed.push([bucket, path, ttl])
        return { data: { signedUrl: 'https://example.invalid/signed' } }
      } }),
    },
  }
  const get = vm.runInNewContext(`${source}\nGET`, {
    NextResponse: { json: Response.json.bind(Response) }, vipReplayId,
    process: { env: {} }, STAGE_REPLAY_COLUMNS: '*', STAGE_REPLAY_BUCKET: 'stage',
    readStageReplayApprovals: () => [],
    createClient: () => ({
      auth: { getUser: async () => ({ data: { user: state.viewer ? { id: id(90) } : null } }) },
      from: () => ({ select() { return this }, eq() { return this }, maybeSingle: async () => ({ data: { tier: state.viewer } }) }),
    }),
    loungeMembershipTier: member => member?.tier,
    createAdminClient: () => db,
  })
  return { rows, state, request: query => get({ nextUrl: new URL(`https://example.invalid/api/account/replays${query}`) }) }
}

test('a VIP archive permalink includes a released recording older than the latest 50 without exposing storage details', async () => {
  const f = fixture()
  const recent = await (await f.request('')).json()
  assert.equal(recent.items.length, 50)
  assert.equal(recent.items.some(item => item.id === id(1)), false)
  const response = await f.request(`?show=${id(1).toUpperCase()}`)
  const { items } = await response.json()
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.equal(items.length, 51)
  assert.deepEqual(items[0], { id: id(1), title: 'Show 1', description: null, release_at: day(1) })
  assert.deepEqual(f.state.exacts, [id(1)])
  assert.deepEqual(f.state.lists, [50, 50])
})

test('exact playback stays independent of catalog size and rechecks storage before signing', async () => {
  const f = fixture()
  assert.equal((await f.request(`?play=${id(1)}`)).status, 200)
  assert.deepEqual(f.state.lists, [])
  assert.deepEqual(f.state.exacts, [id(1), id(1)])
  assert.deepEqual(f.state.signed, [['fixture', 'show-1.mp4', 120]])
  const changed = fixture()
  changed.state.mutateOnSecondRead = true
  assert.equal((await changed.request(`?play=${id(1)}`)).status, 404)
  assert.deepEqual(changed.state.signed, [])
  const publicBucket = fixture()
  publicBucket.state.privateBucket = false
  assert.equal((await publicBucket.request(`?play=${id(1)}`)).status, 503)
  assert.deepEqual(publicBucket.state.signed, [])
})

test('targeting never admits an unapproved, unreleased or unproven Stage replay', async () => {
  for (const changes of [{ status: 'draft' }, { approved_at: null }, { release_at: '2999-01-01T00:00:00Z' }, { storage_bucket: 'stage' }]) {
    const f = fixture()
    Object.assign(f.rows[0], changes)
    const target = await (await f.request(`?show=${id(1)}`)).json()
    assert.equal(target.items.some(item => item.id === id(1)), false)
    assert.equal((await f.request(`?play=${id(1)}`)).status, 404)
    assert.deepEqual(f.state.signed, [])
  }
})

test('replay targeting does not query the archive for signed-out and non-VIP members or malformed playback IDs', async () => {
  const f = fixture()
  f.state.viewer = null
  assert.equal((await f.request(`?show=${id(1)}`)).status, 401)
  f.state.viewer = 'explorer'
  assert.deepEqual(await (await f.request(`?play=${id(1)}`)).json(), { entitled: false, items: [] })
  f.state.viewer = 'vip'
  assert.equal((await f.request('?play=bad')).status, 400)
  assert.deepEqual(f.state.exacts, [])
  assert.deepEqual(f.state.lists, [])
})
