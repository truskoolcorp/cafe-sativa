const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const test = require('node:test')
const ts = require('typescript')

const roomModule = { exports: {} }
new Function('module', 'exports', ts.transpileModule(readFileSync('lib/content/public-rooms.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText)(roomModule, roomModule.exports)
const { PUBLIC_ROOMS, roomEventsHref, roomHostAccess, publicRoomHostDirectory } = roomModule.exports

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


test('all rooms expose a truthful host action on their common hero', () => {
  assert.match(readFileSync('components/events/RoomHero.tsx', 'utf8'), /href=\{hostAccess.href\}/)
  assert.equal(roomHostAccess('bar').href, '/ask?host=laviche')
  assert.equal(roomHostAccess('stage').href, '/ask?host=ahnika')
})

test('the room directory includes every room host and always links to their room', () => {
  const directory = publicRoomHostDirectory()
  assert.deepEqual(directory.map(host => host.hostId), ['ahnika','andromeda','laviche','aurelio','zaria','keith'])
  assert.equal(directory.find(host => host.hostId === 'ahnika').roomHref, '/stage')
  assert.equal(directory.find(host => host.hostId === 'laviche').roomHref, '/bar')
  for (const host of directory) assert.ok(!host.roomHref.includes('/ask'))
})
