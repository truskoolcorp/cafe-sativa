'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { assembleReport, assertRecorderPlanWitnesses, parsePlan, showWitnessAudioDialog } = require('../scripts/stage-production-recorder.cjs');
const { issueStageWitness, recorderConfiguration, stageRecorderPlanDigest, validateStageRecorderSubmission } = require('../lib/content/stage-recorder.ts');

const eventId = '1682b666-1c2a-4540-8d75-9b62540e2ab6';
const sha256 = 'a'.repeat(64), mediaBytes = 430_000, runtimeMs = 132_000;
const deploymentId = 'dpl_RecorderFixture', key = 'fixture-key-not-used-in-production-123';
const eventStart = Date.parse('2026-12-03T07:00:00.000Z'), releaseAt = '2026-12-03T07:10:00.000Z';
const now = Date.parse(releaseAt) + 60_000;
const timeline = [['intro', 0, 28_000], ['handoff', 28_000, 30_000], ['performance', 30_000, 129_700], ['closing', 129_700, runtimeMs]]
  .map(([kind, startMs, endMs]) => ({ kind, startMs, endMs, source: 'production_master' }));
const plan = parsePlan({ eventId, eventSlug: 'future-locked-stage-fixture', mediaPath: '/api/events/future-locked-stage-fixture/watch', sha256, mediaBytes, runtimeMs, releaseAt, rundownRef: 'run-card:01', timeline });
const lockedApproval = { eventId, eventSlug: plan.eventSlug, sha256, releaseAt,
  coverage: { introEndsMs: 28_000, performanceStartsMs: 30_000, performanceEndsMs: 129_700,
    runtimeMs, runOfShowRef: 'run-card:01' } };
const bound = uid => ({ eventId, deploymentId, mediaSha256: sha256, planDigest: stageRecorderPlanDigest(lockedApproval),
  witness: issueStageWitness(key, eventId, deploymentId, uid, eventStart - 1000) });
const witnesses = [bound('fixture-user-1'), bound('fixture-user-2')];
const plays = [0, 500].map(delta => ({ firstFrameAt: eventStart + delta, endedAt: eventStart + runtimeMs + delta,
  invalid: false, runtimeMs, audioConfirmed: true, audioConfirmedAt: eventStart + runtimeMs + delta + 50, playedRangesMs: [[0, runtimeMs]] }));
const origin = { observedAt: eventStart + 10, sha256, totalBytes: mediaBytes, status: 206, bytes: 200, contentRange: 'bytes 0-199/430000' };

test('only enables recorder for configured production deployment, with separate protected key', () => {
  const env = { VERCEL_ENV: 'production', VERCEL_DEPLOYMENT_ID: deploymentId, CS_STAGE_RECORDER_ENABLED: 'true', CS_STAGE_RECORDER_KEY: key };
  assert.deepEqual(recorderConfiguration(env), { deploymentId, key });
  for (const change of [{ VERCEL_ENV: 'preview' }, { VERCEL_DEPLOYMENT_ID: '' }, { CS_STAGE_RECORDER_ENABLED: 'false' }, { CS_STAGE_RECORDER_KEY: 'short' }]) {
    assert.equal(recorderConfiguration({ ...env, ...change }), null);
  }
});

test('capture output is bound to signed-in identities and strips proofs and unneeded data before storage', () => {
  const packet = assembleReport(plan, witnesses, plays, origin, now);
  packet.report.sessions[0].privateUrl = 'must-not-copy';
  packet.report.origin.testCookie = 'must-not-copy';
  const saved = validateStageRecorderSubmission(packet, key, deploymentId, now);
  assert.equal(saved.eventId, eventId);
  assert.deepEqual(JSON.parse(saved.evidence).sessions.map(x => x.viewerRef), witnesses.map(w => w.witness.viewerRef));
  assert.doesNotMatch(saved.evidence, /must-not-copy|fixture-user|issuedAt|"proof"|audioConfirmedAt/);
});

test('two sessions of the same account, wrong event/hash, bad capture and legacy playback are not evidence', () => {
  assert.throws(() => parsePlan({ ...plan, eventSlug: 'ahnika-already-gone' }));
  assert.throws(() => parsePlan({ ...plan, mediaPath: 'https://other.invalid/video.mp4' }));
  assert.throws(() => assembleReport(plan, [witnesses[0], witnesses[0]], plays, origin, now));
  assert.throws(() => assembleReport(plan, witnesses, plays, { ...origin, sha256: 'b'.repeat(64) }, now));
  assert.throws(() => assembleReport(plan, witnesses, plays, { ...origin, observedAt: eventStart - 1 }, now));
  for (const bad of [{ invalid: true }, { audioConfirmed: false }, { endedAt: eventStart + 900 }, { playedRangesMs: [[0, 129_000]] }]) {
    assert.throws(() => assembleReport(plan, witnesses, [{ ...plays[0], ...bad }, plays[1]], origin, now));
  }
  assert.notEqual(issueStageWitness(key, eventId, deploymentId, 'fixture-user-1', now).viewerRef,
    issueStageWitness(key, '11111111-2222-3333-4444-555555555555', deploymentId, 'fixture-user-1', now).viewerRef);
});

test('preflight checks both signed-in witnesses against the locked plan before recording', () => {
  assert.doesNotThrow(() => assertRecorderPlanWitnesses(plan, witnesses));
  for (const change of [
    { planDigest: undefined }, { planDigest: '0'.repeat(64) }, { deploymentId: 'dpl_DifferentReadyBuild' },
  ]) assert.throws(() => assertRecorderPlanWitnesses(plan, [witnesses[0], { ...witnesses[1], ...change }]));
  const changeHandoff = plan.timeline.map(segment => segment.kind === 'handoff' ? { ...segment, endMs: 31_000 } :
    segment.kind === 'performance' ? { ...segment, startMs: 31_000 } : segment);
  const changeEnd = plan.timeline.map(segment => segment.kind === 'closing' ? { ...segment, endMs: runtimeMs + 500 } : segment);
  for (const change of [{ releaseAt: '2026-12-03T07:11:00.000Z' }, { rundownRef: 'run-card:02' },
    { timeline: changeHandoff }, { timeline: changeEnd, runtimeMs: runtimeMs + 500 }]) {
    assert.throws(() => assertRecorderPlanWitnesses(parsePlan({ ...plan, ...change }), witnesses));
  }
});

test('rejects altered, expired or cross-release witness handles', () => {
  const packet = assembleReport(plan, witnesses, plays, origin, now);
  assert.throws(() => validateStageRecorderSubmission(packet, key, 'dpl_AnotherFixture', now));
  assert.throws(() => validateStageRecorderSubmission(packet, key, deploymentId, now + 24 * 60 * 60_000));
  assert.throws(() => validateStageRecorderSubmission({ ...packet, witnesses: [{ ...packet.witnesses[0], proof: '0'.repeat(64) }, packet.witnesses[1]] }, key, deploymentId, now));
  assert.throws(() => validateStageRecorderSubmission({ ...packet, report: { ...packet.report, eventId: '11111111-2222-3333-4444-555555555555' } }, key, deploymentId, now));
});

test('naturally ended, full-range playback tolerates at most 250 ms of observer dispatch lag', () => {
  const near = { ...plays[0], endedAt: plays[0].endedAt - 250 };
  assert.equal(assembleReport(plan, witnesses, [near, plays[1]], origin, now).report.sessions.length, 2);
  assert.throws(() => assembleReport(plan, witnesses, [{ ...near, endedAt: near.endedAt - 1 }, plays[1]], origin, now));
  assert.throws(() => assembleReport(plan, witnesses, [{ ...near, playedRangesMs: [[0, runtimeMs - 1]] }, plays[1]], origin, now));
});

test('one viewer response cannot stand in for an absent, unconfirmed, early or late second response', () => {
  for (const patch of [
    { audioConfirmedAt: undefined }, { audioConfirmedAt: plays[1].endedAt - 1 },
    { audioConfirmedAt: plays[1].endedAt + 600001 }, { audioConfirmedAt: now + 1 },
    { audioConfirmed: 'yes' },
  ]) assert.throws(() => assembleReport(plan, witnesses, [plays[0], { ...plays[1], ...patch }], origin, now));
});

function audioPage({ pathname = '/events/approved-show', finished = { invalid: false } } = {}) {
  const makeElement = () => ({
    children: [], handlers: {}, append(e) { this.children.push(e); },
    addEventListener(kind, fn) { this.handlers[kind] = fn; },
    setAttribute() {}, showModal() {}, close() {}, remove() {},
  });
  const body = makeElement();
  const window = { __stageRecorderReading: { finished } };
  const origin = 'https://www.cafe-sativa.com';
  const run = () => vm.runInNewContext(`(${showWitnessAudioDialog.toString()})({origin, path:'/events/approved-show'})`,
    { window, origin, location: { origin, pathname }, document: { createElement: makeElement, body }, Date });
  return { body, reading: window.__stageRecorderReading, run };
}

test('each window requires its own trusted choice after playback; no or cancel never confirms', () => {
  const first = audioPage(), second = audioPage(), canceled = audioPage();
  first.run(); second.run(); canceled.run();
  const [one, two, three] = [first, second, canceled].map(page => page.body.children[0]);
  one.children[1].handlers.click({ isTrusted: false });
  assert.equal(first.reading.audioDecision, undefined);
  one.children[1].handlers.click({ isTrusted: true });
  assert.equal(first.reading.audioDecision.audible, true);
  assert.equal(second.reading.audioDecision, undefined);
  two.children[2].handlers.click({ isTrusted: true });
  assert.equal(second.reading.audioDecision.audible, false);
  three.handlers.cancel({ isTrusted: true, preventDefault() {} });
  assert.equal(canceled.reading.audioDecision.audible, false);
  assert.throws(first.run);
  assert.throws(audioPage({ pathname: '/account' }).run);
  assert.throws(audioPage({ finished: { invalid: true } }).run);
});
