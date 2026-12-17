import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import type { GalleryBridgeConfig } from './gallery-close-look-bridge.ts'
import { CLOSE_LOOK_DURATION_MS } from './gallery-close-look.ts'
import { galleryClosedLedgerEvidence } from './gallery-close-look-close-evidence.ts'

export type GalleryRoomScope=Readonly<{approvalRef:string;occurrenceKey:string;roomId:string;databaseRef:string;deploymentId:string;
  siteCommit:string;workerVersion:string;agentName:string;agentDeployment:string}>
export const galleryRoomScope=(c:GalleryBridgeConfig,agentName:string,agentDeployment:string):GalleryRoomScope=>({
  approvalRef:c.approvalRef,occurrenceKey:c.occurrenceKey,roomId:c.roomId,databaseRef:c.approvedDatabaseRef,
  deploymentId:c.deploymentId,siteCommit:c.siteCommit,workerVersion:c.workerVersion,agentName,agentDeployment})
type State=Readonly<{doorsAtMs:number;startsAtMs:number;closesAtMs:number;canOpen:boolean;mustClose:boolean;
  policyVerified:boolean;claimRef:string|null;roomSid:string|null;closing:boolean;closed:boolean}>
type Room=Readonly<{name:string;sid:string;metadata:string}>
type Action='read'|'claim-open'|'record-open'|'claim-close'|'record-closed'
type Dependencies=Readonly<{
  now:()=>number
  readState:(action:Action,sid?:string)=>Promise<State|null>
  // Existing independent booking, artwork, canonical voice, and capacity
  // resolver. Never create an approval or reserve capacity here.
  approved:()=>Promise<boolean>
  listRooms:()=>Promise<readonly Room[]>
  createRoom:(metadata:string,emptyTimeout:number)=>Promise<Room>
  deleteRoom:()=>Promise<void>
  dispatchOpening:()=>Promise<string>
}>
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const SID=/^RM_[A-Za-z0-9_-]{1,125}$/
const instant=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0
const binding=(state:State,room:Room,scope:GalleryRoomScope)=>
  !!state.claimRef&&room.name===scope.roomId&&SID.test(room.sid)&&
  room.metadata==='cs-gallery-room-v1:'+state.claimRef&&(!state.roomSid||state.roomSid===room.sid)
function valid(state:State|null,scope:GalleryRoomScope):state is State{
  return !!state&&[state.doorsAtMs,state.startsAtMs,state.closesAtMs].every(instant)&&
    state.doorsAtMs<=state.startsAtMs&&state.startsAtMs-state.doorsAtMs<=900000&&
    state.closesAtMs-state.startsAtMs===CLOSE_LOOK_DURATION_MS&&scope.occurrenceKey.endsWith('-'+state.startsAtMs)&&
    [state.canOpen,state.mustClose,state.policyVerified,state.closing,state.closed].every(v=>typeof v==='boolean')&&
    (state.claimRef===null||UUID.test(state.claimRef))&&(state.roomSid===null||SID.test(state.roomSid))&&
    (!!state.claimRef||(!state.roomSid&&!state.closing&&!state.closed))&&(!state.closed||state.closing)
}
export async function galleryRoomIsAdmissible(scope:GalleryRoomScope,deps:Pick<Dependencies,'readState'|'listRooms'|'now'>){
  try{
    const a=await deps.readState('read'),n=deps.now()
    if(!valid(a,scope)||!a.policyVerified||a.mustClose||a.closing||a.closed||!a.roomSid||n<a.doorsAtMs||n>=a.closesAtMs)return false
    const rows=await deps.listRooms(),b=await deps.readState('read')
    return rows.length===1&&binding(a,rows[0],scope)&&valid(b,scope)&&b.policyVerified&&!b.mustClose&&!b.closing&&
      !b.closed&&b.roomSid===a.roomSid&&b.claimRef===a.claimRef&&deps.now()<b.closesAtMs
  }catch{return false}
}
// One occurrence, one named room, exactly one mutation claimant per phase.
// A provider timeout cannot release either claim. Later ticks only reconcile
// the exact tagged room (or absence); never retry a creation/deletion.
export async function tickGalleryRoomLifecycle(scope:GalleryRoomScope,deps:Dependencies){
  try{
    const a=await deps.readState('read')
    if(!valid(a,scope))return 'held'
    const rooms=async()=>{const rows=await deps.listRooms();if(!Array.isArray(rows)||rows.length>1)throw Error('ambiguous');return rows}
    if(a.mustClose||a.closing||a.closed||deps.now()>=a.closesAtMs){
      if(!a.claimRef)return 'not-opened'
      const before=await rooms()
      if(before.length===1&&!binding(a,before[0],scope))return 'foreign-room-held'
      if(a.closed)return before.length===0?'closed':'close-reconcile'
      if(!a.closing){
        const claim=await deps.readState('claim-close')
        if(!valid(claim,scope)||!claim.closing||claim.closed||claim.claimRef!==a.claimRef)return 'close-reconcile'
        // Recheck exact provider identity after the unique durable claim.
        const latest=await rooms()
        if(latest.length===1){if(!binding(claim,latest[0],scope))return 'foreign-room-held';await deps.deleteRoom()}
      }
      // A pending close never calls delete again, but may prove absence.
      if((await rooms()).length!==0||(await rooms()).length!==0)return 'close-reconcile'
      const done=await deps.readState('record-closed')
      return valid(done,scope)&&done.closed?'closed':'close-reconcile'
    }
    if(!a.policyVerified)return 'provider-policy-held'
    if(!await deps.approved())return 'held'
    if(!a.claimRef){
      if(!a.canOpen||deps.now()<a.doorsAtMs||deps.now()>=a.startsAtMs)return 'waiting'
      if((await rooms()).length!==0)return 'foreign-room-held'
      const claim=await deps.readState('claim-open')
      if(!valid(claim,scope)||!claim.claimRef||claim.roomSid||claim.closing||claim.mustClose||!claim.policyVerified)return 'open-reconcile'
      if(!await deps.approved()||deps.now()>=claim.startsAtMs||(await rooms()).length!==0)return 'open-reconcile'
      const gate=await deps.readState('read')
      if(!valid(gate,scope)||gate.claimRef!==claim.claimRef||gate.mustClose||gate.closing||gate.closed||!gate.policyVerified||deps.now()>=gate.startsAtMs)return 'open-reconcile'
      const result=await deps.createRoom('cs-gallery-room-v1:'+claim.claimRef,Math.ceil((claim.closesAtMs-deps.now())/1000)+30)
      if(!binding(claim,result,scope))return 'open-reconcile'
      const found=await rooms()
      if(found.length!==1||!binding(claim,found[0],scope)||found[0].sid!==result.sid)return 'open-reconcile'
      const saved=await deps.readState('record-open',result.sid)
      return valid(saved,scope)&&saved.roomSid===result.sid?'room-open':'open-reconcile'
    }
    if(!a.roomSid){
      // A previously ambiguous create can be independently reconciled, never recreated.
      const found=await rooms()
      if(found.length!==1||!binding(a,found[0],scope))return 'open-reconcile'
      const saved=await deps.readState('record-open',found[0].sid)
      return valid(saved,scope)&&saved.roomSid===found[0].sid?'room-open':'open-reconcile'
    }
    if(!await galleryRoomIsAdmissible(scope,deps))return 'room-held'
    if(deps.now()>=a.startsAtMs&&deps.now()<a.startsAtMs+120000)return await deps.dispatchOpening()
    return 'room-open'
  }catch{return 'reconcile'}
}

export const GALLERY_LIFECYCLE_PATH='/api/internal/gallery/room-lifecycle'
const LIFECYCLE_STATUS=new Set(['held','not-opened','foreign-room-held','closed','close-reconcile','provider-policy-held','waiting','open-reconcile','room-open','room-held','reconcile','outside-opening','submitted','already-submitted'])
// A deployment-protection response, proxy page, stale response or unrelated
// successful request must not count as a lifecycle receipt. Bind the small
// server result to the authenticated request signature, not just HTTP 200.
export function galleryLifecycleResponse(req:Request,key:string,status:string,evidence?:unknown){
  if(!LIFECYCLE_STATUS.has(status)||! /^[0-9a-f]{64}$/.test(key))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
  const requestSignature=req.headers.get('x-cs-gallery-signature')??''
  if(!/^[0-9a-f]{64}$/.test(requestSignature))return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
  const body=JSON.stringify(status==='closed'?{status,ledgerEvidence:galleryClosedLedgerEvidence(evidence)}:{status})
  const mac=createHmac('sha256',Buffer.from(key,'hex')).update(['cs-gallery-lifecycle-response-v1',requestSignature,createHash('sha256').update(body).digest('hex')].join('\n')).digest('hex')
  return new Response(body,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-cs-gallery-response':mac}})
}
export async function authenticateGalleryLifecycleTick(req:Request,c:GalleryBridgeConfig,key:string,now:()=>number){
  try{
    if(c.environment!=='preview'||!c.enabled||!/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(c.origin)||
      !/^[0-9a-f]{64}$/.test(key)||key===c.keyHex||req.method!=='POST'||req.url!==c.origin+GALLERY_LIFECYCLE_PATH||
      req.headers.get('content-type')!=='application/json')return false
    const ts=req.headers.get('x-cs-gallery-time')??'',nonce=req.headers.get('x-cs-gallery-nonce')??'',sig=req.headers.get('x-cs-gallery-signature')??''
    const fresh=()=>/^[0-9]{13}$/.test(ts)&&Number.isSafeInteger(now())&&Math.abs(now()-Number(ts))<=15000
    if(!fresh()||! /^[0-9a-f]{32}$/.test(nonce)||! /^[0-9a-f]{64}$/.test(sig))return false
    const reader=req.body?.getReader()
    if(!reader)return false
    let text='',size=0
    try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>64){void reader.cancel();return false}text+=Buffer.from(value).toString('utf8')}}
    finally{reader.releaseLock()}
    if(text!=='{"action":"tick"}'||!fresh())return false
    const signed=['cs-gallery-lifecycle-v1','POST',req.url,c.deploymentId,c.siteCommit,c.approvedDatabaseRef,
      c.occurrenceKey,c.roomId,c.workerVersion,c.approvalRef,ts,nonce,createHash('sha256').update(text).digest('hex')].join('\n')
    return timingSafeEqual(createHmac('sha256',Buffer.from(key,'hex')).update(signed).digest(),Buffer.from(sig,'hex'))
  }catch{return false}
}
