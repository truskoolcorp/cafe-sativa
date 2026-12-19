'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { auditCafeMetricoolQueue: audit } = require('../scripts/cafe-metricool-queue-audit.cjs')

const wrap = (...data) => ({ brandId: '7605217', data })
const hash = text => require('node:crypto').createHash('sha256').update(text).digest('hex')
const reference = { brandId: '7605217', postId: '12345', postUuid: '-123', networks: ['facebook', 'instagram'],
  captionHash: hash('Not returned'), scheduledAt: '2026-12-19T19:00:00Z' }
const pending = network => ({ network, status: 'PENDING' })
const queued = {
  id: 12345, uuid: '-123', autoPublish: true, draft: false,
  publicationDate: { dateTime: '2026-12-19T13:00:00', timezone: 'America/Chicago' },
  providers: [pending('facebook'), pending('instagram')],
  text: 'Not returned', media: ['private-media-reference'], creatorUserMail: 'private-email',
}
const states = rows => rows.map(row => [row.network, row.state])

test('reports pending channels separately; a third channel cannot borrow Facebook or Instagram approval', () => {
  const out = audit(wrap(reference), wrap({ ...queued, providers: [...queued.providers, pending('youtube')] }))
  assert.deepEqual(states(out), [
    ['facebook', 'ledger_reference_matched'], ['instagram', 'ledger_reference_matched'], ['youtube', 'network_not_in_ledger'],
  ])
  assert.deepEqual(Object.keys(out[0]), ['postId', 'network', 'scheduledLocal', 'state'])
})

test('keeps untracked, changed, and ambiguous references distinct', () => {
  for (const [ledger, queue, expected] of [
    [wrap(), wrap(queued), 'no_approved_ledger_reference'],
    [wrap(reference), wrap({ ...queued, uuid: '-777' }), 'ledger_identity_mismatch'],
    [wrap(reference), wrap({ ...queued, id: 999 }), 'ledger_identity_mismatch'],
    [wrap(reference), wrap(queued, { ...queued, id: 999, draft: true }), 'queue_identity_ambiguous'],
  ]) {
    assert.ok(audit(ledger, queue).every(row => row.state === expected))
    assert.equal(audit(ledger, queue).length, 2)
  }
})

test('does not present drafts or manual items as pending; reconciles reported publications separately', () => {
  const queue = wrap({ ...queued, autoPublish: false }, { ...queued, id: 456, uuid: '-456', draft: true },
    { ...queued, id: 789, uuid: '-789', providers: [{ network: 'instagram', status: 'PUBLISHED' }, pending('facebook')] })
  assert.deepEqual(states(audit(wrap(), queue)), [
    ['instagram', 'provider_reported_published_no_approved_ledger_reference'],
    ['facebook', 'no_approved_ledger_reference'],
  ])
})

test('a pending item remains visible when the provider later reports it published', () => {
  const first = { ...queued, providers: [pending('youtube')] }
  const after = { ...first, providers: [{ network: 'youtube', status: 'PUBLISHED', id: 'provider-id', publicUrl: 'private-url' }] }
  assert.deepEqual(states(audit(wrap(), wrap(first))), [['youtube', 'no_approved_ledger_reference']])
  const rows = audit(wrap(), wrap(after))
  assert.deepEqual(states(rows), [['youtube', 'provider_reported_published_no_approved_ledger_reference']])
  assert.doesNotMatch(JSON.stringify(rows), /provider-id|private-url/)
})

test('reported publications still require exact channel, caption, timing and identities', () => {
  const published = { ...queued, providers: [{ network: 'facebook', status: 'PUBLISHED' }] }
  for (const [changes, ledger, state] of [
    [{}, wrap(reference), 'ledger_reference_matched'],
    [{ text: 'changed' }, wrap(reference), 'caption_mismatch'],
    [{ uuid: '-999' }, wrap(reference), 'ledger_identity_mismatch'],
    [{ publicationDate: { ...queued.publicationDate, dateTime: '2026-12-19T13:00:01' } }, wrap(reference), 'schedule_mismatch'],
    [{ providers: [{ network: 'youtube', status: 'PUBLISHED' }] }, wrap(reference), 'network_not_in_ledger'],
  ]) {
    assert.equal(audit(ledger, wrap({ ...published, ...changes }))[0].state, 'provider_reported_published_' + state)
  }
})

test('a record lacking a verified shape is not silently cleared', () => {
  for (const changes of [{ autoPublish: undefined }, { autoPublish: 'true' }, { draft: undefined }, { uuid: '' },
    { providers: [pending('facebook'), pending('facebook')] }, { providers: [pending('unknown')] },
    { publicationDate: { dateTime: '2026-12-19T12:00:00', timezone: 'UTC' } },
    { publicationDate: { dateTime: '2026-02-30T12:00:00', timezone: 'America/Chicago' } },
    { publicationDate: { dateTime: '2026-12-19T24:00:00', timezone: 'America/Chicago' } }]) {
    assert.deepEqual(states(audit(wrap(reference), wrap({ ...queued, ...changes }))), [[null, 'queue_record_unconfirmed']])
  }
  assert.deepEqual(states(audit(wrap(), wrap(null))), [[null, 'queue_record_unconfirmed']])
})

test('flags unexpected provider states without suppressing pending siblings or echoing raw states', () => {
  for (const status of ['NEW_PROVIDER_STATE', 'pending', undefined, '']) {
    const providers = [{ network: 'facebook', status }, pending('instagram')]
    const out = audit(wrap(reference), wrap({ ...queued, providers }))
    assert.deepEqual(states(out), [['facebook', 'provider_status_unconfirmed'], ['instagram', 'ledger_reference_matched']])
    assert.deepEqual(Object.keys(out[0]), ['postId', 'network', 'scheduledLocal', 'state'])
  }
})

test('rejects wrong brands and duplicate approval references', () => {
  assert.throws(() => audit(wrap(reference), { brandId: '456', data: [] }), /brand-scoped/)
  assert.throws(() => audit(wrap(reference, reference), wrap(queued)), /duplicate/)
  assert.throws(() => audit(wrap({ ...reference, networks: ['facebook', 'facebook'] }), wrap(queued)), /duplicate/)
})

test('same planner references cannot conceal edits to the approved caption or time', () => {
  for (const [changes, state] of [
    [{ text: 'Not returned ' }, 'caption_mismatch'],
    [{ text: undefined }, 'caption_unconfirmed'],
    [{ publicationDate: { ...queued.publicationDate, dateTime: '2026-12-19T13:00:01' } }, 'schedule_mismatch'],
  ]) {
    const rows = audit(wrap(reference), wrap({ ...queued, ...changes }))
    assert.deepEqual(states(rows), [['facebook', state], ['instagram', state]])
    assert.doesNotMatch(JSON.stringify(rows), /Not returned|private-media-reference|private-email/)
  }
})

test('a wrapper cannot grant approval to legacy, unscoped, or incomplete references', () => {
  for (const change of [{ brandId: '5373515' }, { brandId: undefined }, { scheduledAt: undefined },
    { scheduledAt: '2026-12-19T19:00:00' }, { scheduledAt: '2026-02-30T19:00:00Z' },
    { captionHash: undefined }, { captionHash: 'invalid' }]) {
    const rows = audit(wrap({ ...reference, ...change }), wrap(queued))
    assert.deepEqual(states(rows), [['facebook', 'approval_unconfirmed'], ['instagram', 'approval_unconfirmed']])
  }
})

test('uses Chicago summer time and refuses a repeated fall-back hour without an offset', () => {
  for (const [scheduledAt, dateTime, state] of [
    ['2026-07-10T18:00:00.000Z', '2026-07-10T13:00:00', 'ledger_reference_matched'],
    ['2026-11-01T06:30:00Z', '2026-11-01T01:30:00', 'schedule_ambiguous'],
    ['2026-11-01T07:30:00Z', '2026-11-01T01:30:00', 'schedule_ambiguous'],
  ]) {
    const rows = audit(wrap({ ...reference, scheduledAt }), wrap({ ...queued, publicationDate: { ...queued.publicationDate, dateTime } }))
    assert.deepEqual(states(rows), [['facebook', state], ['instagram', state]])
  }
})
