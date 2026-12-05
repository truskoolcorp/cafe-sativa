const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')

function load(path, imports = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, Buffer, require: name => imports[name] ?? require(name) })
  return exports
}

const manifest = load('lib/content/canonical-room-preview.ts')

test('only these two rooms accept their individually pinned assets and clip hashes', () => {
  const stage = manifest.canonicalRoomPreview('stage')
  const gallery = manifest.canonicalRoomPreview('gallery')
  assert.notEqual(stage.sourceSha, gallery.sourceSha)
  assert.notEqual(stage.sha, gallery.sha)
  assert.equal(manifest.canonicalRoomPreview('bar'), null)
  assert.equal(manifest.canonicalRoomPreview('__proto__'), null)
  assert.equal(manifest.matchesRoomPreview(Buffer.from('test'), stage), false)
  const fake = Buffer.alloc(stage.size)
  fake.write('ftyp', 4)
  assert.equal(manifest.matchesRoomPreview(fake, stage), false)
})

test('intake rejects unauthorized, cross-origin or changed bytes before opening storage', async () => {
  let admin = false
  const route = load('app/api/content/canonical-room-preview/route.ts', {
    'next/server': { NextResponse: { json: (body, { status }) => ({ body, status }) } },
    '@/lib/content/canonical-room-preview': manifest,
    '@/lib/content/auth': { isContentAdmin: async () => admin },
    '@/lib/content/policy': {},
    '@/lib/supabase/admin': { createAdminClient: () => assert.fail('invalid intake opened storage') },
  })
  function request(room, payload, origin = 'https://www.cafe-sativa.com') {
    const url = new URL(`https://www.cafe-sativa.com/api/content/canonical-room-preview?room=${room}`)
    const request = new Request(url, { method: 'POST', headers: { origin, 'content-type': 'video/mp4' }, body: payload })
    return { nextUrl: url, body: request.body, headers: request.headers }
  }
  const clip = Buffer.alloc(manifest.canonicalRoomPreview('stage').size)
  clip.write('ftyp', 4)
  assert.equal((await route.POST(request('stage', clip))).status, 401)
  admin = true
  assert.equal((await route.POST(request('stage', clip, 'https://example.com'))).status, 403)
  assert.equal((await route.POST(request('bar', clip))).status, 400)
  assert.equal((await route.POST(request('gallery', clip))).status, 413)
  assert.equal((await route.POST(request('stage', clip))).status, 422)
})

test('the real exported masters pass the byte gate and cannot cross rooms', { skip: !process.env.CAFE_ROOM_PREVIEW_QA_DIR }, () => {
  for (const [room, other] of [['stage', 'gallery'], ['gallery', 'stage']]) {
    const clip = fs.readFileSync(`${process.env.CAFE_ROOM_PREVIEW_QA_DIR}/${room}-motion-preview.mp4`)
    assert.equal(manifest.matchesRoomPreview(clip, manifest.canonicalRoomPreview(room)), true)
    assert.equal(manifest.matchesRoomPreview(clip, manifest.canonicalRoomPreview(other)), false)
  }
})

test('exact intake stages privately, preserves prior review on retry, and refuses replaced canon', { skip: !process.env.CAFE_ROOM_PREVIEW_QA_DIR }, async () => {
  const { jobId, assetId, sourceSha } = manifest.canonicalRoomPreview('stage')
  const clip = fs.readFileSync(`${process.env.CAFE_ROOM_PREVIEW_QA_DIR}/stage-motion-preview.mp4`)
  let canonical = { id: assetId, sha256: sourceSha, active: true }
  let job = null, saved = null, copies = 0
  const bucket = {
    async upload(path, bytes, options) {
      assert.equal(path, `${jobId}.mp4`)
      assert.equal(options.upsert, false)
      if (saved) return { error: 'Already exists' }
      saved = new Blob([bytes]); copies++
      return {}
    },
    async download() { return { data: saved } },
  }
  const query = table => ({
    select() { return this }, eq() { return this },
    async maybeSingle() { assert.equal(table, 'cs_canonical_assets'); return { data: canonical } },
    async single() { assert.equal(table, 'cs_content_jobs'); return { data: job } },
    async upsert(row, options) {
      assert.equal(table, 'cs_content_jobs')
      assert.equal(row.status, 'pending_qa')
      assert.equal(row.qa_approved_by, undefined)
      assert.equal(options.ignoreDuplicates, true)
      job ??= row
      return {}
    },
  })
  const { POST } = load('app/api/content/canonical-room-preview/route.ts', {
    'next/server': { NextResponse: { json: (body, { status }) => ({ body, status }) } },
    '@/lib/content/canonical-room-preview': manifest,
    '@/lib/content/auth': { isContentAdmin: async () => true },
    '@/lib/content/policy': { approvedAsset: asset => asset?.active, CONTENT_POLICY: { version: 'test' } },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      from: query, storage: { getBucket: async () => ({ data: { public: false } }), from: () => bucket },
    }) },
  })
  function request() {
    const url = new URL('https://www.cafe-sativa.com/api/content/canonical-room-preview?room=stage')
    const request = new Request(url, { method: 'POST', headers: { origin: url.origin, 'content-type': 'video/mp4' }, body: clip })
    return { nextUrl: url, body: request.body, headers: request.headers }
  }
  assert.equal((await POST(request())).body.status, 'pending_qa')
  job.status = 'approved'
  assert.equal((await POST(request())).body.status, 'approved')
  canonical = { ...canonical, id: 'replacement' }
  assert.equal((await POST(request())).status, 409)
  assert.equal(copies, 1)
})
