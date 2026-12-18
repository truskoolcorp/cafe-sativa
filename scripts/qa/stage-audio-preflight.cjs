// Offline technical preflight only. Never approves rights, semantic QA, or publication.
const { createHash } = require('node:crypto');
const { createReadStream, realpathSync, statSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const { isAbsolute } = require('node:path');

const MAX_BYTES = 256 * 1024 * 1024;
const MAX_SECONDS = 1800;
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

async function assessStageAudio(file, expectedSha256, { ffmpeg, ffprobe }) {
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
  const duration = Number(p.format?.duration);
  if (tracks?.length !== 1 || !Number.isFinite(duration) || duration <= 0 || duration > MAX_SECONDS ||
      ![1, 2].includes(tracks[0].channels) || ![44100, 48000].includes(Number(tracks[0].sample_rate))) throw Error('Unsupported or ambiguous audio track');
  const result = run(ffmpeg, ['-hide_banner','-nostats','-xerror','-v','info',...inputs,'-map','0:a:0','-af','ebur128=peak=true:framelog=verbose','-f','null','-']);
  const metrics = parseEbur128(result.stderr);
  // Silent material must not pass solely by having sufficient peak headroom.
  const peakPass = metrics.truePeakDbtp <= MAX_REPORTED_TRUE_PEAK_DBTP && metrics.integratedLufs > -60;
  if (await sha256(path) !== expectedSha256 || statSync(path).size !== st.size) throw Error('Media changed during QA');
  for (const [name, binary] of Object.entries({ ffmpeg, ffprobe })) if (await sha256(binary) !== binaries[name].sha256) throw Error('Codec changed during QA');
  return { kind:'stage-audio-preflight-v1', sha256:expectedSha256, bytes:st.size, durationSeconds:duration,
    codec:tracks[0].codec_name, channels:tracks[0].channels, sampleRate:Number(tracks[0].sample_rate), binaries, ...metrics,
    maxReportedTruePeakDbtp:MAX_REPORTED_TRUE_PEAK_DBTP, technicalVerdict:peakPass?'pass':'hold', qaApproved:false, publicationApproved:false };
}

module.exports = { assessStageAudio, parseEbur128 };
if (require.main === module) {
  const [file, digest, ffmpeg, ffprobe] = process.argv.slice(2);
  assessStageAudio(file, digest, { ffmpeg, ffprobe }).then(r => {
    console.log(JSON.stringify(r)); process.exitCode = r.technicalVerdict === 'pass' ? 0 : 2;
  }).catch(e => { console.error(`HOLD: ${e.message}`); process.exitCode = 2; });
}
