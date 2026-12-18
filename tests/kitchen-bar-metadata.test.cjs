const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// Execute the checked-in route's real metadata function and page resolver;
// unrelated UI leaves are inert and no production database calls are allowed.
function load(file, dependencies = {}) {
  const resolved = path.resolve(__dirname, '..', file)
  const mod = { exports: {} }
  const code = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  const run = vm.runInThisContext('(function(module,exports,require){' + code + '\n})')
  const fallback = createRequire(resolved)
  run(mod, mod.exports, specifier => Object.hasOwn(dependencies, specifier) ? dependencies[specifier] : fallback(specifier))
  return mod.exports
}
const recipes = load('lib/content/room-recipes.ts')
const series = load('lib/events/kitchen-bar-series.ts')
const dateFormat = load('lib/events.ts', {
  '@/lib/supabase/server': { createClient() { throw Error('database access is forbidden in metadata fixture') } },
  '@/lib/events/hit-em-premiere': {},
})
function RoomRecipes() { return null }
const page = load('app/events/kitchen-and-bar/page.tsx', {
  '@/components/events/KitchenCookbookCard': { KitchenCookbookCard: () => null },
  '@/components/events/HospitalityRoom': { RoomRecipes },
  '@/components/events/KitchenBarSeries': { KitchenBarSeries: () => null },
  '@/lib/content/room-recipes': recipes,
  '@/lib/events': dateFormat,
  '@/lib/events/kitchen-bar-series': series,
})
function findElement(node, type) {
  if (Array.isArray(node)) {
    for (const child of node) { const found = findElement(child, type); if (found) return found }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (node.type === type) return node
  return findElement(node.props?.children, type)
}

const cases = [
  ['2026-12-05', 'Lemon-Oregano Chickpeas', 'Rosemary Grapefruit Spritz'],
  ['2026-12-19', 'Lemon-Oregano Chickpeas', 'Ginger Lime Fizz'],
  ['2026-12-26', 'Whipped Feta with Lemon', 'Rosemary Grapefruit Spritz'],
  ['2027-01-02', 'Lemon-Oregano Chickpeas', 'Rosemary Grapefruit Spritz'],
]
for (const [date, dish, drink] of cases) {
  test('exact dated page and sharing metadata agree for ' + date, () => {
    const input = { searchParams: { date } }
    const meta = page.generateMetadata(input)
    const exact = 'https://www.cafe-sativa.com/events/kitchen-and-bar?date=' + date
    assert.equal(meta.alternates.canonical, exact)
    assert.equal(meta.openGraph.url, exact)
    assert.equal(meta.title, 'Saturday Kitchen × Bar: ' + dish + ' + ' + drink)
    assert.equal(meta.openGraph.title, meta.title)
    assert.equal(meta.twitter.title, meta.title)
    assert.equal(meta.twitter.card, 'summary')
    assert.equal(meta.openGraph.images, undefined)
    assert.equal(meta.twitter.images, undefined)
    assert(meta.description.includes(date) && meta.description.includes(dish) && meta.description.includes(drink))
    assert.match(meta.description, /Free, self-guided.*no sign-in or livestream/)
    const tree = page.default(input)
    assert.deepEqual(findElement(tree, RoomRecipes)?.props.recipes.map(r => r.title), [dish, drink])
    assert.equal(findElement(tree, 'time')?.props.dateTime, series.findKitchenBar(date).startsAt)
  })
}
test('invalid, overflowing and duplicate dates never return share metadata or recipe content', () => {
  for (const date of ['2026-12-20', '2027-02-30', '../tickets', ['2026-12-19','2026-12-26'], '']) {
    const input = { searchParams: { date } }
    assert.throws(() => page.generateMetadata(input), /NEXT_(NOT_FOUND|HTTP_ERROR_FALLBACK;404)/)
    assert.throws(() => page.default(input), /NEXT_(NOT_FOUND|HTTP_ERROR_FALLBACK;404)/)
  }
})
test('undated route follows the next occurrence without returning a homepage canonical', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-19T17:25:01Z') })
  const input = { searchParams: {} }
  const meta = page.generateMetadata(input)
  assert.equal(meta.alternates.canonical, 'https://www.cafe-sativa.com/events/kitchen-and-bar?date=2026-12-26')
  assert.deepEqual(findElement(page.default(input), RoomRecipes)?.props.recipes.map(r => r.title), ['Whipped Feta with Lemon', 'Rosemary Grapefruit Spritz'])
})
