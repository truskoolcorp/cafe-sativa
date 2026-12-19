const test=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,writeFileSync,rmSync,symlinkSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {createHash}=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {verifyStagePackage,parsePackageArguments}=require('../scripts/qa/stage-package-preflight.cjs');

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// Synthetic bytes/receipt: tests the package verifier, never native media QA.
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'stage-package-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const files={mediaPath:join(dir,'private.mp4'),receiptPath:join(dir,'private.json'),captionPath:join(dir,'private.vtt')};
  const media=Buffer.from('synthetic artifact bytes'),caption=Buffer.from('WEBVTT\n\n00:00.000 --> 00:04.000\nTest\n');
  const digest=hash(media),plan={expectedMediaKind:'audio-video',expectedDurationSeconds:4};
  const receipt={kind:'stage-audio-preflight-v4',sha256:digest,bytes:media.length,durationSeconds:4,audioDurationSeconds:4,decodedAudioDurationSeconds:4,videoDurationSeconds:4,decodedVideoDurationSeconds:4,decodedVideoFrames:100,trackStartSeconds:[0,0],mediaKind:'audio-video',playbackPlan:plan,planMatchVerdict:'match',technicalVerdict:'pass',holdReasons:[],maxDurationSkewSeconds:0.25,maxReportedTruePeakDbtp:-1.1,codec:'aac',channels:2,sampleRate:48000,binaries:{ffmpeg:{version:'ffmpeg version fixture',sha256:digest},ffprobe:{version:'ffprobe version fixture',sha256:digest}},integratedLufs:-20,truePeakDbtp:-3,loudnessRangeLu:1,qaApproved:false,publicationApproved:false};
  const receiptBytes=Buffer.from(JSON.stringify(receipt)+'\n');
  writeFileSync(files.mediaPath,media);writeFileSync(files.receiptPath,receiptBytes);writeFileSync(files.captionPath,caption);
  const expectation={expectedMediaSha256:digest,expectedReceiptSha256:hash(receiptBytes),expectedCaptionSha256:hash(caption),playbackPlan:plan};
  return {files,expectation,receipt,media,dir};
}

test('captioned package verifies actual candidate bytes and keeps release flags false',t=>{
  const {files,expectation,media}=fixture(t);
  const r=verifyStagePackage(files,expectation);
  assert.deepEqual(r,{kind:'stage-captioned-package-preflight-v1',mediaSha256:expectation.expectedMediaSha256,mediaBytes:media.length,playbackReceiptSha256:expectation.expectedReceiptSha256,captionSha256:expectation.expectedCaptionSha256,playbackPlan:expectation.playbackPlan,cueCount:1,firstCueStartMs:0,lastCueEndMs:4000,technicalEvidenceVerified:true,transcriptApproved:false,qaApproved:false,publicationApproved:false});
  const args=[files.mediaPath,expectation.expectedMediaSha256,files.receiptPath,expectation.expectedReceiptSha256,'audio-video','4',files.captionPath,expectation.expectedCaptionSha256];
  assert.deepEqual(parsePackageArguments(args),{files,expectation});
  const cli=spawnSync(process.execPath,[require.resolve('../scripts/qa/stage-package-preflight.cjs'),...args],{encoding:'utf8'});
  assert.equal(cli.status,0,cli.stderr);assert.deepEqual(JSON.parse(cli.stdout),r);
  writeFileSync(files.mediaPath,Buffer.alloc(media.length,0x41));
  assert.throws(()=>verifyStagePackage(files,expectation),/media bytes/);
  const hold=spawnSync(process.execPath,[require.resolve('../scripts/qa/stage-package-preflight.cjs'),...args],{encoding:'utf8'});
  assert.equal(hold.status,2);assert.equal(hold.stdout,'');assert.equal(hold.stderr,'HOLD: private package evidence unverified\n');
});

test('missing, mismatched, oversized and nonregular files cannot produce receipt',t=>{
  const {files,expectation,receipt,dir}=fixture(t);
  assert.throws(()=>verifyStagePackage(files,{...expectation,expectedCaptionSha256:'b'.repeat(64)}));
  assert.throws(()=>verifyStagePackage(files,{...expectation,expectedReceiptSha256:'b'.repeat(64)}));
  assert.throws(()=>verifyStagePackage({...files,mediaPath:join(dir,'missing')},expectation));
  assert.throws(()=>verifyStagePackage({...files,mediaPath:dir},expectation));
  const link=join(dir,'alias');symlinkSync(files.mediaPath,link);
  assert.throws(()=>verifyStagePackage({...files,mediaPath:link},expectation));
  const wrong=Buffer.from(JSON.stringify({...receipt,bytes:receipt.bytes+1}));writeFileSync(files.receiptPath,wrong);
  assert.throws(()=>verifyStagePackage(files,{...expectation,expectedReceiptSha256:hash(wrong)}),/media bytes/);
  writeFileSync(files.receiptPath,Buffer.alloc(32769));assert.throws(()=>verifyStagePackage(files,expectation),/size/);
  assert.throws(()=>parsePackageArguments(['a','b','c','d','audio-video','1e2','g','h']));
  assert.throws(()=>parsePackageArguments(['a','b']));
});
