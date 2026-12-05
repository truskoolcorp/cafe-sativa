'use strict';

const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { setTimeout: pause } = require('node:timers/promises');
const { stageRecorderPlanDigest } = require('../lib/content/stage-recorder.ts');

const ORIGIN = 'https://www.cafe-sativa.com';
const INGRESS = '/api/content/stage-recorder';
const MAX_BYTES = 50 * 1024 * 1024;
const AUDIO_CONFIRMATION_MS = 10 * 60_000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MEDIA_PATH = /^\/api\/events\/(?:[a-z0-9-]+\/)*[a-z0-9-]+$/;
const RUNDOWN_REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,159}$/;
const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function canonicalInstant(value) {
  if (typeof value !== 'string' || !UTC_INSTANT.test(value)) return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function completeTimeline(timeline, runtimeMs) {
  if (!Array.isArray(timeline) || ![3, 4].includes(timeline.length)) return false;
  let cursor = 0;
  const order = ['intro', 'handoff', 'performance', 'closing'];
  for (const [i, segment] of timeline.entries()) {
    if (!segment || segment.kind !== order[i] || segment.source !== 'production_master' ||
        segment.startMs !== cursor || !Number.isSafeInteger(segment.endMs) || segment.endMs <= cursor) return false;
    cursor = segment.endMs;
  }
  return cursor === runtimeMs;
}

function parsePlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) ||
      !Object.entries({ eventId: UUID, eventSlug: SLUG, mediaPath: MEDIA_PATH, sha256: DIGEST, rundownRef: RUNDOWN_REF })
        .every(([key, pattern]) => typeof plan[key] === 'string' && pattern.exec(plan[key])?.[0] === plan[key]) ||
      plan.eventId === '5a840b1f-3f80-45c5-a701-815827feb73b' || plan.eventSlug === 'ahnika-already-gone' ||
      !Number.isSafeInteger(plan.mediaBytes) || plan.mediaBytes < 1 || plan.mediaBytes > MAX_BYTES ||
      !Number.isSafeInteger(plan.runtimeMs) || plan.runtimeMs < 1 || plan.runtimeMs > 120 * 60_000 ||
      !canonicalInstant(plan.releaseAt) || !completeTimeline(plan.timeline, plan.runtimeMs)) throw Error('Invalid production recorder plan');
  return plan;
}

function assertRecorderPlanWitnesses(plan, witnesses) {
  const [intro, handoff, performance] = plan.timeline;
  const planDigest = stageRecorderPlanDigest({ ...plan, coverage: {
    introEndsMs: intro.endMs, performanceStartsMs: handoff.endMs, performanceEndsMs: performance.endMs,
    runtimeMs: plan.runtimeMs, runOfShowRef: plan.rundownRef,
  } });
  if (witnesses.length !== 2 || witnesses.some(x => !x || !/^dpl_[A-Za-z0-9]+$/.test(x.deploymentId) ||
      !DIGEST.test(x.witness?.viewerRef) || x.mediaSha256 !== plan.sha256 || x.eventId !== plan.eventId || x.planDigest !== planDigest) ||
      witnesses[0].deploymentId !== witnesses[1].deploymentId ||
      witnesses[0].witness.viewerRef === witnesses[1].witness.viewerRef) throw Error('Witness accounts or locked Stage plan did not match');
}

function assembleReport(plan, witnesses, plays, origin, observedAt) {
  assertRecorderPlanWitnesses(plan, witnesses);
  if (plays.length !== 2 || !origin || origin.sha256 !== plan.sha256 || origin.totalBytes !== plan.mediaBytes) throw Error('Production identity or served master did not match');
  const iso = ms => new Date(ms).toISOString();
  const deploymentId = witnesses[0].deploymentId;
  // Mirrors stageReplayWallClockNearRuntime; the native played range below
  // must still cover the exact full master and the video must end naturally.
  const minWallMs = plan.runtimeMs - Math.min(250, Math.floor(plan.runtimeMs / 20));
  const sessions = plays.map((p, i) => {
    if (!p || p.invalid || p.runtimeMs !== plan.runtimeMs || p.audioConfirmed !== true ||
        !Number.isSafeInteger(p.audioConfirmedAt) || p.audioConfirmedAt < p.endedAt ||
        p.audioConfirmedAt > Math.min(observedAt, p.endedAt + AUDIO_CONFIRMATION_MS) ||
        !(p.endedAt - p.firstFrameAt >= minWallMs) ||
        !Array.isArray(p.playedRangesMs) || p.playedRangesMs.length !== 1 || p.playedRangesMs[0][0] !== 0 || p.playedRangesMs[0][1] !== plan.runtimeMs) throw Error('One or more witnesses missed part of the show');
    return { sessionRef: randomUUID(), viewerRef: witnesses[i].witness.viewerRef, signedIn: true, outcome: 'completed', deploymentId, mediaSha256: plan.sha256,
      firstFrameAt: iso(p.firstFrameAt), endedAt: iso(p.endedAt), observedAt: iso(observedAt), audioConfirmed: true, endedConfirmed: true, playedRangesMs: p.playedRangesMs };
  });
  const startedAt = Math.min(...plays.map(p => p.firstFrameAt)), endedAt = Math.max(...plays.map(p => p.endedAt));
  if (!(startedAt <= origin.observedAt && origin.observedAt < endedAt && endedAt <= observedAt)) throw Error('Origin check was outside observed playback');
  return { witnesses: witnesses.map(x => x.witness), report: { version: 1, environment: 'production', state: 'completed', mode: 'locked_premiere_master',
    eventId: plan.eventId, eventSlug: plan.eventSlug, deploymentId, servedMasterSha256: plan.sha256, mediaBytes: plan.mediaBytes,
    startedAt: iso(startedAt), endedAt: iso(endedAt), rundownRef: plan.rundownRef, timeline: plan.timeline, sessions,
    origin: { observedAt: iso(origin.observedAt), contentType: 'video/mp4', status: origin.status, bytes: origin.bytes, contentRange: origin.contentRange } } };
}

async function observePlayback(page, mediaPath) {
  await page.evaluate(({ mediaPath }) => {
    let active;
    const reading = { firstFrameAt: null, finished: null, invalid: false };
    window.__stageRecorderReading = reading;
    const matches = media => media instanceof HTMLVideoElement && media.currentSrc === `${location.origin}${mediaPath}`;
    document.addEventListener('playing', event => {
      const video = event.target;
      if (!event.isTrusted || !matches(video) || active) return;
      active = video;
      reading.firstFrameAt = Date.now();
      reading.invalid = video.currentTime > 0.1 || video.playbackRate !== 1 || video.muted || video.volume <= 0;
    }, true);
    for (const kind of ['seeking', 'ratechange', 'error', 'emptied', 'volumechange']) document.addEventListener(kind, event => {
      if (event.isTrusted && event.target === active && !reading.finished && (kind !== 'volumechange' || active.muted || active.volume <= 0)) reading.invalid = true;
    }, true);
    document.addEventListener('ended', event => {
      if (!event.isTrusted || event.target !== active || !matches(active) || !active.ended || reading.finished) return;
      reading.finished = { firstFrameAt: reading.firstFrameAt, endedAt: Date.now(), invalid: reading.invalid,
        runtimeMs: Math.round(active.duration * 1000), playedRangesMs: Array.from({ length: active.played.length }, (_, i) => [Math.round(active.played.start(i) * 1000), Math.round(active.played.end(i) * 1000)]) };
    }, true);
  }, { mediaPath });
}

// This dialog belongs to one signed-in browser context. A trusted click is
// an operator attestation, not proof of the audio signal or the human's identity.
function showWitnessAudioDialog({ origin, path }) {
  const reading = window.__stageRecorderReading;
  if (location.origin !== origin || location.pathname !== path || !reading?.finished ||
      reading.finished.invalid || reading.audioPrompted) throw Error('Viewer audio confirmation unavailable');
  reading.audioPrompted = true;
  const dialog = document.createElement('dialog');
  const prompt = document.createElement('p');
  prompt.id = 'stage-recorder-audio-prompt';
  prompt.textContent = 'Stage recorder: did you hear the actual show audio throughout the full cut in this window?';
  dialog.setAttribute('aria-labelledby', prompt.id);
  dialog.append(prompt);
  function finish(event, audible) {
    if (!event.isTrusted || reading.audioDecision) return;
    reading.audioDecision = { audible, at: Date.now() };
    dialog.close();
    dialog.remove();
  }
  for (const [label, audible] of [['Yes, I heard the full cut', true], ['No or uncertain', false]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (!audible) button.autofocus = true;
    button.addEventListener('click', event => finish(event, audible));
    dialog.append(button);
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); finish(event, false); });
  document.body.append(dialog);
  dialog.showModal();
}

async function collectWitnessAudio(page, eventSlug) {
  await page.evaluate(showWitnessAudioDialog, { origin: ORIGIN, path: `/events/${eventSlug}` });
  await page.waitForFunction(() => window.__stageRecorderReading?.audioDecision, undefined, { timeout: AUDIO_CONFIRMATION_MS });
  return page.evaluate(() => {
    const { finished, audioDecision } = window.__stageRecorderReading;
    if (audioDecision?.audible !== true) throw Error('Viewer audio was not confirmed');
    return { ...finished, audioConfirmed: true, audioConfirmedAt: audioDecision.at };
  });
}

async function measureServedMedia(page, plan) {
  return page.evaluate(async ({ path, totalBytes }) => {
    const assembled = new Uint8Array(totalBytes);
    let cursor = 0, first;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120_000);
    try {
      while (cursor < totalBytes) {
        const last = Math.min(cursor + 2 * 1024 * 1024 - 1, totalBytes - 1);
        const response = await fetch(path, { headers: { Range: `bytes=${cursor}-${last}` }, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal });
        const range = response.headers.get('content-range');
        const parsed = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range ?? '');
        const n = response.status === 200 && !cursor && !range ? totalBytes :
          response.status === 206 && parsed && Number(parsed[1]) === cursor && Number(parsed[2]) <= last && Number(parsed[2]) >= cursor && Number(parsed[3]) === totalBytes ? Number(parsed[2]) - cursor + 1 : 0;
        if (!n || response.headers.get('content-type')?.split(';')[0] !== 'video/mp4' || !response.body) throw Error('Production media did not return the locked MP4');
        const at = Date.now(), reader = response.body.getReader();
        let received = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (received + value.byteLength > n) { await reader.cancel(); throw Error('MP4 response exceeded its bound'); }
            assembled.set(value, cursor + received);
            received += value.byteLength;
          }
        } finally { reader.releaseLock(); }
        if (received !== n) throw Error('Incomplete production media bytes');
        first ??= { observedAt: at, status: response.status, bytes: n, contentRange: range ?? undefined };
        cursor += n;
      }
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', assembled));
      return { ...first, totalBytes, sha256: Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') };
    } finally { clearTimeout(timer); }
  }, { path: plan.mediaPath, totalBytes: plan.mediaBytes });
}

async function submitRecorderPacket(packet, send, beforeRetry) {
  // Reuse the exact signed witnesses, session IDs and observed timestamps.
  // The server accepts an identical stored source but never overwrites it.
  const body = JSON.stringify(packet);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await send(body);
    if ((result.status === 201 && result.state === 'recorded') ||
        (result.status === 200 && result.state === 'already_recorded')) return result.state;
    if (attempt === 0 && [0, 502, 503, 504].includes(result.status)) {
      await beforeRetry();
      continue;
    }
    throw Error(result.status === 409 ? 'Production held the playback evidence for review; it was not resubmitted' :
      'Production did not confirm the playback evidence');
  }
}

function sendRecorderPacket(page, body) {
  return page.evaluate(async ({ origin, path, body }) => {
    if (location.origin !== origin) return { status: 403 };
    let response;
    try {
      response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        redirect: 'manual', signal: AbortSignal.timeout(65_000) });
    } catch { return { status: 0 }; }
    if (response.type === 'opaqueredirect') return { status: 403 };
    if (response.status !== 200 && response.status !== 201) return { status: response.status };
    try { return { status: response.status, state: (await response.json())?.state }; }
    catch (error) { return { status: error instanceof SyntaxError ? response.status : 0 }; }
  }, { origin: ORIGIN, path: INGRESS, body });
}

async function run(plan) {
  const { chromium } = require('playwright');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const browser = await chromium.launch({ headless: false });
  try {
    const pages = await Promise.all([0, 1, 2].map(async () => (await browser.newContext()).newPage()));
    const [one, two, admin] = pages;
    await Promise.all([one.goto(`${ORIGIN}/account`), two.goto(`${ORIGIN}/account`), admin.goto(`${ORIGIN}/account`)]);
    if ((await terminal.question('Sign in manually to two authorized attendee accounts and one content-admin account in the opened contexts. Type READY when signed in: ')).trim() !== 'READY') return;
    const observers = [one, two];
    await Promise.all(observers.map(page => page.goto(`${ORIGIN}/events/${plan.eventSlug}`, { waitUntil: 'domcontentloaded' })));
    if ((await terminal.question('Wait for the intended production player and witness window. Do not start playback yet. Type ARM when ready: ')).trim() !== 'ARM') return;
    const witnesses = await Promise.all(observers.map(async page => page.evaluate(async ({ path, eventId }) => {
      const response = await fetch(`${path}?eventId=${eventId}`, { cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw Error('Production witness not authorized');
      return response.json();
    }, { path: INGRESS, eventId: plan.eventId })));
    assertRecorderPlanWitnesses(plan, witnesses);
    await Promise.all(observers.map(page => observePlayback(page, plan.mediaPath)));
    process.stdout.write('Start the approved video from zero in both viewer windows. Do not seek or change playback speed. Each viewer must answer the audio prompt in their own window when the video ends.\n');
    const capture = Promise.all(observers.map(async page => {
      await page.waitForFunction(() => window.__stageRecorderReading?.finished, undefined, { timeout: plan.runtimeMs + 5 * 60_000 });
      return collectWitnessAudio(page, plan.eventSlug);
    }));
    const measure = one.waitForFunction(() => window.__stageRecorderReading?.firstFrameAt, undefined, { timeout: 5 * 60_000 }).then(() => measureServedMedia(one, plan));
    const [plays, origin] = await Promise.all([capture, measure]);
    if ((await terminal.question('After the canonical event is marked complete, type COMPLETE to save the private playback evidence: ')).trim() !== 'COMPLETE') return;
    const packet = assembleReport(plan, witnesses, plays, origin, Date.now());
    const state = await submitRecorderPacket(packet, body => sendRecorderPacket(admin, body), async () => {
      process.stdout.write('No save confirmation from production. Checking once with the identical evidence; no new capture will be created.\n');
      await pause(1000);
    });
    process.stdout.write(`Production source: ${state}. Archive publication is a separate worker check.\n`);
  } finally { terminal.close(); await browser.close(); }
}

if (require.main === module) {
  Promise.resolve().then(() => {
    const args = process.argv.slice(2);
    const checkOnly = args[0] === '--check-plan';
    if (checkOnly) args.shift();
    if (args.length !== 1) {
      console.error('Usage: node scripts/stage-production-recorder.cjs [--check-plan] <approved-plan.json>');
      process.exitCode = 1;
      return;
    }
    let plan;
    try {
      const source = readFileSync(args[0], 'utf8');
      if (Buffer.byteLength(source) > 16_384) throw Error('Recorder plan too large');
      plan = parsePlan(JSON.parse(source));
    } catch {
      console.error('Recorder plan failed preflight. Check the event ID, same-origin media path, UTC release time and contiguous full-show rundown.');
      process.exitCode = 1;
      return;
    }
    if (checkOnly) {
      console.log('Recorder plan preflight passed locally. Production approval, playback and archive are not verified.');
      return;
    }
    return run(plan);
  }).catch(() => { console.error('Recorder did not confirm a complete production source. Review account, window, duration and exact master bindings.'); process.exitCode = 1; });
}

module.exports = { parsePlan, assertRecorderPlanWitnesses, assembleReport, showWitnessAudioDialog, submitRecorderPacket };
