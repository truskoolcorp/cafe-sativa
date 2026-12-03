const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const test = require('node:test')
const ts = require('typescript')

const roomModule = { exports: {} }
new Function('module', 'exports', ts.transpileModule(readFileSync('lib/content/public-rooms.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText)(roomModule, roomModule.exports)
const { PUBLIC_ROOMS, roomEventsHref } = roomModule.exports

test('each public room has one distinct entrance, host image and calendar filter', () => {
  assert.equal(Object.keys(PUBLIC_ROOMS).length, 6)
  assert.equal(new Set(Object.values(PUBLIC_ROOMS).map((room) => room.href)).size, 6)
  for (const [key, room] of Object.entries(PUBLIC_ROOMS)) {
    assert.ok(existsSync(`app${room.href}/page.tsx`), room.href)
    const image = readFileSync(`public${room.image}`)
    assert.equal(image.toString('ascii', 0, 4), 'RIFF')
    assert.equal(image.toString('ascii', 8, 12), 'WEBP')
    assert.ok(room.alt.includes(room.host))
    assert.equal(roomEventsHref(key), `/events?category=${key}`)
  }
})
