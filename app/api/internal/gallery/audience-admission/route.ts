import { createClient } from '@supabase/supabase-js'
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk'
import { handleGalleryAudienceAdmission } from '@/lib/events/gallery-close-look-admission'
import { galleryRuntimeSourceReaders, readGalleryRuntimeConfig } from '@/lib/events/gallery-close-look-runtime'
import { resolveProtectedGalleryCloseLookBooking } from '@/lib/events/gallery-close-look-protected-booking'
import { galleryVoiceOccurrence } from '@/lib/events/gallery-close-look-dispatch'

import { galleryRoomScope, galleryRoomIsAdmissible } from '@/lib/events/gallery-close-look-lifecycle'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
export async function POST(req:Request){
  try{
    const t=readGalleryRuntimeConfig(process.env),anon=process.env.CS_GALLERY_QA_ANON_KEY
    if(!t||process.env.CS_GALLERY_QA_ADMISSION_ENABLED!=='true'||process.env.CS_GALLERY_QA_LIFECYCLE_ENABLED!=='true'||!anon||anon===t.dbKey||req.url!==t.config.origin+'/api/internal/gallery/audience-admission')return held()
    const c=t.config,options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
    const db=createClient(c.databaseUrl,t.dbKey,options),auth=createClient(c.databaseUrl,anon,options)
    const provider=new RoomServiceClient(t.lkUrl.replace(/^wss:/,'https:'),t.lkKey,t.lkSecret)
    const readers=galleryRuntimeSourceReaders(c,t.agentName,t.agentDeployment,db)
    const scope=galleryRoomScope(c,t.agentName,t.agentDeployment)
    const admissible=()=>galleryRoomIsAdmissible(scope,{now:Date.now,listRooms:()=>provider.listRooms([c.roomId]),readState:async(action,sid)=>{const {data,error}=await db.rpc('cs_gallery_runtime_room_lifecycle_access',{p_scope:scope,p_action:action,p_room_sid:sid??null});return error?null:data}})
    return await handleGalleryAudienceAdmission(req,c,{
      now:Date.now,
      verifyUser:async(jwt)=>{const {data,error}=await auth.auth.getUser(jwt);return error?null:data.user?.id??null},
      booking:async()=>{
        if(!await admissible())return null
        const a=await readers.readApproval()
        const b=await resolveProtectedGalleryCloseLookBooking(c,a,{db,readApprovedDisplay:readers.readApprovedDisplay,readCanonicalVoice:readers.readCanonicalVoice})
        const capacity=await readers.readCapacity(c.occurrenceKey)
        if(!a||!b||galleryVoiceOccurrence(b)?.key!==c.occurrenceKey||!capacity||
          capacity.occurrenceKey!==c.occurrenceKey||capacity.workerVersion!==c.workerVersion||
          typeof capacity.reservationRef!=='string'||!capacity.reservationRef.trim()||
          !Number.isSafeInteger(capacity.reservedUntilMs)||capacity.reservedUntilMs<=a.closesAtMs||
          capacity.withinExistingAllowance!==true||capacity.noAdditionalSpend!==true)return null
        return {doorsAtMs:a.doorsAtMs,closesAtMs:a.closesAtMs}
      },
      admission:async(action,account,session,jwtExpiryMs,sid)=>{
        const {data,error}=await db.rpc('cs_gallery_runtime_lifecycle_admission_access',{p_scope:scope,p_action:action,
          p_account:account,p_session:session,p_jwt_exp_ms:jwtExpiryMs,p_provider_sid:sid??null})
        return error?null:data
      },
      roomExists:admissible,
      participants:()=>provider.listParticipants(c.roomId),
      mint:async(identity,ttl)=>{
        const token=new AccessToken(t.lkKey,t.lkSecret,{identity,ttl})
        token.addGrant({roomJoin:true,room:c.roomId,canSubscribe:true,canPublish:false,canPublishData:false})
        return token.toJwt()
      }
    })
  }catch{return held()}
}
