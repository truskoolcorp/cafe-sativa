const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { assessStageAudio, parseEbur128, parseDecodedDuration, normalizePlaybackPlan, parseCliArguments } = require('../scripts/qa/stage-audio-preflight.cjs');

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
  assert.equal(playback.planMatchVerdict,'not_checked');
  assert.ok(Math.abs(playback.decodedAudioDurationSeconds-4)<0.1);
  const audioPlan={expectedMediaKind:'audio-only',expectedDurationSeconds:4};
  const plannedAudio=assessStageAudio(corrected,digest(corrected),{...runtime,playbackPlan:audioPlan});
  audioPlan.expectedDurationSeconds=120;
  const boundAudio=await plannedAudio;
  assert.equal(boundAudio.planMatchVerdict,'match');
  assert.equal(boundAudio.technicalVerdict,'pass');
  assert.equal(boundAudio.playbackPlan.expectedDurationSeconds,4);
  assert.equal(boundAudio.mediaKind,'audio-only');
  await assert.rejects(assessStageAudio(corrected,digest(source),runtime),/digest mismatch/);
  native(['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','4','-c:a','pcm_s24le',quiet]);
  // Native versions may return -inf for digital silence, or a finite floor.
  const silent = await assessStageAudio(quiet,digest(quiet),runtime).catch(() => null);
  assert.ok(!silent || silent.technicalVerdict==='hold');
});

test('a complete short clip cannot clear the planned performance duration or media type', nativeOptions, async t => {
  const dir=mkdtempSync(join(tmpdir(),'stage-plan-qa-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'complete.mp4');
  native(['-v','error','-f','lavfi','-i','color=c=black:s=160x90:r=25:d=4','-f','lavfi','-i','sine=frequency=1000:sample_rate=48000:duration=4','-c:v','mpeg4','-c:a','aac',file]);
  const sha=digest(file);
  const plan={expectedMediaKind:'audio-video',expectedDurationSeconds:4};
  const matched=await assessStageAudio(file,sha,{...runtime,playbackPlan:plan});
  assert.equal(matched.technicalVerdict,'pass');
  assert.equal(matched.planMatchVerdict,'match');
  assert.deepEqual(matched.playbackPlan,plan);
  assert.equal(matched.mediaKind,'audio-video');
  assert.equal(matched.publicationApproved,false);
  const wrongDuration=await assessStageAudio(file,sha,{...runtime,playbackPlan:{...plan,expectedDurationSeconds:120}});
  assert.equal(wrongDuration.planMatchVerdict,'hold');
  assert.equal(wrongDuration.technicalVerdict,'hold');
  assert.deepEqual(wrongDuration.holdReasons,['planned_duration_mismatch']);
  const wrongKind=await assessStageAudio(file,sha,{...runtime,playbackPlan:{...plan,expectedMediaKind:'audio-only'}});
  assert.equal(wrongKind.technicalVerdict,'hold');
  assert.deepEqual(wrongKind.holdReasons,['planned_media_kind_mismatch']);
  const cli=spawnSync(process.execPath,[require.resolve('../scripts/qa/stage-audio-preflight.cjs'),file,sha,ffmpeg,ffprobe,'--playback','audio-video','120'],{encoding:'utf8'});
  assert.equal(cli.status,2,cli.stderr);
  assert.equal(JSON.parse(cli.stdout).planMatchVerdict,'hold');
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

test('explicit playback plans are bounded, unambiguous and distinct from master-only checks', () => {
  const base=['/media/source','a'.repeat(64),'/usr/bin/ffmpeg','/usr/bin/ffprobe'];
  assert.equal(parseCliArguments(base).runtime.playbackPlan,undefined);
  assert.equal(parseCliArguments([...base,'--master']).runtime.playbackPlan,undefined);
  assert.deepEqual(parseCliArguments([...base,'--playback','audio-only','120.24']).runtime.playbackPlan,{expectedMediaKind:'audio-only',expectedDurationSeconds:120.24});
  for (const extras of [['--playback'],['--master','extra'],['--playback','audio-video','0'],['--playback','audio-video','Infinity'],['--playback','audio-video','1801'],['--playback','video-only','4'],['--playback','audio-video','0xA'],['--playback','audio-video','4','extra']]) assert.throws(()=>parseCliArguments([...base,...extras]));
  for (const bad of [[],{}, {expectedMediaKind:'audio-only',expectedDurationSeconds:'4'},{expectedMediaKind:'audio-only',expectedDurationSeconds:NaN},{expectedMediaKind:'audio-only',expectedDurationSeconds:4,approval:true}]) assert.throws(()=>normalizePlaybackPlan(bad));
});
