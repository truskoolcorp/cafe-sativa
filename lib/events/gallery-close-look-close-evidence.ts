// An exact-shape redacted ledger observation, not a hosted acceptance verdict.
const cueNames=new Set(['first-look','guided-look','second-look','tally','question-1','question-2','question-fallback','close'])
const counts=['firstBallots','secondBallots','questionsRecorded','handoffsQueued','handoffsAcknowledged'] as const
const flags=['roomRecorded','dispatchRecorded','trackRecorded','tallySealed'] as const
const fields=['kind','closeClaimedAtMs','closeConfirmedAtMs',...counts,...flags,'speechPermitsConsumed','hostedPlaybackVerified']
export type GalleryClosedLedgerEvidence=Readonly<{
  kind:'closed-ledger-observation-v1';closeClaimedAtMs:number;closeConfirmedAtMs:number;
  firstBallots:number;secondBallots:number;questionsRecorded:number;handoffsQueued:number;handoffsAcknowledged:number;
  roomRecorded:boolean;dispatchRecorded:boolean;trackRecorded:boolean;tallySealed:boolean;
  speechPermitsConsumed:readonly string[];hostedPlaybackVerified:false
}>
export function galleryClosedLedgerEvidence(v:unknown):GalleryClosedLedgerEvidence|null{
  if(!v||typeof v!=='object'||Array.isArray(v))return null
  const x=v as Record<string,unknown>
  if(Object.keys(x).length!==fields.length||!fields.every(k=>Object.hasOwn(x,k))||x.kind!=='closed-ledger-observation-v1'||x.hostedPlaybackVerified!==false)return null
  const n=(a:unknown):a is number=>typeof a==='number'&&Number.isSafeInteger(a)&&a>=0
  if(!n(x.closeClaimedAtMs)||x.closeClaimedAtMs===0||!n(x.closeConfirmedAtMs)||x.closeConfirmedAtMs<x.closeClaimedAtMs||
    !counts.every(k=>n(x[k]))||!flags.every(k=>typeof x[k]==='boolean')||
    (x.handoffsAcknowledged as number)>(x.handoffsQueued as number)||
    !Array.isArray(x.speechPermitsConsumed)||x.speechPermitsConsumed.length>cueNames.size||
    new Set(x.speechPermitsConsumed).size!==x.speechPermitsConsumed.length||!x.speechPermitsConsumed.every(c=>typeof c==='string'&&cueNames.has(c)))return null
  if(!x.dispatchRecorded&&(x.trackRecorded||x.speechPermitsConsumed.length))return null
  return x as GalleryClosedLedgerEvidence
}
