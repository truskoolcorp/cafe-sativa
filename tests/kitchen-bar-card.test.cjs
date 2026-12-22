const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

test('dated share card production trace explicitly includes only both existing fixed host images', () => {
  const root = path.resolve(__dirname, '..')
  const config = require('../next.config.js')
  const includes = config.experimental.outputFileTracingIncludes['/events/kitchen-and-bar/card']
  assert.deepEqual(includes, ['./public/rooms/andromeda-kitchen-host.webp', './public/rooms/laviche-bar-host.webp'])
  for (const asset of includes) {
    const stat = fs.statSync(path.join(root, asset))
    assert(stat.isFile() && stat.size > 0)
  }
})
