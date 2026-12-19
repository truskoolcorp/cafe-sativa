const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { assessStageAudio, parseEbur128, parseDecodedDuration } = require('../scripts/qa/stage-audio-preflight.cjs');

const ffmpeg = process.env.STAGE_QA_FFMPEG;
const ffprobe = process.env.STAGE_QA_FFPROBE;
// The dedicated native workflow provisions and explicitly selects both codecs.
// General application regression runners do not require a native media stack.
const nativeOptions = { skip: ffmpeg || ffprobe ? false : 'Native codecs are exercised by Stage audio preflight QA' };
const runtime = { ffmpeg, ffprobe };
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const native = args => { assert.ok(ffmpeg && ffprobe, 'Both native codec paths required'); const r=spawnSync(ffmpeg,args,{encoding:'utf8'}); assert.equal(r.status,0,r.error?.message || r.stderr); };

test('real codec input, corrected encoded playback, and exact hash gating', nativeOptions, async t => {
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
  assert.ok(Math.abs(playback.decodedAudioDurationSeconds-4)<0.1);
  await assert.rejects(assessStageAudio(corrected,digest(source),runtime),/digest mismatch/);
  native(['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','4','-c:a','pcm_s24le',quiet]);
  // Native versions may return -inf for digital silence, or a finite floor.
  const silent = await assessStageAudio(quiet,digest(quiet),runtime).catch(() => null);
  assert.ok(!silent || silent.technicalVerdict==='hold');
});

test('muxed playback must contain audio spanning the full video', nativeOptions, async t => {
  const dir = mkdtempSync(join(tmpdir(),'stage-muxed-qa-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  for (const length of [1,4]) {
    const file=join(dir,`audio-${length}.mp4`);
    native(['-v','error','-f','lavfi','-i','color=c=black:s=160x90:r=25:d=4','-f','lavfi','-i',`sine=frequency=1000:sample_rate=48000:duration=${length}`,'-c:v','mpeg4','-c:a','aac',file]);
    const receipt=await assessStageAudio(file,digest(file),runtime);
    assert.equal(receipt.videoDurationSeconds,4);
    assert.ok(Math.abs(receipt.decodedAudioDurationSeconds-length)<0.1);
    assert.ok(receipt.truePeakDbtp < -1.1);
    assert.equal(receipt.technicalVerdict,length===4?'pass':'hold');
    assert.deepEqual(receipt.holdReasons,length===4?[]:['duration_or_start_mismatch']);
    assert.equal(receipt.publicationApproved,false);
  }
});

test('absent, ambiguous and nonfinite codec output cannot pass', () => {
  for (const s of ['', 'Summary:\n I: -12 LUFS\n LRA: 3 LU', 'Summary:\n I: -12 LUFS\n LRA: 3 LU\n Peak: -inf dBFS', 'Summary:\nSummary:']) assert.throws(() => parseEbur128(s));
});

test('only the final complete decode timestamp is accepted', () => {
  assert.equal(parseDecodedDuration('out_time_us=1000000\nprogress=continue\nout_time_us=4000000\nprogress=end\n'),4);
  for (const s of ['', 'out_time_us=1000000\nprogress=continue', 'out_time_us=N/A\nprogress=end', 'out_time_us=0\nprogress=end', 'out_time_us=1\nout_time_us=2\nprogress=end', 'out_time_us=1\nprogress=end\nout_time_us=2\nprogress=end']) assert.throws(() => parseDecodedDuration(s));
});
