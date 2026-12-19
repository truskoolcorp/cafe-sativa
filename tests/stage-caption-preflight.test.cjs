const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {parseStageCaptions,verifyStageCaptionTrack}=require('../scripts/qa/stage-caption-preflight.cjs');

const hash=b=>createHash('sha256').update(b).digest('hex');
const media='a'.repeat(64);
const plan={expectedMediaKind:'audio-video',expectedDurationSeconds:4};
const receipt={kind:'stage-audio-preflight-v4',sha256:media,bytes:100,durationSeconds:4,audioDurationSeconds:4,decodedAudioDurationSeconds:4,videoDurationSeconds:4,decodedVideoDurationSeconds:4,decodedVideoFrames:100,trackStartSeconds:[0,0],mediaKind:'audio-video',playbackPlan:plan,planMatchVerdict:'match',technicalVerdict:'pass',holdReasons:[],maxDurationSkewSeconds:0.25,maxReportedTruePeakDbtp:-1.1,codec:'aac',channels:2,sampleRate:48000,binaries:{ffmpeg:{version:'ffmpeg version fixture',sha256:media},ffprobe:{version:'ffprobe version fixture',sha256:media}},integratedLufs:-20,truePeakDbtp:-3,loudnessRangeLu:1,qaApproved:false,publicationApproved:false};
const bytes=Buffer.from(JSON.stringify(receipt));
const vtt=s=>Buffer.from('WEBVTT\n\n'+s+'\n');
const good=vtt('00:00.000 --> 00:01.200\n[Soft applause]\n\n00:00:01.200 --> 00:00:04.000\nWelcome to Café Sativa.');
const expect={expectedCaptionSha256:hash(good),expectedReceiptSha256:hash(bytes),expectedMediaSha256:media,playbackPlan:plan};

test('plain captions allow natural gaps, adjacent times, CRLF and accented text',()=>{
  assert.deepEqual(parseStageCaptions(good,4),{cueCount:2,firstCueStartMs:0,lastCueEndMs:4000});
  assert.deepEqual(parseStageCaptions(Buffer.from('WEBVTT\r\n\r\n00:01.000 --> 00:01.001\r\nQué tal\r\n'),1.001),{cueCount:1,firstCueStartMs:1000,lastCueEndMs:1001});
  assert.equal(parseStageCaptions(vtt('00:01.000 --> 00:02.000\nHello'),4).firstCueStartMs,1000);
});

test('invalid, overlapping, beyond-duration and unsupported cue data holds',()=>{
  for(const b of [Buffer.from('WEBVTT\n\n'),Buffer.from([255]),Buffer.alloc(262145),vtt('00:00.000 --> 00:04.001\nToo long'),vtt('00:02.000 --> 00:01.000\nBackwards'),vtt('00:01.000 --> 00:01.000\nZero'),vtt('00:00.000 --> 00:02.000\nFirst\n\n00:01.000 --> 00:03.000\nOverlap'),vtt('00:60.000 --> 00:01.000\nInvalid'),vtt('00:00.000 --> 00:01.000 align:start\nSettings'),vtt('STYLE\n::cue { color:red; }'),vtt('00:00.000 --> 00:01.000\n<v Voice>Hi'),vtt('00:00.000 --> 00:01.000\n\u202eHi'),vtt('00:00.000 --> 00:01.000\n   '),vtt('00:00.000 --> 00:01.000\nA &amp; B')]) assert.throws(()=>parseStageCaptions(b,4));
  assert.throws(()=>parseStageCaptions(good,'4'));
});

test('caption technical evidence binds both exact digests and reviewed plan, never approval',()=>{
  assert.deepEqual(verifyStageCaptionTrack(good,bytes,expect),{kind:'stage-caption-preflight-v1',mediaSha256:media,playbackReceiptSha256:hash(bytes),captionSha256:hash(good),playbackPlan:plan,cueCount:2,firstCueStartMs:0,lastCueEndMs:4000,technicalEvidenceVerified:true,transcriptApproved:false,qaApproved:false,publicationApproved:false});
  assert.throws(()=>verifyStageCaptionTrack(Buffer.concat([good,Buffer.from('\n')]),bytes,expect));
  assert.throws(()=>verifyStageCaptionTrack(good,bytes,{...expect,expectedMediaSha256:'b'.repeat(64)}));
  assert.throws(()=>verifyStageCaptionTrack(good,bytes,{...expect,playbackPlan:{...plan,expectedDurationSeconds:4.01}}));
  assert.throws(()=>verifyStageCaptionTrack(good,bytes,{...expect,expectedReceiptSha256:'b'.repeat(64)}));
  const old=Buffer.from(JSON.stringify({...receipt,kind:'stage-audio-preflight-v3'}));
  assert.throws(()=>verifyStageCaptionTrack(good,old,{...expect,expectedReceiptSha256:hash(old)}));
  const damaged=vtt('00:00.000 --> 00:04.001\nBad');
  assert.throws(()=>verifyStageCaptionTrack(damaged,bytes,{...expect,expectedCaptionSha256:hash(damaged)}));
});
