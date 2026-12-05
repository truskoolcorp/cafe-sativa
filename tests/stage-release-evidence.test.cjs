const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const ts = require('typescript')
const vm = require('node:vm')
const scope = { exports: {}, URL }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/events/stage-release-evidence.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, scope)
const { reconcileStageRelease } = scope.exports
const kickoffMs = Date.parse('2026-12-01T06:00:00Z')
const endMs = kickoffMs + 99700
const dueMs = kickoffMs - 86400000
const binding = {
  programId: 'stage-canary',
  eventUrl: 'https://www.cafe-sativa.com/events/stage-canary',
  kickoffMs, endMs,
  promotions: {
    facebook: { metricoolPostId: '123', dueMs, graceMs: 3600000 },
    instagram: { metricoolPostId: '456', dueMs, graceMs: 3600000 },
  },
}
const surface = (kind, observedMs) => {
  const roles = { playback: ['viewerA', 'viewerB'], moderation: ['viewerA', 'viewerB', 'roomModerator'],
    replay: ['entitledViewer', 'nonEntitledViewer'] }[kind]
  return { kind, environment: 'production', programId: binding.programId, eventUrl: binding.eventUrl, observedMs,
    evidenceId: `fixture:${kind}`, observations: roles?.map(role =>
      ({ role, signedIn: true, outcome: role === 'entitledViewer' ? 'allowed' : role === 'nonEntitledViewer' ? 'denied' : 'observed',
        accountRef: `actor:${role}`, evidenceId: `fixture:${kind}:${role}` })) }
}
const published = (network) => {
  const providerId = network === 'facebook' ? '123456789' : 'AbcFixture'
  const publicUrl = `https://www.${network}.com/reel/${providerId}/`
  return { network, brandId: '7605217', metricoolPostId: binding.promotions[network].metricoolPostId, status: 'published',
    observedMs: dueMs + 10000, providerId, publicUrl,
    publicReadback: { observedMs: dueMs + 12000, providerId, publicUrl, evidenceId: `readback:${network}` },
  }
}
const surfaces = [
  surface('lobby', kickoffMs - 1), surface('playback', kickoffMs + 10),
  surface('moderation', kickoffMs + 20), surface('destination', kickoffMs - 20),
  surface('replay', endMs + 10),
]
const now = endMs + 100

test('all surfaces and both independent network receipts are required', () => {
  const facebook = published('facebook')
  assert.equal(reconcileStageRelease(binding, {surfaces, networks: [facebook]}, now).complete, false)
  assert.equal(reconcileStageRelease(binding, {surfaces, networks: [facebook, published('instagram')]}, now).complete, true)
})

test('provider published without independent readback is not a complete receipt', () => {
  const facebook = {...published('facebook'), publicReadback: undefined}
  const result = reconcileStageRelease(binding, {surfaces, networks: [facebook, published('instagram')]}, now)
  assert.equal(result.checks.facebook, 'needs_reconciliation')
  assert.equal(result.checks.instagram, 'verified')
})

test('bare production observations cannot establish playback, moderator coverage, or both replay access results', () => {
  const networks = [published('facebook'), published('instagram')]
  for (const kind of ['playback', 'moderation', 'replay']) {
    const target = surfaces.find(row => row.kind === kind)
    const others = surfaces.filter(row => row.kind !== kind)
    const [one, two, ...rest] = target.observations
    for (const invalid of [
      { observations: undefined }, { environment: 'preview' }, { observations: [one, ...rest] },
      { observations: [one, { ...two, accountRef: one.accountRef }, ...rest] },
      { observations: [one, { ...two, evidenceId: one.evidenceId }, ...rest] },
      { observations: [one, { ...two, evidenceId: target.evidenceId }, ...rest] },
      { observations: [one, { ...two, role: one.role }, ...rest] },
      { observations: [one, { ...two, signedIn: false }, ...rest] },
      { observations: [one, { ...two, outcome: 'allowed' }, ...rest] },
    ]) {
      const result = reconcileStageRelease(binding, { surfaces: [...others, { ...target, ...invalid }], networks }, now)
      assert.notEqual(result.checks[kind], 'verified')
      assert.equal(result.complete, false)
      assert.equal(result.checks.facebook, 'verified')
    }
  }
})

test('a passing readback does not mask incomplete evidence recorded at the same timestamp', () => {
  const exact = published('facebook')
  const future = { ...exact, publicReadback: { ...exact.publicReadback, observedMs: now + 1 } }
  for (const networks of [[exact, future], [future, exact]]) {
    assert.equal(reconcileStageRelease(binding, { surfaces, networks }, now).checks.facebook, 'needs_reconciliation')
  }
})

test('a profile cannot stand in for a public post even when the receipt URLs agree', () => {
  for (const network of ['facebook', 'instagram']) {
    const exact = published(network)
    const publicUrl = `https://www.${network}.com/cafesativainc/`
    const matchedProfile = { ...exact, publicUrl, publicReadback: { ...exact.publicReadback, publicUrl } }
    assert.equal(reconcileStageRelease(binding, { surfaces, networks: [matchedProfile] }, now).checks[network],
      'needs_reconciliation')
  }
})

test('identical recorded URLs cannot substitute another post on the same network', () => {
  for (const [network, publicUrl] of [
    ['facebook', 'https://www.facebook.com/456/posts/987'],
    ['facebook', 'https://www.facebook.com/permalink.php?story_fbid=987&id=456'],
    ['instagram', 'https://www.instagram.com/p/WrongFixture/'],
  ]) {
    const exact = published(network)
    const wrong = { ...exact, publicUrl, publicReadback: { ...exact.publicReadback, publicUrl } }
    assert.equal(reconcileStageRelease(binding, { surfaces, networks: [wrong] }, now).checks[network],
      'needs_reconciliation')
  }
})

test('reads a Facebook story ID and a Metricool Instagram permalink ID as exact post identities', () => {
  const facebook = published('facebook'), instagram = published('instagram')
  const publicUrl = `https://m.facebook.com/story.php?id=456&story_fbid=${facebook.providerId}`
  const validFacebook = { ...facebook, publicUrl, publicReadback: { ...facebook.publicReadback, publicUrl } }
  const validInstagram = { ...instagram, providerId: instagram.publicUrl,
    publicReadback: { ...instagram.publicReadback, providerId: instagram.publicUrl } }
  assert.equal(reconcileStageRelease(binding, { surfaces, networks: [validFacebook, validInstagram] }, now).complete, true)
  const wrongId = 'https://www.instagram.com/reel/WrongFixture/'
  const wrongInstagram = { ...validInstagram, providerId: wrongId,
    publicReadback: { ...validInstagram.publicReadback, providerId: wrongId } }
  assert.equal(reconcileStageRelease(binding, { surfaces, networks: [validFacebook, wrongInstagram] }, now).checks.instagram,
    'needs_reconciliation')
})

test('split promotions cannot borrow the other network’s approved scheduler ID or public readback', () => {
  const facebook = published('facebook'), instagram = published('instagram')
  const cases = [
    { ...instagram, metricoolPostId: facebook.metricoolPostId },
    { ...instagram, publicReadback: facebook.publicReadback },
    { ...instagram, publicReadback: { ...instagram.publicReadback, providerId: 'other-post' } },
    { ...instagram, publicReadback: { ...instagram.publicReadback, publicUrl: 'https://www.instagram.com/reel/other-post/' } },
    { ...instagram, publicReadback: { ...instagram.publicReadback, evidenceId: '' } },
  ]
  for (const wrong of cases) {
    const result = reconcileStageRelease(binding, { surfaces, networks: [facebook, wrong] }, now)
    assert.equal(result.checks.instagram, 'needs_reconciliation')
    assert.equal(result.checks.facebook, 'verified')
    assert.equal(result.complete, false)
  }
  const partial = { ...binding, promotions: { facebook: binding.promotions.facebook } }
  assert.equal(reconcileStageRelease(partial, { surfaces, networks: [facebook, instagram] }, now).checks.instagram, 'held')
})

test('a preview cannot declare its own URL canonical even if all surface evidence matches it', () => {
  const eventUrl = 'https://preview.example.com/events/stage-canary'
  const result = reconcileStageRelease({ ...binding, eventUrl }, {
    surfaces: surfaces.map(row => ({ ...row, eventUrl })),
    networks: [published('facebook'), published('instagram')],
  }, now)
  assert.equal(result.complete, false)
  assert.equal(result.checks.playback, 'held')
})

test('overdue scheduling is ambiguous, not failure or retry authority', () => {
  const facebook = {...published('facebook'), status: 'scheduled', observedMs: dueMs}
  const evidence = {surfaces: [], networks: [facebook]}
  assert.equal(reconcileStageRelease(binding, evidence, dueMs + 30000).checks.facebook, 'pending')
  assert.equal(reconcileStageRelease(binding, evidence, now).checks.facebook, 'needs_reconciliation')
})

test('a confirmed single-network failure does not demote the verified sibling', () => {
  const facebook = {...published('facebook'), status: 'failed'}
  const result = reconcileStageRelease(binding, {surfaces, networks: [facebook, published('instagram')]}, now)
  assert.equal(result.checks.facebook, 'failed')
  assert.equal(result.checks.instagram, 'verified')
  assert.equal(result.complete, false)
})

test('wrong brand, post, URL host, and contradictory provider evidence fail closed', () => {
  const facebook = published('facebook')
  for (const input of [
    [{...facebook, brandId: '5373515'}],
    [{...facebook, metricoolPostId: 'other'}],
    [{...facebook, publicUrl: 'https://facebook.com.example.com/reel/fixture'}],
    [facebook, {...facebook, status: 'failed'}],
  ]) assert.equal(reconcileStageRelease(binding, {surfaces, networks: input}, now).checks.facebook, 'needs_reconciliation')
})

test('preview URLs, rehearsal observations, pre-end replay and future evidence do not count', () => {
  const evidence = {networks: [], surfaces: [
    {...surface('lobby', kickoffMs - 1), eventUrl: 'https://preview.example.com/events/stage-canary'},
    surface('moderation', kickoffMs - 100), surface('replay', endMs - 1),
    surface('destination', now + 1),
  ]}
  const {checks} = reconcileStageRelease(binding, evidence, now)
  assert.equal(checks.lobby, 'needs_reconciliation')
  assert.equal(checks.moderation, 'needs_reconciliation')
  assert.equal(checks.replay, 'held')
  assert.equal(checks.destination, 'held')
})
