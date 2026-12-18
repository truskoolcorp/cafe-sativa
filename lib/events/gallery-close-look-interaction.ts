import { createHash } from 'node:crypto'
import type { GalleryBridgeConfig } from './gallery-close-look-bridge.ts'
import { galleryPresentationState,validGalleryPresentationArtwork,type GalleryVerifiedDisplay } from './gallery-close-look-presentation.ts'

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const sha=/^[0-9a-f]{64}$/
const digest=(s:string)=>createHash('sha256').update(s,'utf8').digest('hex')
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:unknown,k:string[]):v is Record<string,unknown>=>object(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x))
const match=(v:unknown,re:RegExp):v is string=>typeof v==='string'&&re.test(v)
export type GalleryInteractionProof={identity:string;sid:string;role:'guest'|'moderator';roomSid:string;receiptId:string;
  startupRef:string;bindingSha256:string;participantSidSha256:string;trackSidSha256:string}
type Actor={account:string;session:string;expiry:number}
type Action='context'|'state'|'vote'|'question'|'handoff-read'|'handoff-ack'|'audio-ready'
type Deps={now:()=>number;verifyUser:(jwt:string)=>Promise<string|null>;
  access:(action:Action,actor:Actor,proof:GalleryInteractionProof|null,input:Record<string,unknown>)=>Promise<unknown>;
  verifyBinding:(actor:Actor,proof:GalleryInteractionProof)=>Promise<GalleryVerifiedDisplay|null>}
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}})
const reply=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'private, no-store'}})
const textOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=500&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v)

function proofOk(v:unknown):v is GalleryInteractionProof {
  return exact(v,['identity','sid','role','roomSid','receiptId','startupRef','bindingSha256','participantSidSha256','trackSidSha256'])&&
    match(v.identity,/^[A-Za-z0-9_-]{1,128}$/)&&match(v.sid,/^PA_[A-Za-z0-9_-]{1,125}$/)&&
    (v.role==='guest'||v.role==='moderator')&&match(v.roomSid,/^RM_[A-Za-z0-9_-]{1,125}$/)&&
    match(v.receiptId,/^[\x21-\x7e]{1,256}$/)&&match(v.startupRef,uuid)&&match(v.bindingSha256,sha)&&
    match(v.participantSidSha256,sha)&&match(v.trackSidSha256,sha)
}
const sameProof=(a:GalleryInteractionProof,b:unknown):b is GalleryInteractionProof=>
  proofOk(b)&&(Object.keys(a) as Array<keyof GalleryInteractionProof>).every(k=>a[k]===b[k])

export async function handleGalleryInteraction(req:Request,config:GalleryBridgeConfig,deps:Deps):Promise<Response>{
  try{
    if(config.environment!=='preview'||!config.enabled||req.method!=='POST'||req.url!==config.origin+'/api/internal/gallery/audience-interaction'||
      req.headers.get('origin')!==config.origin||req.headers.get('content-type')?.split(';')[0]!=='application/json')return held()
    const bearer=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)
    if(!bearer||bearer[1].length>8192)return held()
    const account=await deps.verifyUser(bearer[1]);if(!match(account,uuid))return held()
    const claims=JSON.parse(Buffer.from(bearer[1].split('.')[1],'base64url').toString('utf8'))
    const expiry=claims.exp*1000,session=claims.session_id
    if(claims.sub!==account||claims.role!=='authenticated'||claims.aud!=='authenticated'||claims.iss!==config.databaseUrl+'/auth/v1'||
      !match(session,uuid)||!Number.isSafeInteger(claims.exp)||!Number.isSafeInteger(expiry)||expiry<=deps.now())return held()
    const reader=req.body?.getReader();if(!reader)return held()
    const decoder=new TextDecoder('utf-8',{fatal:true});let raw='',size=0
    try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>4096){await reader.cancel();return held()}
      raw+=decoder.decode(value,{stream:true})}raw+=decoder.decode()}finally{reader.releaseLock()}
    const body:unknown=JSON.parse(raw);if(!object(body))return held()
    const action=body.action
    if(action==='vote'){if(!exact(body,['action','round','choice'])||!['first','second'].includes(String(body.round))||
      !['saxophone','sunset','something-else'].includes(String(body.choice))||typeof body.choice!=='string'||typeof body.round!=='string')return held()}
    else if(action==='question'){if(!exact(body,['action','text'])||!textOk(body.text))return held()}
    else if(action==='handoff-ack'){if(!exact(body,['action','ref','sha'])||!match(body.ref,uuid)||!match(body.sha,sha))return held()}
    else if(action==='audio-ready'){if(!exact(body,['action','participantSha256','trackSha256'])||!match(body.participantSha256,sha)||!match(body.trackSha256,sha))return held()}
    else if((action!=='state'&&action!=='handoff-read')||!exact(body,['action']))return held()
    const actor={account,session,expiry}, proof=await deps.access('context',actor,null,{})
    if(!proofOk(proof)||((action==='vote'||action==='question'||action==='audio-ready')&&proof.role!=='guest')||
      (action==='audio-ready'&&(body.participantSha256!==proof.participantSidSha256||body.trackSha256!==proof.trackSidSha256))||
      ((action==='handoff-read'||action==='handoff-ack')&&proof.role!=='moderator'))return held()
    const artwork=await deps.verifyBinding(actor,proof)
    if(!validGalleryPresentationArtwork(artwork)||expiry<=deps.now())return held()
    const result=await deps.access(action,actor,proof,body)
    // The database gates the operation at its own clock. A response that
    // crosses JWT expiry is held too; a write may already have committed and
    // must not be automatically resubmitted by the client.
    if(expiry<=deps.now())return held()
    if(action==='state'){
      const presentation=galleryPresentationState(result,proof.role,artwork)
      // The sealed provider SID digests authorize only this host publication.
      // No raw provider identity, dispatch or startup receipt leaves the server.
      return presentation?reply({...presentation,audioBinding:{participantSha256:proof.participantSidSha256,trackSha256:proof.trackSidSha256}}):held()
    }
    if(action==='handoff-read'){
      if(!Array.isArray(result)||result.length>500||!result.every(q=>exact(q,['ref','sha','text','acknowledged'])&&match(q.ref,uuid)&&
        match(q.sha,sha)&&textOk(q.text)&&digest(q.text)===q.sha&&typeof q.acknowledged==='boolean'))return held()
      // Private text must not cross a revocation, session replacement or
      // changed room incarnation while the read is outstanding. Recheck auth,
      // the exact current context and independent provider binding *after*
      // reading the rows, then re-read the DB context after provider I/O.
      // No second handoff read or mutation is performed.
      if(await deps.verifyUser(bearer[1])!==account||expiry<=deps.now())return held()
      const current=await deps.access('context',actor,null,{})
      if(!sameProof(proof,current))return held()
      const currentArtwork=await deps.verifyBinding(actor,current)
      if(!validGalleryPresentationArtwork(currentArtwork)||currentArtwork.sha256!==artwork.sha256||
        expiry<=deps.now()||!sameProof(proof,await deps.access('context',actor,null,{}))||expiry<=deps.now())return held()
      return reply({handoffs:result})
    }
    if(action==='audio-ready')return exact(result,['status'])&&result.status==='observed'?reply(result):held()
    return exact(result,['status'])&&typeof result.status==='string'&&
      (action==='handoff-ack'?['acknowledged','already-acknowledged']:['accepted','already-recorded','conflict','closed','invalid']).includes(result.status)?reply(result):held()
  }catch{return held()}
}
