const test = require('node:test')
const assert = require('node:assert/strict')
const { stageTimedCueAt } = require('../lib/events/stage-link-cue.ts')
const { stageTimedDestinationForAudience: project } = require('../lib/events/stage-timed-destination.ts')

const kickoffMs = Date.parse('2026-12-10T06:00:00Z')
const endMs = kickoffMs + 100_000
const event = { occurrenceId: 'concert-2026-12-10', kickoffMs, endMs }
const card = { id: 'exact-dress', kind: 'product', catalogId: 'catalog:garment-52:variant-09',
  destination: 'https://example.com/products/dress?variant=09', label: 'Explore the dress', offsetMs: 5_000 }
const showAt = kickoffMs + card.offsetMs
const valid = { occurrenceId: event.occurrenceId, cardId: card.id, kind: card.kind,
  catalogId: card.catalogId, destination: card.destination, state: 'verified',
  checkedMs: kickoffMs - 3000, validUntilMs: endMs + 1000, evidenceId: 'qa:catalog-19' }

test('only the exact fresh card enters the guest response at the server cue', () => {
  assert.equal(project(event, card, [valid], showAt - 1), null)
  assert.deepEqual(project(event, card, [valid], showAt), {
    id: card.id, kind: 'product', label: card.label, href: card.destination, showAt,
  })
  assert.equal(project(event, card, [valid], valid.validUntilMs), null)
  assert.equal(project(event, card, [], endMs), null)
})

test('held, expired, conflicting or changed approval never falls back to old approval', () => {
  for (const change of [
    { state: 'held' }, { catalogId: 'catalog:another-variant' }, { destination: card.destination + '&changed=1' },
    { kind: 'music' }, { evidenceId: '' }, { validUntilMs: showAt }, { checkedMs: showAt + 1 },
  ]) {
    const newer = { ...valid, checkedMs: showAt, ...change }
    for (const rows of [[valid, newer], [newer, valid]]) assert.equal(project(event, card, rows, showAt), null)
  }
  assert.equal(project(event, card, [valid, { ...valid, evidenceId: 'qa:conflict' }], showAt), null)
  assert.equal(project(event, card, [{ ...valid, occurrenceId: 'another-occurrence' }], showAt), null)
  assert.equal(project(event, card, [{ ...valid, cardId: 'another-card' }], showAt), null)
})

test('invalid cue times and unsafe destinations cannot produce a link', () => {
  for (const offset of [-1, .5, NaN, endMs - kickoffMs, Number.MAX_SAFE_INTEGER]) {
    assert.equal(stageTimedCueAt(kickoffMs, endMs, offset), null)
  }
  assert.equal(stageTimedCueAt(kickoffMs, endMs, 0), kickoffMs)
  const destination = 'http://example.com/products/dress'
  assert.equal(project(event, { ...card, destination }, [{ ...valid, destination }], showAt), null)
})
