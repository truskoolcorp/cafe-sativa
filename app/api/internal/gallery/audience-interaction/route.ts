import { createClient } from '@supabase/supabase-js'
import { AgentDispatchClient, RoomServiceClient } from 'livekit-server-sdk'
import { handleGalleryInteraction } from '@/lib/events/gallery-close-look-interaction'
import { galleryRuntimeSourceReaders, readGalleryRuntimeConfig } from '@/lib/events/gallery-close-look-runtime'
import { readGalleryAudiencePublicConfig } from '@/lib/events/gallery-close-look-viewer'
import { galleryRoomScope, galleryRoomIsAdmissible } from '@/lib/events/gallery-close-look-lifecycle'
import { readGalleryWorkerSpeechBinding } from '@/lib/events/gallery-close-look-worker-startup'
import { galleryPresentationArtwork } from '@/lib/events/gallery-close-look-presentation'
import { galleryProviderRosterMatches } from '@/lib/events/gallery-close-look-provider-roster'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'private, no-store'}})
// Only the isolated, exact-preview audience surface can use this route.
export async function POST(req:Request){
  try{
    const t=readGalleryRuntimeConfig(process.env)
    if(!t||process.env.CS_GALLERY_QA_INTERACTION_ENABLED!=='true'||process.env.CS_GALLERY_QA_LIFECYCLE_ENABLED!=='true')return held()
    const c=t.config,pub=readGalleryAudiencePublicConfig(process.env,c.origin)
    if(!pub||req.url!==c.origin+'/api/internal/gallery/audience-interaction')return held()
    const options={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}}
    const db=createClient(c.databaseUrl,t.dbKey,options),auth=createClient(c.databaseUrl,pub.anonKey,options)
    const host=t.lkUrl.replace(/^wss:/,'https:')
    const room=new RoomServiceClient(host,t.lkKey,t.lkSecret),dispatch=new AgentDispatchClient(host,t.lkKey,t.lkSecret)
    const scope=galleryRoomScope(c,t.agentName,t.agentDeployment),readers=galleryRuntimeSourceReaders(c,t.agentName,t.agentDeployment,db)
    const admissible=()=>galleryRoomIsAdmissible(scope,{now:Date.now,listRooms:()=>room.listRooms([c.roomId]),readState:async(action,sid)=>{
      const {data,error}=await db.rpc('cs_gallery_runtime_room_lifecycle_access',{p_scope:scope,p_action:action,p_room_sid:sid??null});return error?null:data}})
    const readApproval=async()=>await admissible()?readers.readApproval():null
    return await handleGalleryInteraction(req,c,{
      now:Date.now,verifyUser:async jwt=>{const {data,error}=await auth.auth.getUser(jwt);return error?null:data.user?.id??null},
      access:async(action,actor,proof,input)=>{const {data,error}=await db.rpc('cs_gallery_runtime_interaction_access',{
        p_scope:scope,p_action:action,p_account:actor.account,p_session:actor.session,p_jwt_exp_ms:actor.expiry,p_proof:proof,p_input:input});return error?null:data},
      verifyBinding:async(actor,p)=>{
        if(!await admissible())return null
        const rows=await dispatch.listDispatch(c.roomId)
        if(rows.length!==1||rows[0].id!==p.receiptId||rows[0].state?.jobs.length!==1)return null
        const j=rows[0].state.jobs[0],identity=j.state?.participantIdentity
        if(!identity||j.room?.sid!==p.roomSid)return null
        const participants=await room.listParticipants(c.roomId)
        const hostRows=participants.filter(x=>x.identity===identity),viewerRows=participants.filter(x=>x.identity===p.identity)
        if(hostRows.length!==1||hostRows[0].tracks.length!==1||viewerRows.length!==1||viewerRows[0].sid!==p.sid||
          viewerRows[0].state!==2||viewerRows[0].permission?.canSubscribe!==true||viewerRows[0].permission.canPublish!==false||
          viewerRows[0].permission.canPublishData!==false||viewerRows[0].tracks.length!==0)return null
        const bound=await readGalleryWorkerSpeechBinding({...c,agentName:t.agentName,agentDeployment:t.agentDeployment},
          {jobId:j.id,startupRef:p.startupRef,participantSid:hostRows[0].sid,trackSid:hostRows[0].tracks[0].sid},
          {db,now:Date.now,readApproval,readApprovedDisplay:readers.readApprovedDisplay,readCanonicalVoice:readers.readCanonicalVoice,
            roomService:room,dispatchService:dispatch,readAdmissions:readers.readAdmissions,readCapacity:readers.readCapacity})
        if(!bound||!bound.ready()||bound.receiptId!==p.receiptId||bound.worker.bindingSha256!==p.bindingSha256||
          bound.worker.participantSidSha256!==p.participantSidSha256||bound.worker.trackSidSha256!==p.trackSidSha256)return null
        const same=(v:{accountRef:string;sessionRef:string})=>v.accountRef===actor.account&&v.sessionRef===actor.session
        if(p.role==='guest'?!bound.guests.some(same):!same(bound.moderator))return null
        // After the room/approval recheck, independently verify the entire
        // roster against the admissions-bound observation, including the one
        // exact unmuted host track. Checking only the requesting viewer could
        // authorize a mutation after the host or another attendee disappeared.
        if(bound.providerRoster.get(p.identity)!==p.sid||!bound.ready()||!await admissible())return null
        const latest=await room.listParticipants(c.roomId)
        return galleryProviderRosterMatches(latest,bound.providerRoster,{identity,sid:hostRows[0].sid,trackSid:hostRows[0].tracks[0].sid})&&bound.ready()?
          galleryPresentationArtwork(bound.approval):null
      }
    })
  }catch{return held()}
}
