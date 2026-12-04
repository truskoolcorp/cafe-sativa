'use strict';

const { readFileSync } = require('node:fs');

function timestamp(value) {
  if (typeof value !== 'string') return NaN;
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,3}))?Z$/.exec(value);
  if (!match || match[0] !== value) return NaN;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return NaN;
  const canonical = `${match[1]}.${(match[2] ?? '').padEnd(3, '0')}Z`;
  return new Date(time).toISOString() === canonical ? time : NaN;
}
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const digest = /^[a-f0-9]{64}$/;
const opaque = /^[a-zA-Z0-9_-]{8,128}$/;

function reconcileStagePlayback(manifest, receipts, asOf) {
  const start = timestamp(manifest?.startsAt);
  const end = timestamp(manifest?.performanceEndsAt);
  const now = timestamp(asOf);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) ||
      typeof manifest.programSlug !== 'string' || !slug.test(manifest.programSlug) ||
      typeof manifest.deploymentId !== 'string' || !/^dpl_[A-Za-z0-9]+$/.test(manifest.deploymentId) ||
      typeof manifest.mediaSha256 !== 'string' || !digest.test(manifest.mediaSha256) ||
      !Number.isSafeInteger(manifest.mediaBytes) || manifest.mediaBytes <= 0 ||
      !Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(now) || start >= end ||
      !Array.isArray(receipts)) throw new Error('Invalid Stage manifest, receipt list, or as-of time');

  function bound(receipt) {
    return receipt?.programSlug === manifest.programSlug && receipt.deploymentId === manifest.deploymentId &&
      receipt.mediaSha256 === manifest.mediaSha256;
  }
  let transport = 'unverified';
  const sessions = new Map();
  const signedInSessions = new Set();
  const conflicting = new Set();
  let ignored = 0;
  for (const receipt of receipts) {
    const at = timestamp(receipt?.observedAt);
    if (!bound(receipt) || !Number.isFinite(at) || at < start || at > now) { ignored++; continue; }

    if (receipt.kind === 'production-origin-get' && at < end && receipt.contentType === 'video/mp4') {
      if (receipt.status === 200 && receipt.bytes === manifest.mediaBytes && receipt.contentRange === undefined) {
        transport = 'full-payload-observed';
        continue;
      }
      const match = typeof receipt.contentRange === 'string' && /^bytes (\d+)-(\d+)\/(\d+)$/.exec(receipt.contentRange);
      if (receipt.status === 206 && match) {
        const [first, last, total] = match.slice(1).map(Number);
        if ([first, last, total].every(Number.isSafeInteger) && first <= last && last < total &&
            total === manifest.mediaBytes && receipt.bytes === last - first + 1) {
          if (transport === 'unverified') transport = 'range-observed';
          continue;
        }
      }
    }

    if (receipt.kind === 'hosted-viewer' && typeof receipt.sessionRef === 'string' && opaque.test(receipt.sessionRef) &&
        typeof receipt.signedIn === 'boolean' && ['completed', 'failed', 'partial'].includes(receipt.outcome)) {
      const key = receipt.sessionRef;
      const viewerRef = receipt.signedIn && typeof receipt.viewerRef === 'string' && opaque.test(receipt.viewerRef) ? receipt.viewerRef : null;
      if (viewerRef) signedInSessions.add(key);
      const firstFrame = timestamp(receipt.firstFrameAt);
      const completed = viewerRef !== null && receipt.outcome === 'completed' && Number.isFinite(firstFrame) &&
        firstFrame >= start && firstFrame < end && receipt.audioConfirmed === true && receipt.endedConfirmed === true &&
        Number.isSafeInteger(receipt.playedMs) && receipt.playedMs >= end - start &&
        firstFrame + receipt.playedMs <= end && firstFrame + receipt.playedMs <= at;
      const previous = sessions.get(key);
      if (previous && (previous.completed !== completed || previous.viewerRef !== viewerRef)) conflicting.add(key);
      sessions.set(key, { completed, viewerRef });
      continue;
    }

    ignored++;
  }
  const completedViewers = new Set();
  for (const [session, result] of sessions) {
    if (result.completed && !conflicting.has(session)) completedViewers.add(result.viewerRef);
  }
  return {
    programSlug: manifest.programSlug,
    performanceWindow: now < start ? 'upcoming' : now < end ? 'open' : 'elapsed',
    originTransport: transport,
    distinctCompletedViewers: completedViewers.size,
    signedInSessionReceipts: signedInSessions.size,
    conflictingSessionReceipts: conflicting.size,
    ignoredReceipts: ignored,
  };
}

if (require.main === module) {
  try {
    const [manifestPath, receiptsPath, asOf, ...extra] = process.argv.slice(2);
    if (!manifestPath || !receiptsPath || !asOf || extra.length) throw new Error('Usage: node scripts/stage-playback-receipt.cjs <approved-manifest.json> <receipts.json> <as-of-UTC>');
    const load = (path) => JSON.parse(readFileSync(path, 'utf8'));
    console.log(JSON.stringify(reconcileStagePlayback(load(manifestPath), load(receiptsPath), asOf), null, 2));
  } catch {
    console.error('Stage receipt check failed: expected a valid JSON manifest, JSON receipt array, and as-of UTC timestamp.');
    process.exitCode = 1;
  }
}

module.exports = { reconcileStagePlayback };
