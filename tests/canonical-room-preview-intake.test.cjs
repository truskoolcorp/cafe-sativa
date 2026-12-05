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
    const clip = fs.readFileSync(`${process.env.CAFE_ROOM_PREVIEW_QA_DIR}/${room}-room-preview.mp4`)
    assert.equal(manifest.matchesRoomPreview(clip, manifest.canonicalRoomPreview(room)), true)
    assert.equal(manifest.matchesRoomPreview(clip, manifest.canonicalRoomPreview(other)), false)
  }
})
