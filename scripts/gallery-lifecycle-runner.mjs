// Dedicated, protected nonproduction caller. No DB, LiveKit, ordinary
// Vercel API token or speech-bridge credential is available to this process.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {galleryClosedLedgerEvidence} from '../lib/events/gallery-close-look-close-evidence.ts'

const path='/api/internal/gallery/room-lifecycle', body='{"action":"tick"}'
const statuses=new Set(['held','not-opened','foreign-room-held','closed','close-reconcile','provider-policy-held','waiting','open-reconcile','room-open','room-held','reconcile','outside-opening','submitted','already-submitted'])
const sha=s=>createHash('sha256').update(s).digest('hex')
const mac=(key,parts)=>createHmac('sha256',Buffer.from(key,'hex')).update(parts.join('\n')).digest('hex')
const positive=v=>Number.isSafeInteger(v)&&v>0
const ref=v=>typeof v==='string'&&/^[\x21-\x7e]{1,256}$/.test(v)

export function lifecycleConfig(e){
  if(e.CS_GALLERY_QA_TICK_ENABLED!=='true'||e.GITHUB_REPOSITORY!=='truskoolcorp/cafe-sativa')return null
  const origin=e.CS_GALLERY_QA_TICK_ORIGIN, deployment=e.CS_GALLERY_QA_TICK_DEPLOYMENT_ID,
    commit=e.CS_GALLERY_QA_TICK_SITE_COMMIT, database=e.CS_GALLERY_QA_TICK_DATABASE_REF,
    occurrence=e.CS_GALLERY_QA_TICK_OCCURRENCE, worker=e.CS_GALLERY_QA_TICK_WORKER_VERSION,
    approval=e.CS_GALLERY_QA_TICK_APPROVAL_REF,key=e.CS_GALLERY_QA_TICK_KEY_HEX,
    protection=e.CS_GALLERY_QA_TICK_PROTECTION_SECRET,doors=Number(e.CS_GALLERY_QA_TICK_DOORS_MS)
  // Pin the immutable deployment, not a branch alias or public site.
  if(!/^https:\/\/virtual-cafe-sativa-[a-z0-9]+-glyph-protocol\.vercel\.app$/.test(origin??'')||
    !/^dpl_[A-Za-z0-9]+$/.test(deployment??'')||! /^[a-f0-9]{40}$/.test(commit??'')||e.GITHUB_SHA!==commit||
    !/^[a-z0-9]{20}$/.test(database??'')||database==='nwfxvhqbjtfvoopcadff'||
    !ref(worker)||!ref(approval)||! /^[a-f0-9]{64}$/.test(key??'')||!ref(protection)||protection===key)return null
  const m=/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-([0-9]{13})$/.exec(occurrence??'')
  const start=Number(m?.[2]),close=start+900000
  if(!m||!positive(start)||!positive(doors)||!positive(close)||doors>=start||start-doors>900000)return null
  return {url:origin+path,deployment,commit,database,occurrence,room:'cs-gallery-close-look-'+occurrence,worker,approval,key,protection,doors,start,close}
}

export async function protectedTick(c,{now=Date.now,nonce=()=>randomBytes(16).toString('hex'),send=fetch,timeout=()=>AbortSignal.timeout(65000),observeEvidence=()=>{}}={}){
  try{
    const ts=String(now()),n=nonce()
    if(!/^[0-9]{13}$/.test(ts)||! /^[a-f0-9]{32}$/.test(n))return 'transport-held'
    const signature=mac(c.key,['cs-gallery-lifecycle-v1','POST',c.url,c.deployment,c.commit,c.database,c.occurrence,c.room,c.worker,c.approval,ts,n,sha(body)])
    const response=await send(c.url,{method:'POST',redirect:'error',cache:'no-store',credentials:'omit',signal:timeout(),body,
      headers:{'Content-Type':'application/json','x-cs-gallery-time':ts,'x-cs-gallery-nonce':n,'x-cs-gallery-signature':signature,
        'x-vercel-protection-bypass':c.protection}})
    if(response.status!==200||response.redirected||response.url&&response.url!==c.url||response.headers.get('content-type')?.split(';')[0]!=='application/json')return 'transport-held'
    const header=response.headers.get('x-cs-gallery-response')??''
    if(!/^[0-9a-f]{64}$/.test(header))return 'transport-held'
    const r=response.body?.getReader();if(!r)return 'transport-held'
    let bytes=0,raw='';const decoder=new TextDecoder('utf-8',{fatal:true})
    try{for(;;){const {value,done}=await r.read();if(done)break;bytes+=value.length;if(bytes>1024){void r.cancel();return 'transport-held'}raw+=decoder.decode(value,{stream:true})}raw+=decoder.decode()}
    finally{r.releaseLock()}
    const expected=mac(c.key,['cs-gallery-lifecycle-response-v1',signature,sha(raw)])
    if(!timingSafeEqual(Buffer.from(header,'hex'),Buffer.from(expected,'hex')))return 'transport-held'
    const result=JSON.parse(raw)
    if(!result||!statuses.has(result.status))return 'transport-held'
    if(result.status==='closed'){
      if(Object.keys(result).length!==2||!Object.hasOwn(result,'ledgerEvidence'))return 'transport-held'
      const evidence=galleryClosedLedgerEvidence(result.ledgerEvidence)
      if(result.ledgerEvidence!==null&&!evidence)return 'transport-held'
      observeEvidence(evidence)
      return 'closed'
    }
    return Object.keys(result).length===1?result.status:'transport-held'
  }catch{return 'transport-held'}
}

// A new tick is a reconciliation check, never a client-side retry of a
// provider mutation. The server's durable claims arbitrate all contenders.
// Bound the caller to one occurrence and continue through close even if
// opening/dispatch was held. A successful receipt is not playback evidence.
export async function runLifecycle(c,{now=Date.now,wait=sleep,tick=()=>protectedTick(c),report=()=>{}}={}){
  const deadline=c.close+300000,first=now()
  if(!positive(first)||first<c.doors-600000||first>=deadline)return {result:'outside-run-window',dispatchObserved:false,closeObserved:false}
  let dispatchObserved=false,last='',seq=0
  // Clock jumps/slow providers cannot turn one run into unbounded polling.
  while(now()<deadline&&seq<330){
    const before=now()
    if(before<c.doors){await wait(Math.min(c.doors-before,10000));seq++;continue}
    const result=await tick();seq++
    if(result!==last){report({at:new Date(now()).toISOString(),status:result});last=result}
    if(result==='submitted'||result==='already-submitted')dispatchObserved=true
    if(result==='closed')return {result:now()>=c.close&&dispatchObserved?'dispatch-and-close-observed':'closed-with-incomplete-run',dispatchObserved,closeObserved:true}
    if(result==='not-opened'&&now()>=c.close)return {result:'not-opened',dispatchObserved,closeObserved:false}
    // Never conclude success when a request was held or an unverified room
    // remains. A fresh authenticated tick may reconcile, but cannot reissue.
    if(now()<deadline)await wait(Math.min(10000,deadline-now()))
  }
  return {result:'close-reconciliation-required',dispatchObserved,closeObserved:false}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const c=lifecycleConfig(process.env)
  if(!c){console.error('Protected Gallery caller configuration held');process.exitCode=1}
  else{
    try{
      let ledgerEvidenceObserved=false
      const result=await runLifecycle(c,{report:v=>console.log(JSON.stringify(v)),tick:()=>protectedTick(c,{observeEvidence:e=>{
        ledgerEvidenceObserved=!!e;console.log(JSON.stringify({ledgerEvidence:e}))
      }})})
      console.log(JSON.stringify({...result,ledgerEvidenceObserved,hostedPlaybackVerified:false}))
      if(result.result!=='dispatch-and-close-observed'||!ledgerEvidenceObserved)process.exitCode=1
    }
    catch{console.error('Protected Gallery caller reconciliation required');process.exitCode=1}
  }
}
