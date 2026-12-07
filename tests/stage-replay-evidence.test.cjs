'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerHooks } = require('node:module');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const hook = registerHooks({ resolve(specifier, context, next) {
  if (specifier === './stage-replay' && context.parentURL?.endsWith('/stage-replay-evidence.ts')) return next('./stage-replay.ts', context);
  if (context.parentURL?.endsWith('/stage-replay-server.ts')) {
    if (specifier === 'server-only') return { url: 'data:text/javascript,export%20{}', shortCircuit: true };
    if (specifier === '@/lib/events/ahnika-premiere-window') return { url: 'data:text/javascript,export%20const%20ahnikaLegacyReplayEnd%20=%20()%20=>%20null', shortCircuit: true };
    if (specifier.startsWith('@/lib/content/')) return next(pathToFileURL(resolve(__dirname, `..${specifier.slice(1)}.ts`)).href, context);
  }
  return next(specifier, context);
} });
let makeStageAsAiredReceipt, prepareRecentStageAsAiredReceipt, assertStageAsAiredSource, storeStageRecorderReport, scanRecentStageRecorderGaps;
try {
  ({ makeStageAsAiredReceipt } = require('../lib/content/stage-replay-evidence.ts'));
  ({ prepareRecentStageAsAiredReceipt, assertStageAsAiredSource, storeStageRecorderReport, scanRecentStageRecorderGaps } = require('../lib/content/stage-replay-server.ts'));
} finally { hook.deregister(); }
const { readStageAsAiredApproval, publishStageReplay, stageReplayAsset } = require('../lib/content/stage-replay.ts');

const eventId = '1682b666-1c2a-4540-8d75-9b62540e2ab6';
const sha256 = 'a'.repeat(64);
const now = Date.parse('2026-12-03T07:15:00.000Z');
const approval = {
  eventId, eventSlug: 'future-locked-stage-fixture', title: 'Locked Stage fixture', description: 'Test only',
  startsAt: '2026-12-03T07:00:00.000Z', endsAt: '2026-12-03T07:10:00.000Z', releaseAt: '2026-12-03T07:10:00.000Z',
  approvedAt: '2026-12-02T08:00:00.000Z', approvalRef: 'review:01', rightsRef: 'rights:01', qaRef: 'qa:01', sha256,
  coverage: { introEndsMs: 28_000, performanceStartsMs: 30_000, performanceEndsMs: 129_700, runtimeMs: 132_000, runOfShowRef: 'run-card:01' },
};
const timeline = [ ['intro', 0, 28_000], ['handoff', 28_000, 30_000], ['performance', 30_000, 129_700], ['closing', 129_700, 132_000] ]
  .map(([kind, startMs, endMs]) => ({ kind, startMs, endMs, source: 'production_master', privateDebug: 'do-not-copy' }));
const finished = '2026-12-03T07:02:13.000Z';
const originalLock = { created_at: '2026-12-02T09:00:00.123456+00:00', updated_at: '2026-12-02T09:00:00.123456+00:00' };
const deploymentId = 'dpl_TestFixture';
const session = (n) => ({ sessionRef: `sessionfixture${n}`, viewerRef: `viewerfixture${n}`, signedIn: true, outcome: 'completed', deploymentId,
  mediaSha256: sha256, firstFrameAt: '2026-12-03T07:00:01.000Z', endedAt: finished, observedAt: '2026-12-03T07:03:00.000Z', audioConfirmed: true, endedConfirmed: true, playedRangesMs: [[0, 132_000]] });
const evidence = { version: 1, environment: 'production', state: 'completed', mode: 'locked_premiere_master', eventId, eventSlug: approval.eventSlug,
  deploymentId, servedMasterSha256: sha256, mediaBytes: 430_000, startedAt: approval.startsAt, endedAt: finished,
  rundownRef: approval.coverage.runOfShowRef, timeline, sessions: [session(1), session(2)],
  origin: { observedAt: '2026-12-03T07:00:01.000Z', contentType: 'video/mp4', status: 206, bytes: 200, contentRange: 'bytes 0-199/430000' },
};
const derive = (ev = evidence, appr = approval, asOf = now) => makeStageAsAiredReceipt(JSON.stringify(appr), JSON.stringify(ev), eventId, asOf);

test('recorder gap scan distinguishes event drift and missing, invalid and unreadable evidence after grace', async () => {
  let status = 'ended', slug = approval.eventSlug, sourcePresent = false, sourceReadFailed = false, scanCapped = false;
  let eventPresent = true, startsAt = approval.startsAt, playbackLookups = 0;
  let playbackReadFailed = false;
  let playbackRaw = JSON.stringify(evidence);
  const raw = JSON.stringify({ ...approval, releaseAt: '2026-12-05T07:10:00.000Z' });
  const name = `${eventId}.json`;
  const item = { id: 'locked', name, ...originalLock, metadata: { size: Buffer.byteLength(raw) } };
  const db = {
    storage: {
      getBucket: async () => ({ data: { public: false } }),
      from: () => ({
        list: async (prefix, options) => {
          if (prefix === 'locked-stage-approvals-v1') {
            if (options.search) {
              assert.equal(options.search, name);
              return { data: [item] };
            }
            assert.equal(options.limit, 11);
            return { data: [item, ...Array.from({length:scanCapped ? 10 : 0}, (_, i) => ({ name:`folder-${i}` }))] };
          }
          assert.equal(prefix, 'production-playback-v1');
          assert.equal(options.search, name);
          playbackLookups++;
          return sourceReadFailed ? { error:'read failure' } : { data:sourcePresent ? [{ name, id:'playback', metadata:{size:Buffer.byteLength(playbackRaw)} }] : [] };
        },
        download: async key => {
          if (key === `locked-stage-approvals-v1/${name}`) return { data:new Blob([raw]) };
          assert.equal(key, `production-playback-v1/${name}`);
          return playbackReadFailed ? {error:'download failure'} : { data:new Blob([playbackRaw]) };
        },
      }),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: eventPresent ? {
      id:eventId, slug, category:'stage', status, starts_at:startsAt, ends_at:approval.endsAt,
    } : null }) }) }) }),
  };
  const deadline = Date.parse(approval.endsAt) + 30 * 60_000;
  const clear = { missing:0, invalid:0, eventMismatch:0, unavailable:0, capped:false };
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline - 1), clear);
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, missing:1 });
  status = 'canceled';
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), clear);
  assert.equal(playbackLookups, 1);
  for (const drift of [
    { status:'canceled', slug:'wrong-stage' },
    { status:'canceled', startsAt:'2026-12-03T07:01:00.000Z' },
    { status:'live' },
    { status:'ended', startsAt:'2026-12-03T07:01:00.000Z' },
    { status:'ended', eventPresent:false },
  ]) {
    ({ status, slug = approval.eventSlug, startsAt = approval.startsAt, eventPresent = true } = drift);
    assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline - 1), clear);
    assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, eventMismatch:1 });
    assert.equal(playbackLookups, 1);
  }
  eventPresent = true;
  sourcePresent = true;
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), clear);
  for (const bad of ['{', JSON.stringify({...evidence,environment:'preview'}), JSON.stringify({...evidence,sessions:[session(1)]})]) {
    playbackRaw = bad;
    assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, invalid:1 });
  }
  playbackReadFailed = true;
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, unavailable:1 });
  playbackReadFailed = false;
  sourceReadFailed = true;
  scanCapped = true;
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, unavailable:1, capped:true });
  sourceReadFailed = false;
  item.updated_at = '2026-12-03T07:00:00.000001Z';
  const lookupsBefore = playbackLookups;
  assert.deepEqual(await scanRecentStageRecorderGaps(db, deadline), { ...clear, unavailable:1, capped:true });
  assert.equal(playbackLookups, lookupsBefore);
});

test('independent evidence produces a deterministic private receipt, with no viewer or debug data', () => {
  const { receipt, mediaBytes } = derive();
  assert.equal(derive().receipt, receipt);
  assert.equal(mediaBytes, 430_000);
  assert.deepEqual(readStageAsAiredApproval(receipt, eventId), approval);
  assert.match(JSON.parse(receipt).production.sourceReceiptRef, /^playback:[0-9a-f]{64}$/);
  assert.doesNotMatch(receipt, /viewerfixture|sessionfixture|privateDebug|do-not-copy/);
});

test('rejects preview, interrupted, mismatched and relay-only evidence', () => {
  for (const change of [ { environment: 'preview' }, { state: 'interrupted' }, { servedMasterSha256: 'b'.repeat(64) }, { deploymentId: 'dpl_OtherFixture' },
    { origin: { ...evidence.origin, contentType: 'application/json' } }, { origin: { ...evidence.origin, contentRange: 'bytes 0-199/999999' } },
    { timeline: timeline.toReversed() }, { endedAt: '2026-12-03T07:02:11.749Z' } ]) assert.throws(() => derive({ ...evidence, ...change }));
});

test('accepts small browser dispatch lag only with exact full playback inside the booked window', () => {
  const shortWallEnd = '2026-12-03T07:02:11.750Z';
  const full = n => ({ ...session(n), firstFrameAt: approval.startsAt, endedAt: shortWallEnd });
  const observed = { ...evidence, endedAt: shortWallEnd, sessions: [full(1), full(2)] };
  assert.equal(derive(observed).approval.sha256, approval.sha256);
  assert.throws(() => derive({ ...observed, sessions: [full(1), { ...full(2), endedAt: '2026-12-03T07:02:11.749Z' }] }));
  assert.throws(() => derive({ ...observed, sessions: [full(1), { ...full(2), playedRangesMs: [[0, 131_999]] }] }));
  assert.throws(() => derive({ ...observed, startedAt: '2026-12-03T06:59:59.999Z' }));
});

test('requires two separate signed-in viewers with real-time continuous full audio/video playback', () => {
  for (const other of [ { ...session(2), viewerRef: session(1).viewerRef }, session(1),
    { ...session(2), signedIn: false }, { ...session(2), audioConfirmed: false }, { ...session(2), endedConfirmed: false },
    { ...session(2), playedRangesMs: [[0, 30_000], [28_000, 132_000]] }, { ...session(2), playedRangesMs: [[0, 99_700]] },
    { ...session(2), endedAt: '2026-12-03T07:02:11.000Z' }, { ...session(2), observedAt: '2026-12-03T07:20:00.000Z' } ]) {
    assert.throws(() => derive({ ...evidence, sessions: [session(1), other] }));
  }
  assert.throws(() => derive({ ...evidence, sessions: [] }));
  assert.throws(() => derive({ ...evidence, sessions: [session(1), session(2), { ...session(1), outcome: 'failed' }] }));
});

test('rejects post-start lock and waits for authorized release time', () => {
  assert.throws(() => derive(evidence, { ...approval, approvedAt: '2026-12-03T07:00:00.001Z' }));
  assert.throws(() => derive(evidence, approval, Date.parse(approval.releaseAt) - 1));
});

test('validated source registers exact private object once and still requires a completed event', async () => {
  const derived = derive();
  let state = 'scheduled', row, writes = 0;
  const store = {
    readEvent: async () => ({ id: eventId, slug: approval.eventSlug, category: 'stage', status: state, starts_at: approval.startsAt, ends_at: approval.endsAt }),
    readReplay: async () => row ?? null,
    verify: async (asset) => assert.deepEqual(asset, stageReplayAsset(approval)),
    insertMissing: async (next) => { row = next; writes++; },
  };
  assert.equal(await publishStageReplay(derived.approval, now, store), 'event_held');
  state = 'completed';
  assert.equal(await publishStageReplay(derived.approval, now, store), 'registered');
  assert.equal(await publishStageReplay(derived.approval, now, store), 'already_registered');
  assert.equal(writes, 1);
});

test('private recorder saves completed evidence before a delayed release; the worker waits and never overwrites', async () => {
  const approvalPath = `locked-stage-approvals-v1/${eventId}.json`;
  const sourcePath = `production-playback-v1/${eventId}.json`;
  const outputPath = `as-aired-v1/${eventId}.json`;
  const rawEvidence = JSON.stringify(evidence);
  const delayedApproval = { ...approval, releaseAt: '2026-12-05T07:10:00.000Z' };
  const release = Date.parse(delayedApproval.releaseAt);
  const objects = new Map([[approvalPath, JSON.stringify(delayedApproval)]]);
  let status = 'scheduled', publicBucket = false, uploads = 0, lock = { ...originalLock };
  let slug = approval.eventSlug;
  let replaceWhileDownloading = false;
  const storage = {
    list: async (prefix, { search } = {}) => ({ data: [...objects.entries()].filter(([key]) => key.startsWith(`${prefix}/`) && (!search || key.endsWith(`/${search}`)))
      .map(([key, value]) => ({ name: key.split('/').at(-1), id: 'test-storage-id', ...(key === approvalPath ? lock : {}), metadata: { size: Buffer.byteLength(value) } })) }),
    download: async (key) => {
      if (key === approvalPath && replaceWhileDownloading) lock.updated_at = '2026-12-03T07:00:00.001Z';
      return { data: objects.has(key) ? new Blob([objects.get(key)]) : null };
    },
    upload: async (key, value, options) => {
      assert.ok([outputPath, sourcePath].includes(key));
      assert.equal(options.upsert, false);
      assert.equal(objects.has(key), false);
      uploads++;
      objects.set(key, value);
      return { data: { path: key } };
    },
  };
  const db = {
    storage: { getBucket: async () => ({ data: { public: publicBucket } }), from: () => storage },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: {
      id: eventId, slug, category: 'stage', status, starts_at: approval.startsAt, ends_at: approval.endsAt,
    } }) }) }) }),
  };
  const verify = async (asset) => { assert.deepEqual(asset, stageReplayAsset(approval)); return { length: 430_000 }; };
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, now, verify), /Stage event has not completed/);
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, now), { prepared: 0, held: 0, canceled: 0, capped: false });
  assert.equal(uploads, 0);
  status = 'completed';
  for (const timestamps of [
    { created_at: null },
    { updated_at: 'not-a-timestamp' },
    { created_at: '2026-12-03T07:00:00.000001Z', updated_at: '2026-12-03T07:00:00.000001Z' },
    { updated_at: '2026-12-03T08:00:00.000001+01:00' },
    { created_at: '2026-12-01T08:00:00.000Z' },
    { updated_at: '2026-12-02T08:00:00.000Z' },
  ]) {
    lock = { ...originalLock, ...timestamps };
    await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, now, verify), /not locked before showtime/);
  }
  lock = { ...originalLock };
  replaceWhileDownloading = true;
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, now, verify), /changed during read/);
  replaceWhileDownloading = false;
  lock = { ...originalLock };
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, now, async () => {
    lock.updated_at = '2026-12-03T07:15:00.000Z';
    return { length: 430_000 };
  }), /not locked before showtime/);
  assert.equal(uploads, 0);
  lock = { ...originalLock };
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, Date.parse(approval.endsAt) - 1, verify), /window has not ended/);
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence, now, async () => ({ length: 100 })), /size differs/);
  assert.equal(await storeStageRecorderReport(db, eventId, rawEvidence, now, verify), 'recorded');
  assert.equal(await storeStageRecorderReport(db, eventId, rawEvidence, now, verify), 'already_recorded');
  await assert.rejects(storeStageRecorderReport(db, eventId, rawEvidence + ' ', now, verify), /Conflicting Stage recorder report/);
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release - 1), { prepared: 0, held: 0, canceled: 0, capped: false });
  assert.equal(objects.has(outputPath), false);
  assert.equal(uploads, 1);
  assert.equal(await publishStageReplay(delayedApproval, release - 1, {}), 'not_due');
  status = 'canceled';
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release), { prepared: 0, held: 0, canceled: 1, capped: false });
  assert.equal(objects.has(outputPath), false);
  slug = 'drifted-stage';
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release), { prepared: 0, held: 1, canceled: 0, capped: false });
  status = 'completed';
  slug = approval.eventSlug;
  lock.updated_at = '2026-12-03T07:00:00.001Z';
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release), { prepared: 0, held: 1, canceled: 0, capped: false });
  lock = { ...originalLock };
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release), { prepared: 1, held: 0, canceled: 0, capped: false });
  assert.equal((await assertStageAsAiredSource(db, eventId, release)).mediaBytes, 430_000);
  await assert.rejects(assertStageAsAiredSource(db, eventId, release - 1), /release is not due/);
  assert.deepEqual(await prepareRecentStageAsAiredReceipt(db, release + 1), { prepared: 0, held: 0, canceled: 0, capped: false });
  assert.equal(uploads, 2);
  lock.updated_at = '2026-12-03T07:00:00.000001Z';
  await assert.rejects(assertStageAsAiredSource(db, eventId, release), /not locked before showtime/);
  lock = { ...originalLock };
  objects.delete(sourcePath);
  await assert.rejects(assertStageAsAiredSource(db, eventId, release), /Missing Stage playback source/);
  publicBucket = true;
  await assert.rejects(prepareRecentStageAsAiredReceipt(db, now), /Stage receipt storage unavailable/);
});
