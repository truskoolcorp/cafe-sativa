'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { reconcileStagePlayback } = require('../scripts/stage-playback-receipt.cjs');

const manifest = {
  programSlug: 'fixture-concert', deploymentId: 'dpl_Fixture', mediaSha256: 'b'.repeat(64), mediaBytes: 2048,
  startsAt: '2026-12-01T06:00:00Z', performanceEndsAt: '2026-12-01T06:01:39.700Z',
};
const asOf = '2026-12-01T06:25:00Z';
const binding = (({ programSlug, deploymentId, mediaSha256 }) => ({ programSlug, deploymentId, mediaSha256 }))(manifest);
const range = { ...binding, kind: 'production-origin-get', observedAt: '2026-12-01T06:00:31.868Z', status: 206, bytes: 128, contentType: 'video/mp4', contentRange: 'bytes 0-127/2048' };
const completed = { ...binding, kind: 'hosted-viewer', sessionRef: 'session_a', viewerRef: 'viewer_aaa', observedAt: '2026-12-01T06:01:39.700Z', firstFrameAt: '2026-12-01T06:00:00Z', signedIn: true, outcome: 'completed', audioConfirmed: true, endedConfirmed: true, playedMs: 99_700 };
const reconcile = (...receipts) => reconcileStagePlayback(manifest, receipts, asOf);

test('does not count an in-window byte probe or a full origin response as a viewer', () => {
  assert.equal(reconcile(range).originTransport, 'range-observed');
  const { contentRange, ...full } = range;
  const result = reconcile(range, { ...full, status: 200, bytes: 2048 });
  assert.equal(result.originTransport, 'full-payload-observed');
  assert.equal(result.distinctCompletedViewers, 0);
});

test('ignores JSON tickets, wrong bindings, malformed ranges and out-of-window reads', () => {
  const result = reconcile(
    { ...range, status: 200, contentType: 'application/json' },
    { ...range, deploymentId: 'dpl_Other' },
    { ...range, programSlug: 'other-concert' },
    { ...range, mediaSha256: 'a'.repeat(64) },
    { ...range, contentRange: 'bytes 1-127/2048' },
    { ...range, observedAt: manifest.performanceEndsAt },
  );
  assert.equal(result.originTransport, 'unverified');
  assert.equal(result.ignoredReceipts, 6);
});

test('counts only distinct viewers with qualifying hosted sessions', () => {
  const result = reconcile(completed, completed, { ...completed, sessionRef: 'session_b' },
    { ...completed, sessionRef: 'session_c', viewerRef: 'viewer_bbb' });
  assert.equal(result.distinctCompletedViewers, 2);
  assert.equal(result.signedInSessionReceipts, 3);
});

test('holds conflicting, unauthenticated, partial, silent and future results', () => {
  const result = reconcile(completed, { ...completed, outcome: 'failed' },
    { ...completed, sessionRef: 'session_b', signedIn: false },
    { ...completed, sessionRef: 'session_c', audioConfirmed: false },
    { ...completed, sessionRef: 'session_d', playedMs: 98_000 },
    { ...completed, sessionRef: 'session_e', observedAt: '2026-12-01T06:26:00Z' },
    { ...completed, sessionRef: 'session_f', observedAt: '2026-12-01T06:00:30Z' });
  assert.equal(result.distinctCompletedViewers, 0);
  assert.equal(result.conflictingSessionReceipts, 1);
  assert.equal(result.performanceWindow, 'elapsed');
});

test('allows later receipt collection but not playback extending beyond the approved window', () => {
  const laterReceipt = { ...completed, observedAt: '2026-12-01T06:03:19Z' };
  assert.equal(reconcile(laterReceipt).distinctCompletedViewers, 1);
  assert.equal(reconcile({ ...laterReceipt, firstFrameAt: '2026-12-01T06:01:39Z' }).distinctCompletedViewers, 0);
  assert.equal(reconcile({ ...laterReceipt, playedMs: 99_701 }).distinctCompletedViewers, 0);
});

test('a bound unauthenticated failure contradicts a completion for the same session regardless of order', () => {
  const failed = { ...completed, signedIn: false, viewerRef: undefined, outcome: 'failed' };
  for (const observations of [[failed, completed], [completed, failed]]) {
    const result = reconcile(...observations);
    assert.equal(result.distinctCompletedViewers, 0);
    assert.equal(result.conflictingSessionReceipts, 1);
    assert.equal(result.signedInSessionReceipts, 1);
  }
  assert.equal(reconcile(failed).signedInSessionReceipts, 0);
  assert.equal(reconcile(completed, { ...failed, sessionRef: 'session_b' }).distinctCompletedViewers, 1);
});

test('distinguishes boundaries and fails closed on unbound inputs', () => {
  assert.equal(reconcileStagePlayback(manifest, [], '2026-12-01T05:59:59Z').performanceWindow, 'upcoming');
  assert.equal(reconcileStagePlayback(manifest, [], manifest.startsAt).performanceWindow, 'open');
  assert.equal(reconcileStagePlayback(manifest, [], manifest.performanceEndsAt).performanceWindow, 'elapsed');
  assert.throws(() => reconcileStagePlayback({ ...manifest, mediaSha256: '' }, [], asOf), /Invalid Stage manifest/);
  assert.throws(() => reconcileStagePlayback(manifest, {}, asOf), /Invalid Stage manifest/);
});

test('rejects impossible calendar timestamps in the approval, report cutoff, and receipts', () => {
  const impossibleStart = '2026-11-31T06:00:00Z';
  const impossibleEnd = '2026-11-31T06:01:39.700Z';
  assert.throws(() => reconcileStagePlayback({ ...manifest, startsAt: impossibleStart }, [], asOf), /Invalid Stage manifest/);
  assert.throws(() => reconcileStagePlayback({ ...manifest, performanceEndsAt: impossibleEnd }, [], asOf), /Invalid Stage manifest/);
  assert.throws(() => reconcileStagePlayback(manifest, [], '2026-11-31T06:25:00Z'), /Invalid Stage manifest/);
  assert.equal(reconcile({ ...range, observedAt: '2026-11-31T06:00:31.868Z' }).originTransport, 'unverified');
  assert.equal(reconcile({ ...completed, observedAt: impossibleEnd }).distinctCompletedViewers, 0);
  assert.equal(reconcile({ ...completed, firstFrameAt: impossibleStart }).distinctCompletedViewers, 0);
  assert.equal(reconcile({ ...completed, observedAt: completed.observedAt+'\n' }).distinctCompletedViewers, 0);
});

test('accepts equivalent exact UTC representations without changing the playback bounds', () => {
  assert.equal(reconcile({ ...completed, firstFrameAt: '2026-12-01T06:00:00.0Z', observedAt: '2026-12-01T06:01:39.7Z' }).distinctCompletedViewers, 1);
});
