const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(filename, modules = {}) {
  const resolved = path.resolve(filename)
  const instance = new Module(resolved, module)
  instance.filename = resolved
  instance.paths = Module._nodeModulePaths(path.dirname(resolved))
  const fallback = instance.require.bind(instance)
  instance.require = name => Object.hasOwn(modules, name) ? modules[name] : fallback(name)
  const compiled = ts.transpileModule(fs.readFileSync(resolved, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    },
    reportDiagnostics: true,
  })
  assert.equal(compiled.diagnostics.filter(d => d.category === ts.DiagnosticCategory.Error).length, 0)
  instance._compile(compiled.outputText, resolved)
  return instance.exports
}

const data = load('lib/content/opening-menus.ts')
const { OpeningMenu } = load('components/events/OpeningMenu.tsx', {
  '@/lib/content/opening-menus': data,
})
const { readOpeningMenuAccess } = load('lib/content/opening-menu-access.ts', {
  '@/lib/lounge-membership': load('lib/lounge-membership.ts'),
})

const htmlFor = (room, access) => renderToStaticMarkup(React.createElement(OpeningMenu, { room, access }))

test('all public menus show their signatures, preview status and companion links', () => {
  const bar = htmlFor('bar', 'guest')
  assert.match(bar, />La Viche<\/h3>/)
  assert.match(bar, /Tenerife Golden Hour/)
  assert.match(bar, /Alcohol-Free/)
  assert.match(bar, /href="\/kitchen#opening-menu"/)
  assert.match(bar, /href="\/auth\/signin\?next=%2Fbar%23opening-menu"/)
  const kitchen = htmlFor('kitchen', 'guest')
  assert.match(kitchen, />Atlantic Fish, Green Mojo<\/h3>/)
  assert.match(kitchen, /Andromeda Zouganelis/)
  assert.match(kitchen, /Signature pineapple-lime sorbet, with other scoops rotating seasonally\./)
  assert.doesNotMatch(kitchen, /as an opening idea/)
  assert.match(kitchen, /Kitchen × Bar Pairings/)
  assert.match(kitchen, /href="\/bar#opening-menu"/)
  assert.match(kitchen, /href="\/cold-stoned#opening-menu"/)
  const coldStoned = htmlFor('cold-stoned', 'guest')
  assert.match(coldStoned, />Pineapple-Lime Sorbet<\/h3>/)
  assert.match(coldStoned, /Tasting Flight/)
  assert.match(coldStoned, /With Freya/)
  assert.match(coldStoned, /href="\/auth\/signin\?next=%2Fcold-stoned%23opening-menu"/)
  for (const html of [bar, kitchen, coldStoned]) {
    assert.match(html, /Opening Menu Preview/)
    assert.match(html, /not available to order/)
  }
})

test('the public Bar and Kitchen share the charcuterie board and core tapas', () => {
  const bar = htmlFor('bar', 'guest')
  const kitchen = htmlFor('kitchen', 'guest')
  for (const html of [bar, kitchen]) {
    assert.match(html, /Tapas &amp; Boards/)
    assert.equal(html.split('Best of Bread Charcuterie Board').length - 1, 1)
    assert.match(html, /Warm sourdough and grilled flatbread with cured meats, Canarian cheese/)
    for (const dish of ['Papas Arrugadas &amp; Two Mojos', 'Whipped Lemon Feta', 'Charred Carrots &amp; Smoky Chickpeas']) {
      assert.ok(html.includes(dish), dish)
    }
  }
  assert.doesNotMatch(bar, /Charred Octopus/)
  assert.match(kitchen, /Charred Octopus/)
  assert.doesNotMatch(htmlFor('cold-stoned', 'guest'), /Tapas &amp; Boards|Best of Bread/)
})

test('VIP botanical details never render into guest, non-VIP or unavailable responses', () => {
  for (const room of ['bar', 'kitchen', 'cold-stoned']) {
    for (const access of ['guest', 'member', 'unavailable', 'vip']) {
      const html = htmlFor(room, access)
      assert.match(html, /VIP members only/)
      assert.equal(html.includes(data.OPENING_MENUS[room].vip.title), access === 'vip')
      for (const item of data.OPENING_MENUS[room].vip.items) {
        assert.equal(html.includes(item.name.replaceAll('&', '&amp;')), access === 'vip')
        assert.equal(html.includes(item.description), access === 'vip')
      }
    }
  }
})

function clientFor({ user, member, error, authError }) {
  return {
    auth: { getUser: async () => ({ data: { user }, error: authError }) },
    from(table) {
      assert.ok(user, 'Guests must not query memberships')
      assert.equal(table, 'members_v')
      return {
        select() { return this },
        eq(column, id) { assert.equal(column, 'id'); assert.equal(id, user.id); return this },
        async maybeSingle() { return { data: member, error } },
      }
    },
  }
}

test('only an active, unexpired own VIP membership qualifies, including no admin override', async () => {
  const user = { id: 'fixture-user', app_metadata: { cafe_sativa_admin: true } }
  const current_period_end = new Date(Date.now() + 60_000).toISOString()
  const vip = { status: 'active', tier: 'vip', current_period_end }
  const cases = [
    [{ user: null }, 'guest'],
    [{ user, member: vip }, 'vip'],
    [{ user, member: { ...vip, tier: 'regular' } }, 'member'],
    [{ user, member: { ...vip, tier: 'explorer' } }, 'member'],
    [{ user, member: { ...vip, status: 'past_due' } }, 'member'],
    [{ user, member: { ...vip, current_period_end: new Date(0).toISOString() } }, 'member'],
    [{ user, member: null }, 'member'],
    [{ user, member: vip, error: new Error() }, 'unavailable'],
    [{ user, member: vip, authError: new Error() }, 'unavailable'],
  ]
  for (const [fixture, expected] of cases) assert.equal(await readOpeningMenuAccess(clientFor(fixture)), expected)
})
