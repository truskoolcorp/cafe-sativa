import { createClient } from '@supabase/supabase-js'
import { AgentDispatchClient, RoomServiceClient } from 'livekit-server-sdk'
import { handleGallerySpeechBridge } from '@/lib/events/gallery-close-look-bridge'
import { galleryRuntimeSourceReaders, readGalleryRuntimeConfig } from '@/lib/events/gallery-close-look-runtime'

import { galleryRoomScope, galleryRoomIsAdmissible } from '@/lib/events/gallery-close-look-lifecycle'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})

// Vercel Preview protection stays in force. No route action provisions a
// grant, token, room, dispatch, capacity reservation or production credential.
// The existing bridge authenticates the full request before querying sources.
export async function POST(req:Request) {
  try {
    const target=readGalleryRuntimeConfig(process.env)
    if(!target||process.env.CS_GALLERY_QA_LIFECYCLE_ENABLED!=='true'||req.url!==target.config.origin+'/api/internal/gallery/voice-speech')return held()
    const db=createClient(target.config.databaseUrl,target.dbKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}})
    // SDK constructors and List* readback: official LiveKit server SDK docs.
    const host=target.lkUrl.replace(/^wss:/,'https:')
    const room=new RoomServiceClient(host,target.lkKey,target.lkSecret)
    const dispatch=new AgentDispatchClient(host,target.lkKey,target.lkSecret)
    const readers=galleryRuntimeSourceReaders(target.config,target.agentName,target.agentDeployment,db)
    const scope=galleryRoomScope(target.config,target.agentName,target.agentDeployment)
    const admissible=()=>galleryRoomIsAdmissible(scope,{now:Date.now,listRooms:()=>room.listRooms([target.config.roomId]),readState:async(action,sid)=>{const {data,error}=await db.rpc('cs_gallery_runtime_room_lifecycle_access',{p_scope:scope,p_action:action,p_room_sid:sid??null});return error?null:data}})
    return await handleGallerySpeechBridge(req,target.config,{
      db,now:Date.now,readApproval:async()=>await admissible()?readers.readApproval():null,readApprovedDisplay:readers.readApprovedDisplay,
      readCanonicalVoice:readers.readCanonicalVoice,startup:{
        agentName:target.agentName,agentDeployment:target.agentDeployment,
        roomService:{listParticipants:roomId=>room.listParticipants(roomId)},
        dispatchService:{listDispatch:roomId=>dispatch.listDispatch(roomId)},
        readAdmissions:readers.readAdmissions,readCapacity:readers.readCapacity
      }
    })
  }catch{return held()}
}
