// Offline, read-only verifier for a captioned Stage playback package.
const { createHash } = require('node:crypto');
const { constants, openSync, closeSync, fstatSync, lstatSync, readSync } = require('node:fs');
const { normalizePlaybackPlan } = require('./stage-audio-preflight.cjs');
const { verifyStageCaptionTrack } = require('./stage-caption-preflight.cjs');

const DIGEST = /^[a-f0-9]{64}$/;
const MAX_MEDIA = 256*1024*1024;
const MAX_RECEIPT = 32768;
const MAX_CAPTION = 256*1024;
const sameFile = (a,b) => a.isFile() && b.isFile() && ['dev','ino','size','mtimeMs','ctimeMs'].every(key=>a[key]===b[key]);

// Read the actual bytes through one bounded descriptor. Refuse special files,
// symlinks, size changes, replacement and observed mutation during the read.
// No file paths, content or filesystem diagnostics are included in receipts.
function readBoundFile(path, maxBytes, retain) {
  if(typeof path!=='string'||!path||!lstatSync(path).isFile()) throw Error('Expected private regular file');
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW||0)|(constants.O_NONBLOCK||0));
  try {
    const before=fstatSync(fd);
    if(!before.isFile()||!Number.isSafeInteger(before.size)||before.size<=0||before.size>maxBytes) throw Error('Unsupported private file size');
    const hasher=createHash('sha256'), chunks=[], chunk=Buffer.alloc(Math.min(64*1024,maxBytes));
    let size=0;
    while(size<before.size){
      const n=readSync(fd,chunk,0,Math.min(chunk.length,before.size-size),null);
      if(n<=0) throw Error('Private file ended early');
      hasher.update(chunk.subarray(0,n));
      if(retain) chunks.push(Buffer.from(chunk.subarray(0,n)));
      size+=n;
    }
    if(readSync(fd,chunk,0,1,null)!==0||!sameFile(before,fstatSync(fd))||!sameFile(before,lstatSync(path))) throw Error('Private file changed during verification');
    return {sha256:hasher.digest('hex'),size, ...(retain?{bytes:Buffer.concat(chunks,size)}:{})};
  } finally { closeSync(fd); }
}

function verifyStagePackage({mediaPath,receiptPath,captionPath}, expectation) {
  const {expectedMediaSha256,expectedReceiptSha256,expectedCaptionSha256,playbackPlan}=expectation||{};
  const plan=normalizePlaybackPlan(playbackPlan);
  if(!plan||![expectedMediaSha256,expectedReceiptSha256,expectedCaptionSha256].every(s=>typeof s==='string'&&DIGEST.test(s))) throw Error('Independent exact digests and playback plan required');
  const receipt=readBoundFile(receiptPath,MAX_RECEIPT,true);
  const caption=readBoundFile(captionPath,MAX_CAPTION,true);
  const captions=verifyStageCaptionTrack(caption.bytes,receipt.bytes,{expectedMediaSha256,expectedReceiptSha256,expectedCaptionSha256,playbackPlan:plan});
  const media=readBoundFile(mediaPath,MAX_MEDIA,false);
  // Receipt schema and digest were checked by the caption verifier. Compare
  // the byte count as well as the hash against the actual candidate artifact.
  const r=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(receipt.bytes));
  if(media.sha256!==expectedMediaSha256||media.size!==r.bytes) throw Error('Candidate media bytes do not match exact playback receipt');
  return {kind:'stage-captioned-package-preflight-v1',mediaSha256:media.sha256,mediaBytes:media.size,
    playbackReceiptSha256:captions.playbackReceiptSha256,captionSha256:captions.captionSha256,playbackPlan:plan,
    cueCount:captions.cueCount,firstCueStartMs:captions.firstCueStartMs,lastCueEndMs:captions.lastCueEndMs,
    technicalEvidenceVerified:true,transcriptApproved:false,qaApproved:false,publicationApproved:false};
}

function parsePackageArguments(args) {
  if(args.length!==8||args.some(s=>typeof s!=='string'||!s)) throw Error('Exact media, receipt, caption and reviewed plan required');
  const [mediaPath,expectedMediaSha256,receiptPath,expectedReceiptSha256,expectedMediaKind,seconds,captionPath,expectedCaptionSha256]=args;
  if(!/^\d+(?:\.\d+)?$/.test(seconds)) throw Error('Invalid plan duration');
  const playbackPlan=normalizePlaybackPlan({expectedMediaKind,expectedDurationSeconds:Number(seconds)});
  return {files:{mediaPath,receiptPath,captionPath},expectation:{expectedMediaSha256,expectedReceiptSha256,expectedCaptionSha256,playbackPlan}};
}

module.exports={verifyStagePackage,parsePackageArguments};
if(require.main===module){
  try {
    const {files,expectation}=parsePackageArguments(process.argv.slice(2));
    console.log(JSON.stringify(verifyStagePackage(files,expectation)));
  } catch { console.error('HOLD: private package evidence unverified'); process.exitCode=2; }
}
