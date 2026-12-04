'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePlan, submitRecorderPacket } = require('../scripts/stage-production-recorder.cjs');

const packet = { witnesses: [{ proof: 'fixture-only' }], report: { sessions: [{ sessionRef: 'original' }] } };
const timeline = [['intro',0,25_000], ['handoff',25_000,30_000], ['performance',30_000,150_000], ['closing',150_000,155_000]]
  .map(([kind,startMs,endMs]) => ({kind,startMs,endMs,source:'production_master'}));
const plan = {
  eventId:'1682b666-1c2a-4540-8d75-9b62540e2ab6', eventSlug:'stage-test', mediaPath:'/api/events/stage-test/performance',
  sha256:'a'.repeat(64), mediaBytes:50_000, runtimeMs:155_000, rundownRef:'run-card:01', releaseAt:'2026-12-06T07:15:00.000Z',timeline
};

test('recorder plan preflight requires continuous intro, handoff and performance through the exact runtime', () => {
  assert.equal(parsePlan(plan), plan);
  const withoutClosing = { ...plan, timeline:timeline.slice(0,3), runtimeMs:150_000 };
  assert.equal(parsePlan(withoutClosing), withoutClosing);
  for (const bad of [
    [], timeline.toReversed(), [timeline[0], ...timeline.slice(2)], timeline.slice(0,3),
    [{...timeline[0], startMs:1}, ...timeline.slice(1)],
    [timeline[0], {...timeline[1], startMs:25_001}, ...timeline.slice(2)],
    [timeline[0], {...timeline[1], startMs:24_999}, ...timeline.slice(2)],
    [timeline[0], {...timeline[1], endMs:25_000}, ...timeline.slice(2)],
    [...timeline.slice(0,3), {...timeline[3], endMs:155_001}],
    [...timeline.slice(0,3), {...timeline[3], source:'preview'}],
  ]) assert.throws(() => parsePlan({ ...plan, timeline:bad }), /Invalid production recorder plan/);
});

test('recorder plan rejects malformed identifiers, media paths, dates, and legacy archive reuse', () => {
  for (const change of [
    {eventId:[plan.eventId]}, {eventSlug:'ahnika-already-gone'}, {eventId:'5a840b1f-3f80-45c5-a701-815827feb73b'},
    {mediaPath:plan.mediaPath+'\n'}, {mediaPath:'/api/events/stage-test//performance'}, {mediaPath:'/api/events/stage-test/performance?key=fixture'},
    {mediaPath:'/api/events/stage-test/../performance'}, {rundownRef:' '}, {releaseAt:'2026-02-30T07:15:00.000Z'},
    {releaseAt:'2026-12-06T07:15:00Z'}, {releaseAt:'2026-12-06T08:15:00.000+01:00'},
  ]) assert.throws(() => parsePlan({ ...plan, ...change }), /Invalid production recorder plan/);
});

test('confirms a lost response by resending identical evidence just once', async () => {
  for (const dropped of [0, 502, 503, 504]) {
    const sent = [];
    let notices = 0;
    const state = await submitRecorderPacket(packet, async body => {
      sent.push(body);
      return sent.length === 1 ? { status: dropped } : { status: 200, state: 'already_recorded' };
    }, async () => { notices++; });
    assert.equal(state, 'already_recorded');
    assert.equal(notices, 1);
    assert.deepEqual(sent, [JSON.stringify(packet), JSON.stringify(packet)]);
  }
});

test('accepts an exact success receipt without retrying', async () => {
  const send = async () => ({ status: 201, state: 'recorded' });
  assert.equal(await submitRecorderPacket(packet, send, assert.fail), 'recorded');
});

test('does not resubmit held, unauthorized, missing, or malformed confirmations', async () => {
  for (const result of [{ status: 409 }, { status: 401 }, { status: 403 }, { status: 404 }, { status: 429 },
    { status: 201 }, { status: 200, state: 'recorded' }]) {
    let attempts = 0;
    await assert.rejects(submitRecorderPacket(packet, async () => { attempts++; return result; }, assert.fail),
      /did not confirm|held the playback evidence/);
    assert.equal(attempts, 1);
  }
});

test('stops and leaves evidence unconfirmed after two dropped responses', async () => {
  let attempts = 0, notices = 0;
  await assert.rejects(submitRecorderPacket(packet, async () => { attempts++; return { status: 0 }; },
    async () => { notices++; }), /did not confirm/);
  assert.equal(attempts, 2);
  assert.equal(notices, 1);
});
