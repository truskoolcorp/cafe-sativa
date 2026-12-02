'use strict';

const { readFileSync } = require('node:fs');
const { randomUUID } = require('node:crypto');
const { createInterface } = require('node:readline/promises');

const ORIGIN = 'https://www.cafe-sativa.com';
const INGRESS = '/api/content/stage-recorder';
const MAX_BYTES = 50 * 1024 * 1024;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;

function parsePlan(plan) {
  if (!plan || !UUID.test(plan.eventId) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(plan.eventSlug) ||
      !/^\/api\/events\/[a-z0-9/-]+$/.test(plan.mediaPath) || plan.mediaPath.includes('//') ||
      plan.eventSlug === 'ahnika-already-gone' || !DIGEST.test(plan.sha256) ||
      !Number.isSafeInteger(plan.mediaBytes) || plan.mediaBytes < 1 || plan.mediaBytes > MAX_BYTES ||
      !Number.isSafeInteger(plan.runtimeMs) || plan.runtimeMs < 1 || plan.runtimeMs > 120 * 60_000 ||
      !Number.isFinite(Date.parse(plan.releaseAt)) || typeof plan.rundownRef !== 'string' || !Array.isArray(plan.timeline)) throw Error('Invalid production recorder plan');
  return plan;
}

function assembleReport(plan, witnesses, plays, origin, observedAt) {
  if (witnesses.length !== 2 || plays.length !== 2 || witnesses[0].deploymentId !== witnesses[1].deploymentId ||
      witnesses[0].witness.viewerRef === witnesses[1].witness.viewerRef || witnesses.some(x => x.mediaSha256 !== plan.sha256 || x.eventId !== plan.eventId) ||
      !origin || origin.sha256 !== plan.sha256 || origin.totalBytes !== plan.mediaBytes) throw Error('Production identity or served master did not match');
  const iso = ms => new Date(ms).toISOString();
  const deploymentId = witnesses[0].deploymentId;
  // Mirrors stageReplayWallClockNearRuntime; the native played range below
  // must still cover the exact full master and the video must end naturally.
  const minWallMs = plan.runtimeMs - Math.min(250, Math.floor(plan.runtimeMs / 20));
  const sessions = plays.map((p, i) => {
    if (!p || p.invalid || p.runtimeMs !== plan.runtimeMs || !p.audioConfirmed || !(p.endedAt - p.firstFrameAt >= minWallMs) ||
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
    if (witnesses[0].witness.viewerRef === witnesses[1].witness.viewerRef || witnesses.some(w => w.mediaSha256 !== plan.sha256)) throw Error('Witness accounts or locked master did not match');
    await Promise.all(observers.map(page => observePlayback(page, plan.mediaPath)));
    process.stdout.write('Start the approved video from zero in both viewer windows and independently confirm audible sound. Do not seek or change playback speed.\n');
    const capture = Promise.all(observers.map(async page => {
      await page.waitForFunction(() => window.__stageRecorderReading?.finished, undefined, { timeout: plan.runtimeMs + 5 * 60_000 });
      return page.evaluate(() => window.__stageRecorderReading.finished);
    }));
    const measure = one.waitForFunction(() => window.__stageRecorderReading?.firstFrameAt, undefined, { timeout: 5 * 60_000 }).then(() => measureServedMedia(one, plan));
    const [plays, origin] = await Promise.all([capture, measure]);
    if ((await terminal.question('Did both witnesses hear the actual show audio through the full cut? After the canonical event is marked complete and release time has passed, type HEARD AND COMPLETE to submit: ')).trim() !== 'HEARD AND COMPLETE') return;
    if (Date.now() < Date.parse(plan.releaseAt)) throw Error('Release time has not passed');
    const packet = assembleReport(plan, witnesses, plays.map(p => ({ ...p, audioConfirmed: true })), origin, Date.now());
    const result = await admin.evaluate(async ({ path, packet }) => {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(packet), redirect: 'error' });
      const data = await response.json();
      return { status: response.status, state: data.state };
    }, { path: INGRESS, packet });
    if (![200, 201].includes(result.status)) throw Error(`Recorder held by production (${result.status}); no archive was published by the recorder`);
    process.stdout.write(`Production source: ${result.state}. Archive publication is a separate worker check.\n`);
  } finally { terminal.close(); await browser.close(); }
}

if (require.main === module) {
  Promise.resolve().then(() => {
    if (process.argv.length !== 3) throw Error('Usage: node scripts/stage-production-recorder.cjs <approved-plan.json>');
    const source = readFileSync(process.argv[2], 'utf8');
    if (Buffer.byteLength(source) > 16_384) throw Error('Recorder plan too large');
    return run(parsePlan(JSON.parse(source)));
  }).catch(() => { console.error('Recorder did not confirm a complete production source. Review account, window, duration and exact master bindings.'); process.exitCode = 1; });
}

module.exports = { parsePlan, assembleReport };
