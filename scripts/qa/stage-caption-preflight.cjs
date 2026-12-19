// Private technical caption evidence only; no release or transcript approval.
const { createHash } = require('node:crypto');
const { verifyStagePlaybackReceipt } = require('./stage-audio-preflight.cjs');

const DIGEST = /^[a-f0-9]{64}$/;
const MAX_BYTES = 256 * 1024;
const MAX_CUES = 2000;
const MAX_SECONDS = 1800;

function timestampMs(s) {
  const m = /^(?:(\d{2}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(s);
  if (!m) throw Error('Invalid caption timestamp');
  const value = ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + Number(m[4]);
  if (value > MAX_SECONDS * 1000) throw Error('Caption timestamp exceeds supported playback window');
  return value;
}

// Deliberately narrow profile for generated/reviewed single-track plain UTF-8
// captions. Unsupported WebVTT features hold instead of being silently stripped.
function parseStageCaptions(bytes, expectedDurationSeconds) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_BYTES ||
      !Number.isFinite(expectedDurationSeconds) || expectedDurationSeconds <= 0 || expectedDurationSeconds > MAX_SECONDS) throw Error('Invalid caption input');
  const vtt = new TextDecoder('utf-8', { fatal:true }).decode(bytes).replace(/\r\n/g,'\n');
  // No control characters, style/region markup, markup injection or bidi controls.
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(vtt)) throw Error('Unsupported caption characters');
  const lines = vtt.split('\n');
  if (lines.shift() !== 'WEBVTT' || lines.shift() !== '') throw Error('Expected plain WebVTT header');
  const body = lines.join('\n').replace(/\n+$/,'');
  if (!body) throw Error('Missing caption cues');
  const blocks = body.split(/\n{2,}/);
  if (blocks.length > MAX_CUES) throw Error('Too many caption cues');
  let previousEnd = 0;
  let firstStart = null;
  for (const block of blocks) {
    const [timing,...payload] = block.split('\n');
    const m = /^(\S+) --> (\S+)$/.exec(timing);
    if (!m || payload.length === 0 || payload.length > 3 || payload.some(line=>!line.trim() || line.length>160 || /[<>&]|-->/u.test(line))) throw Error('Unsupported caption cue syntax');
    const start = timestampMs(m[1]), end = timestampMs(m[2]);
    if (start < previousEnd || end <= start || end / 1000 > expectedDurationSeconds) throw Error('Caption overlaps or exceeds reviewed playback duration');
    if (firstStart === null) firstStart = start;
    previousEnd = end;
  }
  return { cueCount:blocks.length, firstCueStartMs:firstStart, lastCueEndMs:previousEnd };
}

function verifyStageCaptionTrack(captionBytes, playbackReceiptBytes, expectation) {
  const { expectedCaptionSha256, ...playbackExpectation } = expectation || {};
  if (typeof expectedCaptionSha256 !== 'string' || !DIGEST.test(expectedCaptionSha256) || !Buffer.isBuffer(captionBytes) ||
      !captionBytes.length || captionBytes.length>MAX_BYTES || createHash('sha256').update(captionBytes).digest('hex')!==expectedCaptionSha256) throw Error('Caption digest mismatch or unsupported bytes');
  // Validate the exact native v4 receipt and reviewed plan first. The caller
  // must retain the receipt and caption digests from separately trusted records.
  const playback=verifyStagePlaybackReceipt(playbackReceiptBytes,playbackExpectation);
  const cues=parseStageCaptions(captionBytes,playback.playbackPlan.expectedDurationSeconds);
  return { kind:'stage-caption-preflight-v1', mediaSha256:playback.sha256, playbackReceiptSha256:playback.receiptSha256,
    captionSha256:expectedCaptionSha256, playbackPlan:playback.playbackPlan, ...cues, technicalEvidenceVerified:true,
    transcriptApproved:false, qaApproved:false, publicationApproved:false };
}

module.exports = { parseStageCaptions, verifyStageCaptionTrack };
