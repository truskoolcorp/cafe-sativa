'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { auditCafeMetricoolQueue: audit } = require('../scripts/cafe-metricool-queue-audit.cjs')

const wrap = (...data) => ({ brandId: '7605217', data })
const reference = { postId: '12345', postUuid: '-123', networks: ['facebook', 'instagram'] }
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

test('does not present drafts, manually posted items, or published channels as pending', () => {
  const queue = wrap({ ...queued, autoPublish: false }, { ...queued, id: 456, uuid: '-456', draft: true },
    { ...queued, id: 789, uuid: '-789', providers: [{ network: 'instagram', status: 'PUBLISHED' }, pending('facebook')] })
  assert.deepEqual(states(audit(wrap(), queue)), [['facebook', 'no_approved_ledger_reference']])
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
