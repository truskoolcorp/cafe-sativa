const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript')
const assert = require('node:assert/strict'), { test } = require('node:test')
const scope = { exports: {}, Date, Number }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/events/host-interaction-policy.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, scope)
const decide = scope.exports.hostInteractionPolicy
const assignments = [
  { host: 'ahnika', role: 'performing', startsAt: 100, endsAt: 200 },
  { host: 'laviche', role: 'involved', startsAt: 90, endsAt: 250 }
]
test('anonymous and signed-in visitors can use unrelated hosts during show', () => {
  for (const host of ['zaria', 'ginger', 'andromeda', 'freya', 'don-aurelio'])
    for (const signedIn of [false, true]) assert.equal(decide(host, signedIn, assignments, 150).allowed, true)
})
test('involved host shows busy notification only to guests', () => {
  const guest = decide('laviche', false, assignments, 150)
  assert.equal(guest.allowed, false)
  assert.equal(guest.code, 'host_event_sign_in')
  assert.equal(guest.offerSignIn, true)
  assert.equal(decide('laviche', true, assignments, 150).allowed, true)
})
test('performer silence overrides participation, authentication and sign-in CTA', () => {
  for (const signedIn of [false, true]) {
    const result = decide('ahnika', signedIn, [...assignments, {host:'ahnika',role:'involved',startsAt:90,endsAt:250}], 150)
    assert.equal(result.code, 'host_performing')
    assert.equal(result.offerSignIn, false)
  }
})
test('per-turn re-evaluation handles guest session crossing start and end', () => {
  for (const [now, allowed] of [[89,true],[90,false],[249,false],[250,true]])
    assert.equal(decide('laviche', false, assignments, now).allowed, allowed)
  assert.equal(decide('ahnika', true, assignments, 99).allowed, true)
  assert.equal(decide('ahnika', true, assignments, 100).allowed, false)
  assert.equal(decide('ahnika', true, assignments, 200).allowed, true)
})
test('multiple concurrent events are scoped by exact host identity', () => {
  const events = [...assignments, {host:'zaria',role:'involved',startsAt:120,endsAt:180}]
  assert.equal(decide('zaria', false, events, 150).code, 'host_event_sign_in')
  assert.equal(decide('zaria', true, events, 150).allowed, true)
  assert.equal(decide('zaria', false, events, 180).allowed, true)
  assert.equal(decide('ginger', false, events, 150).allowed, true)
})
test('unknown or malformed authority fails closed, authoritative empty list permits access', () => {
  assert.equal(decide('zaria', false, null, 150).code, 'host_status_unavailable')
  assert.equal(decide('zaria', true, [{host:'zaria',role:'performing',startsAt:200,endsAt:100}],150).code, 'host_status_unavailable')
  assert.equal(decide('zaria', false, [], 150).allowed, true)
})
