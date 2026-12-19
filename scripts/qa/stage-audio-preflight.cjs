// Offline technical preflight only. Never approves rights, semantic QA, or publication.
const { createHash } = require('node:crypto');
const { createReadStream, realpathSync, statSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { isAbsolute } = require('node:path');

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_SECONDS = 1800;
const MAX_DURATION_SKEW_SECONDS = 0.25;
// EBU summary reports tenths; retain a tenth of a dB margin for rounding.
const MAX_REPORTED_TRUE_PEAK_DBTP = -1.1;
const DIGEST = /^[a-f0-9]{64}$/;

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function run(binary, args) {
  const r = spawnSync(binary, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 2 * 1024 * 1024, windowsHide: true });
  if (r.error || r.status !== 0) throw Error('Native media preflight failed or timed out');
  return r;
}

function parseEbur128(stderr) {
  const summary = stderr.split('Summary:');
  if (summary.length !== 2) throw Error('Missing or ambiguous loudness summary');
  const pick = (regex) => {
    const matches = [...summary[1].matchAll(regex)];
    if (matches.length !== 1 || !Number.isFinite(Number(matches[0][1]))) throw Error('Unverified loudness measurement');
    return Number(matches[0][1]);
  };
  return {
    integratedLufs: pick(/^\s*I:\s*(-?\d+(?:\.\d+)?)\s+LUFS\s*$/gm),
    loudnessRangeLu: pick(/^\s*LRA:\s*(-?\d+(?:\.\d+)?)\s+LU\s*$/gm),
    truePeakDbtp: pick(/^\s*Peak:\s*(-?\d+(?:\.\d+)?)\s+dBFS\s*$/gm),
  };
}

// Sample-count timestamps are regenerated before measurement: an audio track
// with missing samples cannot pass just because its container has a long PTS.
function finalDecodeProgress(stdout) {
  const blocks = stdout.trim().split(/^progress=(?:continue|end)\s*$/m);
  const endings = [...stdout.matchAll(/^progress=end\s*$/gm)];
  if (endings.length !== 1 || blocks.length < 2 || blocks.at(-1).trim()) throw Error('Missing final decode progress');
  if (!stdout.trim().endsWith('progress=end')) throw Error('Ambiguous final decode progress');
  return blocks.at(-2);
}

function parseDecodedDuration(stdout) {
  const matches = [...finalDecodeProgress(stdout).matchAll(/^out_time_us=(\d+)\s*$/gm)];
  const seconds = Number(matches[0]?.[1]) / 1e6;
  if (matches.length !== 1 || !Number.isFinite(seconds) || seconds <= 0) throw Error('Unverified decoded duration');
  return seconds;
}

function parseDecodedVideo(stdout) {
  const block = finalDecodeProgress(stdout);
  const frames = [...block.matchAll(/^frame=(\d+)\s*$/gm)];
  const frameCount = Number(frames[0]?.[1]);
  if (frames.length !== 1 || !Number.isSafeInteger(frameCount) || frameCount <= 0) throw Error('Unverified decoded video frames');
  return { seconds:parseDecodedDuration(stdout), frameCount };
}

function normalizePlaybackPlan(plan) {
  if (plan === null || plan === undefined) return null;
  if (typeof plan !== 'object' || Array.isArray(plan) || Object.keys(plan).length !== 2 ||
      !Object.hasOwn(plan,'expectedMediaKind') || !Object.hasOwn(plan,'expectedDurationSeconds')) throw Error('Invalid playback plan');
  const { expectedMediaKind, expectedDurationSeconds } = plan;
  if (!['audio-only','audio-video'].includes(expectedMediaKind) || !Number.isFinite(expectedDurationSeconds) ||
      expectedDurationSeconds <= 0 || expectedDurationSeconds > MAX_SECONDS) throw Error('Invalid playback plan');
  return { expectedMediaKind, expectedDurationSeconds };
}

function parseCliArguments(args) {
  const [file, digest, ffmpeg, ffprobe, mode, kind, seconds] = args;
  if (!file || !digest || !ffmpeg || !ffprobe) throw Error('File, exact digest and trusted codec paths required');
  if (args.length === 4 || (args.length === 5 && mode === '--master')) return { file, digest, runtime:{ffmpeg,ffprobe} };
  if (args.length !== 7 || mode !== '--playback' || !/^\d+(?:\.\d+)?$/.test(seconds)) throw Error('Use --master or --playback MEDIA_KIND EXPECTED_SECONDS');
  return { file, digest, runtime:{ffmpeg,ffprobe,playbackPlan:normalizePlaybackPlan({expectedMediaKind:kind,expectedDurationSeconds:Number(seconds)})} };
}

async function assessStageAudio(file, expectedSha256, { ffmpeg, ffprobe, playbackPlan = null }) {
  // Snapshot the reviewed plan before awaiting any I/O. This is a technical
  // comparison against supplied expectations, never proof of their approval.
  const plan = normalizePlaybackPlan(playbackPlan);
  if (!DIGEST.test(expectedSha256 || '') || ![ffmpeg, ffprobe].every(p => typeof p === 'string' && isAbsolute(p))) throw Error('Exact digest and trusted absolute codec paths required');
  const path = realpathSync(file);
  const st = statSync(path);
  if (!st.isFile() || st.size <= 0 || st.size > MAX_BYTES) throw Error('Unsupported media size');
  if (await sha256(path) !== expectedSha256) throw Error('Media digest mismatch');
  const binaries = {};
  for (const [name, binary] of Object.entries({ ffmpeg, ffprobe })) {
    const version = run(binary, ['-version']).stdout.split('\n')[0];
    if (!version.startsWith(`${name} version `)) throw Error('Unverified codec version');
    binaries[name] = { version, sha256: await sha256(binary) };
  }
  const inputs = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'wav,mov,mp3,aac', '-i', path];
  const p = JSON.parse(run(ffprobe, ['-v','error',...inputs,'-show_streams','-show_format','-of','json']).stdout);
  const tracks = p.streams?.filter(s => s.codec_type === 'audio');
  const videos = p.streams?.filter(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const duration = Number(p.format?.duration);
  if (tracks?.length !== 1 || videos?.length > 1 || !Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS ||
      ![1, 2].includes(tracks[0].channels) || ![44100, 48000].includes(Number(tracks[0].sample_rate))) throw Error('Unsupported or ambiguous audio track');
  const audioDurationSeconds = Number(tracks[0].duration);
  const videoDurationSeconds = videos.length ? Number(videos[0].duration) : null;
  const durations = [duration, audioDurationSeconds, ...(videos.length ? [videoDurationSeconds] : [])];
  if (durations.some(d => !Number.isFinite(d) || d <= 0 || d > MAX_SECONDS)) throw Error('Unverified track duration');
  const startTimes = [tracks[0], ...videos].map(s => s.start_time == null && !videos.length ? 0 : Number(s.start_time ?? NaN));
  if (startTimes.some(s => !Number.isFinite(s))) throw Error('Unverified track start time');
  const result = run(ffmpeg, ['-hide_banner','-nostats','-xerror','-v','info','-progress','pipe:1',...inputs,'-map','0:a:0','-af','asetpts=N/SR/TB,ebur128=peak=true:framelog=verbose','-f','null','-']);
  const metrics = parseEbur128(result.stderr);
  const decodedAudioDurationSeconds = parseDecodedDuration(result.stdout);
  durations.push(decodedAudioDurationSeconds);
  // Container timing alone cannot establish that a video stream decodes.
  // Map the exact non-cover-art track; do not synthesize frames to fill gaps.
  let videoDecode = null;
  if (videos.length) {
    if (!Number.isSafeInteger(videos[0].index) || videos[0].index < 0) throw Error('Unverified video stream index');
    const decoded = run(ffmpeg, ['-hide_banner','-nostats','-xerror','-v','error','-progress','pipe:1',...inputs,
      '-map',`0:${videos[0].index}`,'-an','-sn','-dn','-vf','setpts=PTS-STARTPTS','-fps_mode','passthrough','-f','null','-']);
    videoDecode = parseDecodedVideo(decoded.stdout);
    durations.push(videoDecode.seconds);
  }
  const durationPass = Math.max(...durations) - Math.min(...durations) <= MAX_DURATION_SKEW_SECONDS &&
    startTimes.every(s => Math.abs(s) <= MAX_DURATION_SKEW_SECONDS);
  const mediaKind = videos.length ? 'audio-video' : 'audio-only';
  const planHoldReasons = !plan ? [] : [
    ...(mediaKind !== plan.expectedMediaKind ? ['planned_media_kind_mismatch'] : []),
    ...(durations.some(d => Math.abs(d-plan.expectedDurationSeconds)>MAX_DURATION_SKEW_SECONDS) ? ['planned_duration_mismatch'] : []),
  ];
  // Silent material must not pass solely by having sufficient peak headroom.
  const peakPass = metrics.truePeakDbtp <= MAX_REPORTED_TRUE_PEAK_DBTP && metrics.integratedLufs > -60;
  if (await sha256(path) !== expectedSha256 || statSync(path).size !== st.size) throw Error('Media changed during QA');
  for (const [name, binary] of Object.entries({ ffmpeg, ffprobe })) if (await sha256(binary) !== binaries[name].sha256) throw Error('Codec changed during QA');
  const holdReasons = [...(!durationPass ? ['duration_or_start_mismatch'] : []), ...(!peakPass ? ['peak_or_silence'] : []), ...planHoldReasons];
  return { kind:'stage-audio-preflight-v4', sha256:expectedSha256, bytes:st.size, durationSeconds:duration,
    audioDurationSeconds, videoDurationSeconds, decodedAudioDurationSeconds, trackStartSeconds:startTimes,
    decodedVideoDurationSeconds:videoDecode?.seconds ?? null, decodedVideoFrames:videoDecode?.frameCount ?? null,
    mediaKind, playbackPlan:plan, planMatchVerdict:!plan?'not_checked':planHoldReasons.length?'hold':'match',
    maxDurationSkewSeconds:MAX_DURATION_SKEW_SECONDS, holdReasons,
    codec:tracks[0].codec_name, channels:tracks[0].channels, sampleRate:Number(tracks[0].sample_rate), binaries, ...metrics,
    maxReportedTruePeakDbtp:MAX_REPORTED_TRUE_PEAK_DBTP, technicalVerdict:holdReasons.length?'hold':'pass', qaApproved:false, publicationApproved:false };
}

// Validate the exact private receipt against independently retained evidence.
// The digest must come from a trusted QA run, not from the submitted receipt.
// This is an offline evidence check, not a signature or a release decision.
function verifyStagePlaybackReceipt(receiptBytes, expectation) {
  const fail = () => { throw Error('Unverified final playback receipt'); };
  const { expectedReceiptSha256, expectedMediaSha256, playbackPlan } = expectation || {};
  const plan = normalizePlaybackPlan(playbackPlan);
  if (!plan || typeof expectedReceiptSha256 !== 'string' || typeof expectedMediaSha256 !== 'string' ||
      !DIGEST.test(expectedReceiptSha256) || !DIGEST.test(expectedMediaSha256) || !Buffer.isBuffer(receiptBytes) ||
      !receiptBytes.length || receiptBytes.length > 32768 ||
      createHash('sha256').update(receiptBytes).digest('hex') !== expectedReceiptSha256) fail();
  let r;
  try { r = JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(receiptBytes)); } catch { fail(); }
  if (!r || typeof r !== 'object' || Array.isArray(r) || r.kind !== 'stage-audio-preflight-v4' ||
      r.sha256 !== expectedMediaSha256 || r.mediaKind !== plan.expectedMediaKind ||
      r.planMatchVerdict !== 'match' || r.technicalVerdict !== 'pass' || r.qaApproved !== false ||
      r.publicationApproved !== false || !Array.isArray(r.holdReasons) || r.holdReasons.length !== 0 ||
      r.maxDurationSkewSeconds !== MAX_DURATION_SKEW_SECONDS || r.maxReportedTruePeakDbtp !== MAX_REPORTED_TRUE_PEAK_DBTP ||
      !Number.isSafeInteger(r.bytes) || r.bytes <= 0 || r.bytes > MAX_BYTES) fail();
  const measuredPlan = normalizePlaybackPlan(r.playbackPlan);
  if (!measuredPlan || measuredPlan.expectedMediaKind !== plan.expectedMediaKind || measuredPlan.expectedDurationSeconds !== plan.expectedDurationSeconds) fail();
  const video = plan.expectedMediaKind === 'audio-video';
  const durations = [r.durationSeconds, r.audioDurationSeconds, r.decodedAudioDurationSeconds];
  if (video) {
    durations.push(r.videoDurationSeconds,r.decodedVideoDurationSeconds);
    if (!Number.isSafeInteger(r.decodedVideoFrames) || r.decodedVideoFrames <= 0) fail();
  } else if (r.videoDurationSeconds !== null || r.decodedVideoDurationSeconds !== null || r.decodedVideoFrames !== null) fail();
  if (durations.some(d => !Number.isFinite(d) || d <= 0 || d > MAX_SECONDS ||
      Math.abs(d-plan.expectedDurationSeconds) > MAX_DURATION_SKEW_SECONDS) ||
      Math.max(...durations)-Math.min(...durations) > MAX_DURATION_SKEW_SECONDS ||
      !Array.isArray(r.trackStartSeconds) || r.trackStartSeconds.length !== (video ? 2 : 1) ||
      r.trackStartSeconds.some(s => !Number.isFinite(s) || Math.abs(s)>MAX_DURATION_SKEW_SECONDS) ||
      !Number.isFinite(r.truePeakDbtp) || r.truePeakDbtp > MAX_REPORTED_TRUE_PEAK_DBTP ||
      !Number.isFinite(r.integratedLufs) || r.integratedLufs <= -60 || !Number.isFinite(r.loudnessRangeLu) || r.loudnessRangeLu < 0 ||
      ![1,2].includes(r.channels) || ![44100,48000].includes(r.sampleRate) || typeof r.codec !== 'string' || !r.codec) fail();
  for (const name of ['ffmpeg','ffprobe']) {
    const b = r.binaries?.[name];
    if (!b || typeof b.version !== 'string' || !b.version.startsWith(`${name} version `) || typeof b.sha256 !== 'string' || !DIGEST.test(b.sha256)) fail();
  }
  return { technicalEvidenceVerified:true, sha256:expectedMediaSha256, receiptSha256:expectedReceiptSha256, playbackPlan:plan, qaApproved:false, publicationApproved:false };
}

module.exports = { assessStageAudio, parseEbur128, parseDecodedDuration, parseDecodedVideo, normalizePlaybackPlan, parseCliArguments, verifyStagePlaybackReceipt };
if (require.main === module) {
  Promise.resolve().then(() => {
    const {file,digest,runtime} = parseCliArguments(process.argv.slice(2));
    return assessStageAudio(file,digest,runtime);
  }).then(r => {
    console.log(JSON.stringify(r)); process.exitCode = r.technicalVerdict === 'pass' ? 0 : 2;
  }).catch(e => { console.error(`HOLD: ${e.message}`); process.exitCode = 2; });
}
