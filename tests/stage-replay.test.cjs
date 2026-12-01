'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readStageReplayApprovals, publishStageReplay, stageReplayAsset, stageReplayRow, stageReplayMatches } = require('../lib/content/stage-replay.ts');

const approval = {
  eventId: '4a3eea09-16ac-478b-8519-f72aa137c316', eventSlug: 'fixture-show', title: 'Fixture show replay', description: 'Test only',
  startsAt: '2026-12-01T06:00:00.000Z', endsAt: '2026-12-01T06:16:39.700Z', releaseAt: '2026-12-01T06:17:00.000Z',
  approvedAt: '2026-11-30T06:00:00.000Z', approvalRef: 'review:01', rightsRef: 'rights:01', qaRef: 'qa:01', sha256: 'a'.repeat(64),
};
const now = Date.parse(approval.releaseAt);
const event = { id: approval.eventId, slug: approval.eventSlug, category: 'stage', status: 'scheduled', starts_at: approval.startsAt, ends_at: approval.endsAt };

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

test('holds before release, on event mismatch or when event changes during verification', async () => {
  const early = fixture();
  assert.equal(await publishStageReplay(approval, now - 1, early.store), 'not_due');
  assert.deepEqual(early.counts, { verify: 0, insert: 0, saved: 0 });
  for (const incorrect of [null, { ...event, status: 'cancelled' }, { ...event, status: 'live' }, { ...event, ends_at: null }, { ...event, category: 'gallery' }, { ...event, slug: 'other-show' }]) {
    const target = fixture(null, [incorrect]);
    assert.equal(await publishStageReplay(approval, now, target.store), 'event_held');
    assert.equal(target.counts.insert, 0);
  }
  const changed = fixture(null, [event, { ...event, status: 'cancelled' }]);
  assert.equal(await publishStageReplay(approval, now, changed.store), 'event_held');
  assert.equal(changed.counts.insert, 0);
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
