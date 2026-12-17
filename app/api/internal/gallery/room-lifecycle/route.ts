import { createClient } from '@supabase/supabase-js'
import { AgentDispatchClient, RoomServiceClient } from 'livekit-server-sdk'
import { authenticateGalleryLifecycleTick, galleryLifecycleResponse, galleryRoomScope, galleryRoomIsAdmissible, tickGalleryRoomLifecycle } from '@/lib/events/gallery-close-look-lifecycle'
import { galleryRuntimeSourceReaders, readGalleryRuntimeConfig } from '@/lib/events/gallery-close-look-runtime'
import { resolveProtectedGalleryCloseLookBooking } from '@/lib/events/gallery-close-look-protected-booking'
import { galleryVoiceOccurrence } from '@/lib/events/gallery-close-look-dispatch'
import { runProtectedGalleryOpening } from '@/lib/events/gallery-close-look-opening'
import { readProtectedGalleryRoomReadiness } from '@/lib/events/gallery-close-look-roster'

export const runtime='nodejs'
export const dynamic='force-dynamic'
export const maxDuration=60
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
export async function POST(req:Request){
  try{
    const t=readGalleryRuntimeConfig(process.env),key=process.env.CS_GALLERY_QA_LIFECYCLE_KEY_HEX??''
    if(!t||process.env.CS_GALLERY_QA_LIFECYCLE_ENABLED!=='true'||!await authenticateGalleryLifecycleTick(req,t.config,key,Date.now))return held()
    const c=t.config,db=createClient(c.databaseUrl,t.dbKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
    const host=t.lkUrl.replace(/^wss:/,'https:'),opts={failover:false,requestTimeout:8}
    const provider=new RoomServiceClient(host,t.lkKey,t.lkSecret,opts),dispatch=new AgentDispatchClient(host,t.lkKey,t.lkSecret,opts)
    const scope=galleryRoomScope(c,t.agentName,t.agentDeployment),readers=galleryRuntimeSourceReaders(c,t.agentName,t.agentDeployment,db)
    const readState=async(action:string,sid?:string)=>{const {data,error}=await db.rpc('cs_gallery_runtime_room_lifecycle_access',{p_scope:scope,p_action:action,p_room_sid:sid??null});return error?null:data}
    const listRooms=()=>provider.listRooms([c.roomId]),gate={readState,listRooms,now:Date.now}
    const current=async()=>{
      const a=await readers.readApproval(),b=await resolveProtectedGalleryCloseLookBooking(c,a,{db,...readers}),capacity=await readers.readCapacity(c.occurrenceKey)
      if(!a||!b||galleryVoiceOccurrence(b)?.key!==c.occurrenceKey||a.unattendedQuestionPolicy!=='canonical-facts-v1'||!capacity||
        capacity.occurrenceKey!==c.occurrenceKey||capacity.workerVersion!==c.workerVersion||typeof capacity.reservationRef!=='string'||!capacity.reservationRef.trim()||
        !Number.isSafeInteger(capacity.reservedUntilMs)||capacity.reservedUntilMs<=a.closesAtMs||capacity.withinExistingAllowance!==true||capacity.noAdditionalSpend!==true)return null
      return {a,b}
    }
    const result=await tickGalleryRoomLifecycle(scope,{...gate,approved:async()=>!!await current(),
      createRoom:(metadata,timeout)=>provider.createRoom({name:c.roomId,metadata,emptyTimeout:timeout,departureTimeout:timeout,maxParticipants:4}),
      deleteRoom:async()=>{await provider.deleteRoom(c.roomId)},
      dispatchOpening:()=>runProtectedGalleryOpening(c,{db,...readers,now:Date.now,
        readReadiness:async occurrence=>{
          if(occurrence.key!==c.occurrenceKey||occurrence.room!==c.roomId||!await galleryRoomIsAdmissible(scope,gate))return null
          const latest=await current()
          return latest?readProtectedGalleryRoomReadiness(latest.b,latest.a,{roomService:provider,...readers,now:Date.now}):null
        },worker:{dispatch:async occurrence=>{
          const withinOpening=()=>Date.now()>=occurrence.startsAtMs&&Date.now()<occurrence.startsAtMs+120000
          if(occurrence.key!==c.occurrenceKey||occurrence.room!==c.roomId||!withinOpening()||!await galleryRoomIsAdmissible(scope,gate)||
            (await dispatch.listDispatch(c.roomId)).length!==0||!await current()||!await galleryRoomIsAdmissible(scope,gate)||!withinOpening())throw Error('Gallery dispatch held')
          const receipt=await dispatch.createDispatch(c.roomId,t.agentName,{deployment:t.agentDeployment,restartPolicy:1})
          const matches=(r:typeof receipt)=>!!r.id&&r.room===c.roomId&&r.agentName===t.agentName&&r.deployment===t.agentDeployment&&r.restartPolicy===1
          const found=await dispatch.listDispatch(c.roomId)
          if(!matches(receipt)||found.length!==1||!matches(found[0])||found[0].id!==receipt.id)throw Error('Gallery dispatch reconciliation required')
          return {receiptId:receipt.id}
        }}})
    })
    // Closure is independently observed by the lifecycle gate. A failed
    // ledger read must not erase that fact or look like zero participation.
    let evidence:unknown=null
    if(result==='closed')try{
      const {data,error}=await db.rpc('cs_read_gallery_closed_ledger_evidence',{p_scope:scope})
      if(!error)evidence=data
    }catch{/* explicitly unavailable */}
    return galleryLifecycleResponse(req,key,result,evidence)
  }catch{return held()}
}
