// Build the real dated card route in isolation: no venue routes, secrets or provider calls.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const sharp = require('sharp')

// This is a dedicated build/OCR integration fixture, not a generic unit test.
const root = path.resolve(__dirname, '../..')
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
  const evidenceDir = process.env.KITCHEN_CARD_EVIDENCE_DIR || path.join(fixture, 'evidence')
  try {
    await fs.mkdir(evidenceDir, { recursive: true })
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
    const expected = {
      '2026-12-19': ['Dec 19 2026', 'Lemon-Oregano Chickpeas', 'Ginger Lime Fizz'],
      '2026-12-26': ['Dec 26 2026', 'Whipped Feta with Lemon', 'Rosemary Grapefruit Spritz'],
      '2027-01-02': ['Jan 2 2027', 'Lemon-Oregano Chickpeas', 'Rosemary Grapefruit Spritz'],
    }
    const compact = text => text.normalize('NFKD').toLowerCase().replace(/×/g, 'x').replace(/[^a-z0-9]/g, '')
    const thumb = input => sharp(input).removeAlpha().toColourspace('srgb').resize(60, 28, { fit: 'fill' }).raw().toBuffer()
    // Match both rendered photo panels against the exact checked-in assets,
    // allowing JPEG/rasterization differences without accepting a blank panel.
    const sourceThumbs = await Promise.all(assets.map(async asset => thumb(await sharp(path.join(fixture, asset)).resize(600, 282, { fit: 'cover', position: 'centre' }).jpeg({ quality: 86 }).toBuffer())))
    for (const date of Object.keys(expected)) {
      const response = await fetch(url + '?date=' + date, { signal: AbortSignal.timeout(15000) })
      assert.equal(response.status, 200, date)
      assert.match(response.headers.get('content-type'), /^image\/png/)
      const bytes = Buffer.from(await response.arrayBuffer())
      const image = await sharp(bytes).metadata()
      assert.equal(image.width, 1200, date)
      assert.equal(image.height, 630, date)
      await fs.writeFile(path.join(evidenceDir, date + '.png'), bytes)
      for (let i = 0; i < assets.length; i++) {
        const panel = await sharp(bytes).extract({ left: i * 600, top: 0, width: 600, height: 282 }).png().toBuffer()
        const actual = await thumb(panel)
        const reference = sourceThumbs[i]
        assert.equal(actual.length, reference.length)
        const meanDifference = actual.reduce((sum, pixel, index) => sum + Math.abs(pixel - reference[index]), 0) / actual.length
        assert(meanDifference < 28, date + ' photo panel ' + i + ' differs from the exact source crop: ' + meanDifference.toFixed(2))
      }
      // OCR the actual rendered lower panel, not JSX or source metadata.
      const textPath = path.join(evidenceDir, date + '-text.png')
      await sharp(bytes).extract({ left: 0, top: 282, width: 1200, height: 348 }).resize({ width: 2400 }).png().toFile(textPath)
      const ocr = spawnSync('tesseract', [textPath, 'stdout', '--psm', '6', '-l', 'eng'], { encoding: 'utf8', timeout: 20000 })
      assert.equal(ocr.status, 0, String(ocr.error || ocr.stderr))
      await fs.writeFile(path.join(evidenceDir, date + '-ocr.txt'), ocr.stdout)
      const seen = compact(ocr.stdout)
      for (const phrase of [...expected[date], 'Cafe Sativa', 'Saturday Kitchen', '11 a.m. Dallas suggested start', 'Free and self-guided']) {
        assert(seen.includes(compact(phrase)), date + ' rendered text missing: ' + phrase + '\nOCR: ' + ocr.stdout)
      }
      cards.push(bytes)
    }
    assert(!cards[0].equals(cards[1]) && !cards[1].equals(cards[2]), 'date-specific cards must differ')
    for (const query of ['', '?date=2026-12-20', '?date=2026-12-19&date=2026-12-26', '?date=not-a-date']) {
      const response = await fetch(url + query, { signal: AbortSignal.timeout(5000) })
      assert.equal(response.status, 404, query)
    }
    console.log('PASS: Next production build trace contains both approved local assets; three dated cards, source-image panels, visible-text OCR and invalid-date rejection verified.')
  } finally {
    if (server && server.exitCode === null) {
      server.kill()
      await Promise.race([once(server, 'exit'), delay(5000)])
    }
    await fs.rm(fixture, { recursive: true, force: true })
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
