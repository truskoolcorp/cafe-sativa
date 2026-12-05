const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function load(path, imports = {}) {
  const exports = {}
  const code = ts.transpileModule(fs.readFileSync(path, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  }).outputText
  vm.runInNewContext(code, { exports, Map, Set, require: name => imports[name] ?? require(name) })
  return exports
}

const cards = load('lib/content/room-feature-cards.ts')
const overview = {
  id: 'overview-id', site_category: 'community', title: 'At the Table: the Café Sativa conversation',
  copy_final: 'Pull up a chair with Keith and Laviche.', media_url: null, cover_url: '/room-cover.png', released: true,
}
const tour = {
  ...overview, id: 'tour-id', title: 'A place for At the Table',
  copy_final: 'Take a look at the long table.', media_url: '/api/content/media/items/tour-id',
}
const other = { ...overview, id: 'story-id', title: 'A Conversation with Keith', copy_final: 'An independent editorial story.' }

test('known duplicate pairs use the tour media and the series description for each matching room', () => {
  for (const [site_category, tourTitle, overviewTitle] of [
    ['community', tour.title, overview.title],
    ['kitchen', 'Inside the virtual Kitchen', 'The Kitchen: featured chefs and Café Sativa After Dark'],
    ['bar', 'A moment at the virtual bar', 'A first look at The Bar'],
    ['cigar_lounge', 'The virtual Cigar Lounge', 'The Cigar Lounge: conversation, craft and guided formats'],
    ['stage', 'The Stage room preview', 'The Stage: voices, verses and an open floor'],
    ['gallery', 'The Gallery room preview', 'Gallery: art within the Café Sativa vision'],
    ['gallery', 'The Gallery room preview', 'Explore the Café Sativa Gallery'],
  ]) {
    const text = { ...overview, site_category, title: overviewTitle }
    const video = { ...tour, site_category, title: tourTitle }
    const result = cards.roomFeatureCards([text, other, video])
    assert.equal(result.length, 2)
    assert.equal(result[0].item, other)
    assert.equal(result[1].item, video)
    assert.equal(result[1].overview, text)
  }
})

test('leaves different covers, pending media, and ambiguous or unrelated pairs alone', () => {
  for (const items of [
    [overview], [tour], [tour, other], [{ ...tour, released: false }, overview], [tour, { ...overview, released: false }],
    [tour, { ...overview, cover_url: '/different.png' }], [{ ...tour, cover_url: null }, { ...overview, cover_url: null }],
    [tour, overview, { ...tour, id: 'second-video' }], [tour, overview, { ...overview, id: 'second-overview' }],
  ]) assert.equal(cards.roomFeatureCards(items).length, items.length)
})

test('the room UI renders one video with the existing poster and both deep links', async () => {
  const { SiteFeatures } = load('components/events/SiteFeatures.tsx', {
    '@/lib/content/room-feature-cards': cards,
    '@/lib/content/site': { getSiteContent: async () => [overview, tour] },
    '@/lib/content/media-access': { canDownloadContentMedia: async () => false },
    './ContentVideo': load('components/events/ContentVideo.tsx'),
  })
  const rendered = renderToStaticMarkup(await SiteFeatures({ category: 'community' }))
  assert.equal((rendered.match(/<article\b/g) ?? []).length, 1)
  assert.equal((rendered.match(/<video\b/g) ?? []).length, 1)
  assert.match(rendered, /poster="\/room-cover\.png"/)
  assert.doesNotMatch(rendered, /<img|Download video|Take a look at the long table/)
  assert.match(rendered, /id="feature-overview-id"/)
  assert.match(rendered, /id="feature-tour-id"/)
  assert.match(rendered, /Pull up a chair with Keith and Laviche/)
})
