'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isExistingAhnikaArchive, readStageAsAiredApproval, readStageReplayApprovals, publishStageReplay, stageReplayAsset, stageReplayRow, stageReplayMatches } = require('../lib/content/stage-replay.ts');

function premiereWindow() {
  // Node's standalone TypeScript runner needs the extension Next resolves for us.
  const hook = require('node:module').registerHooks({ resolve(specifier, context, next) {
    if (specifier === './stage-lobby' && context.parentURL?.endsWith('/ahnika-premiere-window.ts')) return next('./stage-lobby.ts', context);
    return next(specifier, context);
  } });
  try { return require('../lib/events/ahnika-premiere-window.ts'); } finally { hook.deregister(); }
}

const approval = {
  eventId: '4a3eea09-16ac-478b-8519-f72aa137c316', eventSlug: 'fixture-show', title: 'Fixture show replay', description: 'Test only',
  startsAt: '2026-12-01T06:00:00.000Z', endsAt: '2026-12-01T06:16:39.700Z', releaseAt: '2026-12-01T06:17:00.000Z',
  approvedAt: '2026-11-30T06:00:00.000Z', approvalRef: 'review:01', rightsRef: 'rights:01', qaRef: 'qa:01', sha256: 'a'.repeat(64),
  coverage: { introEndsMs: 28_000, performanceStartsMs: 30_000, performanceEndsMs: 129_700, runtimeMs: 132_000, runOfShowRef: 'run-card:01' },
};
const now = Date.parse(approval.releaseAt);
const event = { id: approval.eventId, slug: approval.eventSlug, category: 'stage', status: 'completed', starts_at: approval.startsAt, ends_at: approval.endsAt };
const existingArchive = { ...approval, eventId: '5a840b1f-3f80-45c5-a701-815827feb73b', eventSlug: 'ahnika-already-gone', sha256: 'b3966a83bf96e14833821a467681e1e97b644d87b85083f5a297b9c5e596abb8' };
const receipt = {
  version: 1,
  approval,
  production: {
    environment: 'production', mode: 'locked_premiere_master', state: 'completed',
    approvedMasterSha256: approval.sha256, servedMasterSha256: approval.sha256,
    sourceReceiptRef: 'hosted-run:01', rundownRef: approval.coverage.runOfShowRef,
    startedAt: approval.startsAt, endedAt: '2026-12-01T06:02:12.000Z',
    timeline: [
      { kind: 'intro', startMs: 0, endMs: 28_000, source: 'production_master' },
      { kind: 'handoff', startMs: 28_000, endMs: 30_000, source: 'production_master' },
      { kind: 'performance', startMs: 30_000, endMs: 129_700, source: 'production_master' },
      { kind: 'closing', startMs: 129_700, endMs: 132_000, source: 'production_master' },
    ],
  },
};

const readAired = (value, id = approval.eventId) => readStageAsAiredApproval(JSON.stringify(value), id);

function fixture(initial = null, events = [event]) {
  let row = initial;
  const counts = { verify: 0, insert: 0, saved: 0 };
  const store = {
    readEvent: async () => events.length > 1 ? events.shift() : events[0],
    readReplay: async () => row,
    verify: async (asset) => { counts.verify++; assert.deepEqual(asset, stageReplayAsset(approval)); },
    insertMissing: async (next) => { counts.insert++; if (!row) { row = next; counts.saved++; } },
  };
  return { store, counts };
}

test('requires explicit complete approval, legitimate exact time, and nonduplicate bindings', () => {
  assert.deepEqual(readStageReplayApprovals(undefined), []);
  assert.deepEqual(readStageReplayApprovals(JSON.stringify([approval])), [approval]);
  for (const bad of [
    [approval, approval], [{ ...approval, qaRef: '' }], [{ ...approval, rightsRef: undefined }],
    [{ ...approval, startsAt: '2026-11-31T06:00:00.000Z' }], [{ ...approval, releaseAt: approval.startsAt }],
    [{ ...approval, approvedAt: '2026-12-01T07:00:00.000Z' }],
  ]) assert.throws(() => readStageReplayApprovals(JSON.stringify(bad)));
});

test('requires a reviewed intro and performance within the full export', () => {
  for (const coverage of [undefined, { ...approval.coverage, introEndsMs: 0 },
    { ...approval.coverage, performanceStartsMs: 20_000 },
    { ...approval.coverage, performanceEndsMs: 30_000 },
    { ...approval.coverage, runtimeMs: 38_000 },
    { ...approval.coverage, runtimeMs: 132_000.1 },
    { ...approval.coverage, runOfShowRef: '' }]) {
    assert.throws(() => readStageReplayApprovals(JSON.stringify([{ ...approval, coverage }])), /Invalid Stage replay manifest/);
  }
  const noClosing = { ...approval, coverage: { ...approval.coverage, runtimeMs: approval.coverage.performanceEndsMs } };
  assert.deepEqual(readStageReplayApprovals(JSON.stringify([noClosing])), [noClosing]);
});

test('refuses to arm a future master without a handoff or enough booked time', () => {
  const endAt = ms => new Date(Date.parse(approval.startsAt) + ms).toISOString();
  const exact = { ...approval, endsAt: endAt(approval.coverage.runtimeMs) };
  assert.deepEqual(readStageReplayApprovals(JSON.stringify([exact])), [exact]);
  const tooShort = { ...exact, endsAt: endAt(approval.coverage.runtimeMs - 1) };
  const noHandoff = { ...approval, coverage: { ...approval.coverage, performanceStartsMs: approval.coverage.introEndsMs } };
  for (const invalid of [tooShort, noHandoff]) {
    assert.throws(() => readStageReplayApprovals(JSON.stringify([invalid])), /Invalid Stage replay manifest/);
    assert.throws(() => readAired({ ...receipt, approval: invalid }), /Invalid Stage as-aired receipt/);
  }
  const legacy = { ...existingArchive, coverage: noHandoff.coverage };
  assert.deepEqual(readStageReplayApprovals(JSON.stringify([legacy])), [legacy]);
  assert.throws(() => readStageReplayApprovals(JSON.stringify([{ ...legacy, sha256: approval.sha256 }])), /Invalid Stage replay manifest/);
});

test('holds before release, on event mismatch or when event changes during verification', async () => {
  const early = fixture();
  assert.equal(await publishStageReplay(approval, now - 1, early.store), 'not_due');
  assert.deepEqual(early.counts, { verify: 0, insert: 0, saved: 0 });
  for (const incorrect of [null, { ...event, status: 'canceled', slug: 'other-show' }, { ...event, status: 'canceled', ends_at: null }, { ...event, status: 'live' }, { ...event, status: 'scheduled' }, { ...event, ends_at: null }, { ...event, category: 'gallery' }, { ...event, slug: 'other-show' }]) {
    const target = fixture(null, [incorrect]);
    assert.equal(await publishStageReplay(approval, now, target.store), 'event_held');
    assert.equal(target.counts.insert, 0);
  }
});

test('treats exact cancellation as terminal without registering a replay', async () => {
  const canceled = { ...event, status: 'canceled' };
  const beforeVerification = fixture(null, [canceled]);
  assert.equal(await publishStageReplay(approval, now, beforeVerification.store), 'event_canceled');
  assert.deepEqual(beforeVerification.counts, { verify: 0, insert: 0, saved: 0 });
  const duringVerification = fixture(null, [event, canceled]);
  assert.equal(await publishStageReplay(approval, now, duringVerification.store), 'event_canceled');
  assert.deepEqual(duringVerification.counts, { verify: 1, insert: 0, saved: 0 });
});

test('requires a completed production source and an archive that is byte-identical to both reviewed and served master', () => {
  assert.deepEqual(readAired(receipt), approval);
  for (const changes of [
    { environment: 'preview' }, { mode: 'live_capture' }, { state: 'interrupted' },
    { approvedMasterSha256: 'b'.repeat(64) }, { servedMasterSha256: 'b'.repeat(64) },
    { sourceReceiptRef: '' }, { rundownRef: 'some-other-rundown' },
    { startedAt: '2026-12-01T05:59:59.999Z' }, { endedAt: '2026-12-01T06:02:11.749Z' },
    { endedAt: '2026-12-01T06:20:00.000Z' },
  ]) assert.throws(() => readAired({ ...receipt, production: { ...receipt.production, ...changes } }));
  assert.throws(() => readAired(receipt, existingArchive.eventId));
  assert.throws(() => readAired(approval));
});

test('rejects rehearsal cues, skipped transitions, abbreviated sets, and a missing approved close', () => {
  const { timeline } = receipt.production;
  for (const incomplete of [
    [{ ...timeline[0], source: 'rehearsal' }, ...timeline.slice(1)],
    [timeline[0], ...timeline.slice(2)],
    [timeline[0], timeline[1], { ...timeline[2], endMs: 48_000 }, timeline[3]],
    timeline.slice(0, -1),
    timeline.toReversed(),
  ]) assert.throws(() => readAired({ ...receipt, production: { ...receipt.production, timeline: incomplete } }), /Incomplete Stage as-aired timeline/);
  const noClosing = { ...receipt, approval: { ...approval, coverage: { ...approval.coverage, runtimeMs: 129_700 } }, production: { ...receipt.production, timeline: timeline.slice(0, -1) } };
  assert.deepEqual(readAired(noClosing), noClosing.approval);
});

test('keeps only the exact existing archive on the older review path', () => {
  assert.equal(isExistingAhnikaArchive(existingArchive), true);
  assert.equal(isExistingAhnikaArchive(approval), false);
  assert.equal(isExistingAhnikaArchive({ ...existingArchive, sha256: approval.sha256 }), false);
  assert.equal(isExistingAhnikaArchive({ ...existingArchive, eventId: approval.eventId }), false);
  assert.throws(() => readAired({ ...receipt, approval: existingArchive }, existingArchive.eventId));
});

test('registers once on concurrent or repeated runs and never overwrites an existing conflict', async () => {
  const target = fixture();
  await Promise.all([publishStageReplay(approval, now, target.store), publishStageReplay(approval, now, target.store)]);
  assert.equal(target.counts.saved, 1);
  assert.equal(await publishStageReplay(approval, now, target.store), 'already_registered');
  const conflict = fixture({ ...stageReplayRow(approval), title: 'Different release' });
  assert.equal(await publishStageReplay(approval, now, conflict.store), 'identity_conflict');
  assert.equal(conflict.counts.insert, 0);
});

test('cannot publish on verification failure; playback binding rejects changed object or hold', async () => {
  const target = fixture();
  target.store.verify = async () => { throw Error('hash mismatch'); };
  await assert.rejects(publishStageReplay(approval, now, target.store), /hash mismatch/);
  assert.equal(target.counts.insert, 0);
  assert.equal(stageReplayMatches(approval, stageReplayRow(approval)), true);
  assert.equal(stageReplayMatches(approval, { ...stageReplayRow(approval), storage_path: 'wrong.mp4' }), false);
  assert.equal(stageReplayMatches(approval, { ...stageReplayRow(approval), status: 'held' }), false);
});

test('preserves the canonical replay page and closes audience access for ended events', () => {
  const { ahnikaAudiencePhase, ahnikaLegacyReplayEnd, isCanonicalAhnikaPremiere, AHNIKA_PREMIERE_START } = premiereWindow();
  const original = { slug: 'ahnika-already-gone', category: 'stage', starts_at: AHNIKA_PREMIERE_START, presenter_name: 'Ahnika Merlot', ticket_price_cents: 0, ends_at: null };
  for (const status of ['scheduled', 'ended', 'completed']) {
    assert.equal(ahnikaLegacyReplayEnd({ ...original, status }), '2026-12-01T06:16:39.700Z');
  }
  assert.equal(isCanonicalAhnikaPremiere({ ...original, status: 'ended' }), true);
  assert.equal(ahnikaAudiencePhase({ ...original, status: 'ended' }, Date.parse(AHNIKA_PREMIERE_START) - 60_000), 'closed');
  assert.equal(ahnikaLegacyReplayEnd({ ...original, status: 'live' }), null);
  assert.equal(ahnikaLegacyReplayEnd({ ...original, status: 'cancelled' }), null);
  for (const changed of [{ slug: 'another-show' }, { starts_at: '2026-12-02T06:00:00.000Z' }, { presenter_name: 'Another Artist' }, { ticket_price_cents: 1 }, { ends_at: '2026-12-01T06:30:00.000Z' }]) {
    assert.equal(ahnikaLegacyReplayEnd({ ...original, status: 'ended', ...changed }), null);
  }
});
