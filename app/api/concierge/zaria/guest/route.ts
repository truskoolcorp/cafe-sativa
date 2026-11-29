import {createClient} from '@/lib/supabase/server'
import {resolveHostInteraction} from '@/lib/events/host-interaction-authority'
import {guestIdentitySecret,guestRequestOriginAllowed,readGuestIdentity,issueGuestIdentity,guestCookieHeader} from '@/lib/gallery/zaria-guest-identity'
import {privateZariaConfig} from '@/lib/gallery/zaria-voice-v1'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const response=(body:unknown,status=200,cookie?:string)=>Response.json(body,{status,headers:{
 'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',...(cookie?{'Set-Cookie':cookie}:{})
}})

// Identity bootstrap only. No room, membership, conversation, quota or
// provider authorization is issued here. Keep disabled until client, text,
// voice bridge and guest capacity ledger integration are accepted.
export async function POST(req:Request) {
 if(!guestRequestOriginAllowed(req))return response({error:'Invalid origin'},403)
 const secret=guestIdentitySecret()
 if(!secret||!privateZariaConfig(req.url))return response({error:'Guest live voice is not available yet.'},404)
 try {
  const {data,error}=await createClient().auth.getUser()
  if(error&&error.name!=='AuthSessionMissingError')return response({error:'Chat identity is temporarily unavailable.'},503)
  if(data?.user)return response({error:'Use your existing chat identity.'},409)
  const decision=await resolveHostInteraction('zaria',false)
  if(!decision.allowed)return response({error:decision.message,code:decision.code,offerSignIn:decision.offerSignIn},decision.status)
  const now=Date.now()
  const current=readGuestIdentity(req,secret,now)
  if(current)return response({session_id:current.sessionId,expires_at:current.exp})
  const {identity,token}=issueGuestIdentity(secret,now)
  return response({session_id:identity.sessionId,expires_at:identity.exp},201,guestCookieHeader(token,identity.exp-now))
 }catch{return response({error:'Guest chat identity is temporarily unavailable.'},503)}
}
