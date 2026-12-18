const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { assessStageAudio, parseEbur128 } = require('../scripts/qa/stage-audio-preflight.cjs');

const ffmpeg = process.env.STAGE_QA_FFMPEG || '/usr/bin/ffmpeg';
const ffprobe = process.env.STAGE_QA_FFPROBE || '/usr/bin/ffprobe';
const runtime = { ffmpeg, ffprobe };
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const native = args => { const r=spawnSync(ffmpeg,args,{encoding:'utf8'}); assert.equal(r.status,0,r.stderr); };

test('real codec input, corrected encoded playback, and exact hash gating', async t => {
  const dir = mkdtempSync(join(tmpdir(),'stage-audio-qa-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const source=join(dir,'source.wav'), corrected=join(dir,'encoded.m4a'), quiet=join(dir,'silence.wav');
  native(['-v','error','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=4','-af','volume=7.8,pan=stereo|c0=c0|c1=c0','-c:a','pcm_s24le',source]);
  const original = await assessStageAudio(source,digest(source),runtime);
  assert.equal(original.technicalVerdict,'hold');
  assert.equal(original.publicationApproved,false);
  native(['-v','error','-i',source,'-af','volume=-6dB','-c:a','aac','-b:a','256k',corrected]);
  const playback = await assessStageAudio(corrected,digest(corrected),runtime);
  assert.equal(playback.technicalVerdict,'pass');
  assert.equal(playback.qaApproved,false);
  assert.equal(playback.publicationApproved,false);
  assert.equal(playback.codec,'aac');
  assert.equal(playback.sha256,digest(corrected));
  await assert.rejects(assessStageAudio(corrected,digest(source),runtime),/digest mismatch/);
  native(['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','4','-c:a','pcm_s24le',quiet]);
  // Native versions may return -inf for digital silence, or a finite floor.
  const silent = await assessStageAudio(quiet,digest(quiet),runtime).catch(() => null);
  assert.ok(!silent || silent.technicalVerdict==='hold');
});

test('absent, ambiguous and nonfinite codec output cannot pass', () => {
  for (const s of ['', 'Summary:\n I: -12 LUFS\n LRA: 3 LU', 'Summary:\n I: -12 LUFS\n LRA: 3 LU\n Peak: -inf dBFS', 'Summary:\nSummary:']) assert.throws(() => parseEbur128(s));
});
