// Build the actual page, its real rendering components, and the root metadata
// in an isolated Next fixture. No customer accounts, tracking scripts or remote calls.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')
const ts = require('typescript')

const root = path.resolve(__dirname, '../..')
const deps = [
  'next.config.js', 'package.json', 'tsconfig.json',
  'app/events/kitchen-and-bar/page.tsx', 'lib/events.ts',
  'lib/events/kitchen-bar-series.ts', 'lib/content/room-recipes.ts',
  'components/events/KitchenCookbookCard.tsx', 'components/events/KitchenBarSeries.tsx',
  'components/events/HospitalityRoom.tsx', 'components/ui/button.tsx', 'lib/utils.ts',
  'lib/events/hit-em-premiere.ts',
]
const cli = require.resolve('next/dist/bin/next')
const env = { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' }
const decode = s => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&#xD7;|&#215;/gi, '×')
function attrs(tag) {
  return Object.fromEntries(Array.from(tag.matchAll(/([\w:-]+)="([^"]*)"/g), ([, key, value]) => [key.toLowerCase(), decode(value)]))
}
function check(html, date, dish, drink) {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1]
  assert(head, 'HTML head is missing')
  const tags = [...head.matchAll(/<(?:meta|link)\b[^>]*>/gi)].map(([m]) => attrs(m))
  const one = (key, value) => {
    const result = tags.filter(t => t[key] === value)
    assert.equal(result.length, 1, key + '=' + value)
    return result[0]
  }
  const exact = 'https://www.cafe-sativa.com/events/kitchen-and-bar?date=' + date
  const title = 'Saturday Kitchen × Bar: ' + dish + ' + ' + drink
  assert.equal(one('rel', 'canonical').href, exact)
  assert.equal(one('property', 'og:url').content, exact)
  assert.equal(one('property', 'og:title').content, title)
  assert.equal(one('name', 'twitter:title').content, title)
  assert.equal(one('name', 'twitter:card').content, 'summary')
  const desc = one('name', 'description').content
  assert(desc.includes(date) && desc.includes(dish) && desc.includes(drink))
  assert.match(desc, /Free, self-guided.*no sign-in or livestream/)
  assert.equal(one('property', 'og:description').content, desc)
  assert.equal(one('name', 'twitter:description').content, desc)
  assert(!tags.some(t => t.property?.startsWith('og:image') || t.name?.startsWith('twitter:image')), 'unverified social image emitted')
  const documentTitle = decode(head.match(/<title>([^<]*)<\/title>/i)?.[1] || '')
  assert.equal(documentTitle, title + ' | Café Sativa')
  const body = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] || ''
  // Actual HTML must have the exact two recipe headings in the pairing, not just serialized props.
  const headings = [...body.matchAll(/<h3\b[^>]*>([^<]*)<\/h3>/gi)].map(([, v]) => decode(v))
  assert.deepEqual(headings, [dish, drink])
}
async function main() {
  const fixture = await fs.mkdtemp(path.join(root, '.kitchen-meta-fixture-'))
  let server
  try {
    for (const file of deps) {
      const dest = path.join(fixture, file)
      await fs.mkdir(path.dirname(dest), { recursive: true })
      await fs.copyFile(path.join(root, file), dest)
    }
    await fs.symlink(path.join(root, 'node_modules'), path.join(fixture, 'node_modules'), 'dir')
    // The metadata declaration is taken verbatim from the checked-out root layout.
    // Replace unrelated navigation/tracking with a minimal HTML shell.
    const source = await fs.readFile(path.join(root, 'app/layout.tsx'), 'utf8')
    const ast = ts.createSourceFile('layout.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const metadata = ast.statements.find(s => ts.isVariableStatement(s) &&
      s.declarationList.declarations.some(d => d.name.getText(ast) === 'metadata'))
    assert(metadata, 'root metadata declaration missing')
    await fs.writeFile(path.join(fixture, 'app/layout.tsx'),
      "import type { Metadata } from 'next'\n" + metadata.getText(ast) +
      '\nexport default function Layout({children}: {children: React.ReactNode}) { return <html lang="en"><body>{children}</body></html> }\n')
    // Copy the actual SDK boundary; the isolated process has no Supabase environment or credentials.
    await fs.mkdir(path.join(fixture, 'lib/supabase'), { recursive: true })
    await fs.copyFile(path.join(root, 'lib/supabase/server.ts'), path.join(fixture, 'lib/supabase/server.ts'))
    const build = spawnSync(process.execPath, [cli, 'build'], { cwd: fixture, env, stdio: 'inherit', timeout: 240000 })
    assert.equal(build.status, 0, String(build.error || 'isolated metadata build failed'))
    const listener = net.createServer()
    listener.listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const port = listener.address().port
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()))
    server = spawn(process.execPath, [cli, 'start', '-H', '127.0.0.1', '-p', String(port)], { cwd: fixture, env, stdio: 'inherit' })
    const url = 'http://127.0.0.1:' + port + '/events/kitchen-and-bar'
    let ready = false
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) throw new Error('Next server exited before readiness')
      try { const response = await fetch(url, { signal: AbortSignal.timeout(1000) }); if (response.ok) { ready = true; break } } catch {}
      await delay(250)
    }
    assert(ready, 'Next server did not become ready')
    const cases = [
      ['2026-12-05', 'Lemon-Oregano Chickpeas', 'Rosemary Grapefruit Spritz'],
      ['2026-12-19', 'Lemon-Oregano Chickpeas', 'Ginger Lime Fizz'],
      ['2026-12-26', 'Whipped Feta with Lemon', 'Rosemary Grapefruit Spritz'],
      ['2027-01-02', 'Lemon-Oregano Chickpeas', 'Rosemary Grapefruit Spritz'],
    ]
    const options = { headers: { 'User-Agent': 'facebookexternalhit/1.1' }, signal: undefined }
    for (const [date, dish, drink] of cases) {
      const r = await fetch(url + '?date=' + date, { ...options, signal: AbortSignal.timeout(15000) })
      assert.equal(r.status, 200, date)
      check(await r.text(), date, dish, drink)
    }
    for (const query of ['?date=2026-12-20', '?date=2026-12-19&date=2026-12-26', '?date=2027-02-30', '?date=']) {
      const r = await fetch(url + query, { ...options, signal: AbortSignal.timeout(15000) })
      assert.equal(r.status, 404, query)
      const html = await r.text()
      assert(!html.includes('rel="canonical" href="https://www.cafe-sativa.com/events/kitchen-and-bar?date='))
      assert(!html.includes('This pairing’s recipes'))
    }
    const rolling = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) })
    assert.equal(rolling.status, 200)
    const html = await rolling.text()
    const date = html.match(/rel="canonical" href="https:\/\/www\.cafe-sativa\.com\/events\/kitchen-and-bar\?date=(\d{4}-\d{2}-\d{2})"/)?.[1]
    assert(date, 'rolling route canonical must identify an exact date')
    const explicit = await fetch(url + '?date=' + date, { ...options, signal: AbortSignal.timeout(15000) })
    assert.equal(explicit.status, 200)
    const explicitHtml = await explicit.text()
    const heads = h => [...h.matchAll(/<h3\b[^>]*>([^<]*)<\/h3>/g)].map(([, v]) => decode(v))
    const observed = heads(explicitHtml)
    assert.equal(observed.length, 2)
    check(html, date, ...observed)
    check(explicitHtml, date, ...observed)
    console.log('PASS: Actual production-mode Next HTML: four dated pages, exact canonical/OG/Twitter metadata, actual recipe headings, invalid-date 404s and rolling route parity.')
  } finally {
    if (server && server.exitCode === null) {
      server.kill()
      await Promise.race([once(server, 'exit'), delay(5000)])
    }
    await fs.rm(fixture, { recursive: true, force: true })
  }
}
main().catch(e => { console.error(e); process.exitCode = 1 })
