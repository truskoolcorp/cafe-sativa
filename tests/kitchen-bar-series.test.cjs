const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')
const load = (path, dependencies = {}) => {
  const resolved = require('node:path').resolve(__dirname, '..', path)
  const m = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  const run = vm.runInThisContext('(function(module,exports,require){' + code + '\n})')
  const fallback = createRequire(resolved)
  run(m, m.exports, specifier => dependencies[specifier] ?? fallback(specifier))
  return m.exports
}
const series = load('lib/events/kitchen-bar-series.ts')
const { GET } = load('app/events/kitchen-and-bar/calendar/route.ts', { '@/lib/events/kitchen-bar-series': series })
const { KITCHEN_RECIPES, BAR_RECIPES } = load('lib/content/room-recipes.ts')

test('begins Dec 5 at Dallas 11 a.m., for about 25 minutes', () => {
  const first = series.upcomingKitchenBar(new Date('2026-12-01T18:00:00Z'))[0]
  assert.equal(first.startsAt, '2026-12-05T17:00:00.000Z')
  assert.equal(first.endsAt, '2026-12-05T17:25:00.000Z')
  assert.equal(first.dish, 'lemon-oregano-chickpeas')
  assert.equal(first.drink, 'rosemary-grapefruit-spritz')
})

test('DST preserves local 11 a.m. in both directions', () => {
  assert.equal(series.findKitchenBar('2027-03-13').startsAt, '2027-03-13T17:00:00.000Z')
  assert.equal(series.findKitchenBar('2027-03-20').startsAt, '2027-03-20T16:00:00.000Z')
  assert.equal(series.findKitchenBar('2027-11-06').startsAt, '2027-11-06T16:00:00.000Z')
  assert.equal(series.findKitchenBar('2027-11-13').startsAt, '2027-11-13T17:00:00.000Z')
})

test('rotates all four actual published pairings, then repeats', () => {
  const slots = series.upcomingKitchenBar(new Date('2026-12-01T00:00:00Z'), 5)
  slots.forEach(slot => {
    assert.ok(KITCHEN_RECIPES.find(dish => dish.id === slot.dish))
    assert.ok(BAR_RECIPES.find(drink => drink.id === slot.drink && drink.yield.includes('alcohol-free')))
  })
  assert.equal(new Set(slots.slice(0, 4).map(slot => String([slot.dish, slot.drink]))).size, 4)
  assert.deepEqual([slots[4].dish, slots[4].drink], [slots[0].dish, slots[0].drink])
})

test('calendar advances automatically, including across year and during the slot', () => {
  assert.equal(series.upcomingKitchenBar(new Date('2026-12-05T17:24:59Z'), 1)[0].date, '2026-12-05')
  assert.equal(series.upcomingKitchenBar(new Date('2026-12-05T17:25:00Z'), 1)[0].date, '2026-12-12')
  assert.equal(series.upcomingKitchenBar(new Date('2026-12-28T00:00:00Z'), 1)[0].date, '2027-01-02')
  assert.equal(series.upcomingKitchenBar(new Date(), 9999).length, 8)
  assert.deepEqual(series.upcomingKitchenBar(new Date(NaN)), [])
})

test('does not turn unsupported dates into an event', () => {
  for (const date of ['2026-11-28', '2026-12-06', '2027-02-30', '../tickets', ['2026-12-05'], '2026-12-5', null]) {
    assert.equal(series.findKitchenBar(date), null)
  }
})

test('calendar download has no signup and uses secure public links with stable UID', async () => {
  const r = GET(new Request('https://preview.example/events/kitchen-and-bar/calendar?date=2026-12-05'))
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('content-type'), 'text/calendar; charset=utf-8')
  const body = await r.text()
  assert.match(body, /UID:kitchen-bar-2026-12-05@cafe-sativa.com\r\n/)
  assert.match(body, /DTSTART:20261205T170000Z\r\nDTEND:20261205T172500Z\r\n/)
  assert.match(body.replace(/\r\n /g, ''), /URL:https:\/\/www\.cafe-sativa\.com\/events\/kitchen-and-bar\?date=2026-12-05/)
  assert.equal(GET(new Request('https://example.com/?date=2026-12-05&date=2026-12-12')).status, 404)
  assert.equal(GET(new Request('https://example.com/?date=2026-12-06')).status, 404)
})
