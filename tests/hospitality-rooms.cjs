const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const ts = require('typescript')
const vm = require('node:vm')

test('the three public rooms use confirmed calendar categories and schedule anchors', () => {
  const map = { kitchen: 'kitchen', bar: 'bar', 'at-the-table': 'community' }
  for (const [path, category] of Object.entries(map)) {
    const src = fs.readFileSync(`app/${path}/page.tsx`, 'utf8')
    assert.ok(src.includes(`getUpcomingEvents({ category: '${category}', futureOnly: true })`))
    assert.ok(src.includes('scheduleTitle='))
    assert.ok(src.includes(`https://www.cafe-sativa.com/${path}`))
  }
  assert.match(fs.readFileSync('components/events/CategoryPage.tsx', 'utf8'), /id="room-schedule"/)
})

test('the homepage and both navigation surfaces expose the room links', () => {
  for (const file of ['components/home/ExploreVenue.tsx', 'components/site/Navbar.tsx', 'components/site/Footer.tsx', 'app/venue/page.tsx']) {
    const source = fs.readFileSync(file, 'utf8')
    for (const path of ['/kitchen', '/bar', '/at-the-table']) assert.ok(source.includes(path), `${file} lacks ${path}`)
  }
})

test('all starter recipes have unique slugs, ingredients, methods and serving notes', () => {
  const source = fs.readFileSync('lib/content/room-recipes.ts', 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const context = { exports: {} }
  vm.runInNewContext(outputText, context)
  const { KITCHEN_RECIPES, BAR_RECIPES } = context.exports
  assert.equal(KITCHEN_RECIPES.length, 2)
  assert.equal(BAR_RECIPES.length, 2)
  const all = [...KITCHEN_RECIPES, ...BAR_RECIPES]
  assert.equal(new Set(all.map(recipe => recipe.id)).size, all.length)
  for (const recipe of all) {
    assert.match(recipe.id, /^[a-z]+(?:-[a-z]+)+$/)
    assert.ok(recipe.ingredients.length >= 4)
    assert.ok(recipe.steps.length >= 2)
    assert.ok(recipe.servingNote)
  }
  for (const recipe of BAR_RECIPES) assert.match(recipe.yield, /alcohol-free/)
})

test('hospitality uses three distinct accessible editorial photos without changing the common hero policy', () => {
  const paths = { kitchen: 'andromeda-kitchen-host', bar: 'laviche-bar-host', 'at-the-table': 'keith-laviche-table-hosts' }
  for (const [route, asset] of Object.entries(paths)) {
    const source = fs.readFileSync(`app/${route}/page.tsx`, 'utf8')
    assert.ok(source.includes(`editorialHero={{ src: '/rooms/${asset}.webp', alt: '`))
    assert.ok(fs.statSync(`public/rooms/${asset}.webp`).size < 250000)
  }
  assert.ok(!fs.readFileSync('components/events/HospitalityRoom.tsx', 'utf8').includes('/api/hosts/portrait'))
  assert.match(fs.readFileSync('app/at-the-table/page.tsx', 'utf8'), /led by founder Keith Ingram, with Laviche Cárdenas as co-host/)
})
