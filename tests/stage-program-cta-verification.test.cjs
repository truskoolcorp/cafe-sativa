const { test } = require('node:test')
const assert = require('node:assert/strict')
const { validStageProgramCta } = require('../lib/events/stage-program.ts')
const dest = 'https://open.spotify.com/track/5GrVWG25UDXuOyOBjxX0jX'
const verified = { id: 'ahn-track', label: 'Listen to Already Gone', kind: 'music', verification: 'verified',
  verificationEvidence: 'Reviewed exact track: Stage release log', destination: dest }

test('an exact HTTPS track or catalog product is eligible only with explicit verification', () => {
  assert.equal(validStageProgramCta(verified), true)
  assert.equal(validStageProgramCta({ ...verified, kind: 'product', destination: 'https://example.com/products/dress?variant=42' }), true)
  for (const override of [{ verification: 'pending' }, { verification: undefined }, { verificationEvidence: ' ' }, { kind: 'unreviewed' }, { id: 'ahn-track\n' }]) {
    assert.equal(validStageProgramCta({ ...verified, ...override }), false)
  }
})

test('held CTAs have no destination and must provide a reason', () => {
  const held = { id: 'ahn-track', label: 'Listen to Already Gone', kind: 'music', verification: 'held', heldReason: 'Awaiting review' }
  assert.equal(validStageProgramCta(held), true)
  assert.equal(validStageProgramCta({ ...held, destination: dest }), false)
  assert.equal(validStageProgramCta({ ...held, heldReason: '' }), false)
})

test('rejects URL forms that can obscure or silently normalize the actual destination', () => {
  for (const destination of ['http://example.com/item', '//example.com/item', 'https:///example.com/item',
    'https://claimed.example@actual.example/item', 'https://example.com:9443/item',
    ' ' + dest, dest + '\n', 'https://example.com/foo\\bar']) {
    assert.equal(validStageProgramCta({ ...verified, destination }), false, destination)
  }
})
