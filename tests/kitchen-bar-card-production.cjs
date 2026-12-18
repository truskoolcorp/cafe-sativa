// Build the real dated card route in isolation: no venue routes, secrets or provider calls.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const sharp = require('sharp')

const root = path.resolve(__dirname, '..')
const route = 'app/events/kitchen-and-bar/card/route.tsx'
const assets = ['public/rooms/andromeda-kitchen-host.webp', 'public/rooms/laviche-bar-host.webp']
const deps = [
  'next.config.js', 'package.json', 'tsconfig.json', route,
  'lib/content/room-recipes.ts', 'lib/events/kitchen-bar-series.ts',
  'components/events/HospitalityRoom.tsx', 'components/ui/button.tsx', 'lib/utils.ts',
  ...assets,
]
const cli = require.resolve('next/dist/bin/next')
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }

async function run() {
  const fixture = await fs.mkdtemp(path.join(root, '.kitchen-card-fixture-'))
  let server
  try {
    for (const file of deps) {
      const dest = path.join(fixture, file)
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.copyFile(path.join(root, file), dest)
    }
    await fs.symlink(path.join(root, 'node_modules'), path.join(fixture, 'node_modules'), 'dir')
    await fs.writeFile(path.join(fixture, 'app/layout.tsx'), 'export default function Layout({children}: {children: React.ReactNode}) { return <html><body>{children}</body></html> }')
    const build = spawnSync(process.execPath, [cli, 'build'], { cwd: fixture, env, stdio: 'inherit', timeout: 240000 })
    assert.equal(build.status, 0, String(build.error || 'isolated card build failed'))

    // Assert the production route's trace includes both local fixed image files.
    const manifestPath = path.join(fixture, '.next/server/app/events/kitchen-and-bar/card/route.js.nft.json')
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    const traced = new Set(manifest.files.map(file => path.resolve(path.dirname(manifestPath), file)))
    for (const asset of assets) assert(traced.has(path.join(fixture, asset)), 'missing traced asset: ' + asset)

    const listener = net.createServer()
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const port = listener.address().port
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
    server = spawn(process.execPath, [cli, 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: fixture, env, stdio: 'inherit' })
    const url = 'http://127.0.0.1:' + port + '/events/kitchen-and-bar/card'
    let ready = false
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error('Next server exited before readiness')
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(1000) })
        assert.equal(response.status, 404)
        ready = true
        break
      } catch { await delay(250) }
    }
    assert(ready, 'Next server did not become ready')
    const cards = []
    for (const date of ['2026-12-19', '2026-12-26', '2027-01-02']) {
      const response = await fetch(url + '?date=' + date, { signal: AbortSignal.timeout(15000) })
      assert.equal(response.status, 200, date)
      assert.match(response.headers.get('content-type'), /^image\/png/)
      const bytes = Buffer.from(await response.arrayBuffer())
      const image = await sharp(bytes).metadata()
      assert.equal(image.width, 1200, date)
      assert.equal(image.height, 630, date)
      cards.push(bytes)
    }
    assert(!cards[0].equals(cards[1]) && !cards[1].equals(cards[2]), 'date-specific cards must differ')
    for (const query of ['', '?date=2026-12-20', '?date=2026-12-19&date=2026-12-26', '?date=not-a-date']) {
      const response = await fetch(url + query, { signal: AbortSignal.timeout(5000) })
      assert.equal(response.status, 404, query)
    }
    console.log('PASS: Next production build trace contains both approved local assets; three dated cards and invalid-date rejection verified.')
  } finally {
    if (server && server.exitCode === null) {
      server.kill()
      await Promise.race([once(server, 'exit'), delay(5000)])
    }
    await fs.rm(fixture, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
