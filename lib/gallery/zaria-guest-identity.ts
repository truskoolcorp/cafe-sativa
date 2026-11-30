import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto'
import {UUID,ROOM,VERSION,PRODUCTION_AUDIENCE,TTL_MS} from './zaria-voice-v1'
import type {Grant} from './zaria-voice-v1'
import {galleryWorkSlug} from './zaria'

// Separate from member grants: never turn a caller-supplied text session ID
// into an authenticated identity. Cookie issuance/ledger wiring are separate
// release gates. Only the production origin may opt into this guest pilot.
export const GUEST_COOKIE='__Host-cs-zaria-guest'
export const GUEST_TTL_MS=15*60_000
const PURPOSE='zaria-ephemeral-guest-v1'
type GuestIdentity={purpose:typeof PURPOSE;host:'zaria';scope:'www.cafe-sativa.com';sessionId:string;iat:number;exp:number}

export function guestIdentitySecret(env:NodeJS.ProcessEnv=process.env):string|null {
 const key=env.CS_ZARIA_GUEST_IDENTITY_SECRET
 if(env.VERCEL_ENV!=='production'||env.CS_ZARIA_GUEST_VOICE_ENABLED!=='true'||
    env.CS_HOST_EVENT_ACCESS_ENABLED!=='true'||!key||key.length<32||
    [env.CS_ZARIA_PRODUCTION_BRIDGE_SECRET,env.CS_ZARIA_PREVIEW_BRIDGE_SECRET,env.CS_LIVEKIT_BRIDGE_SECRET].includes(key))return null
 return key
}

function mac(value:string,secret:string) {
 return createHmac('sha256',secret).update(PURPOSE+'\0'+value).digest()
}
export function issueGuestIdentity(secret:string,now=Date.now()) {
 if(secret.length<32||!Number.isSafeInteger(now))throw new Error('Guest identity unavailable')
 const identity:GuestIdentity={purpose:PURPOSE,host:'zaria',scope:'www.cafe-sativa.com',sessionId:randomUUID(),iat:now,exp:now+GUEST_TTL_MS}
 const payload=Buffer.from(JSON.stringify(identity)).toString('base64url')
 return {identity,token:payload+'.'+mac(payload,secret).toString('base64url')}
}
export function verifyGuestIdentity(token:string,secret:string,now=Date.now()):GuestIdentity|null {
 try {
  if(secret.length<32||!Number.isSafeInteger(now)||token.length>1024||!/^[\w-]+\.[\w-]+$/.test(token))return null
  const [payload,sig]=token.split('.')
  const actual=Buffer.from(sig,'base64url'),expected=mac(payload,secret)
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null
  const v=JSON.parse(Buffer.from(payload,'base64url').toString())
  if(v.purpose!==PURPOSE||v.host!=='zaria'||v.scope!=='www.cafe-sativa.com'||typeof v.sessionId!=='string'||!UUID.test(v.sessionId)||
     !Number.isSafeInteger(v.iat)||!Number.isSafeInteger(v.exp)||v.iat>now||v.exp<=now||v.exp-v.iat!==GUEST_TTL_MS)return null
  return v
 }catch{return null}
}
export function guestCookieHeader(token:string,remainingMs:number) {
 if(!/^[\w-]+\.[\w-]+$/.test(token)||!Number.isFinite(remainingMs)||remainingMs<0||remainingMs>GUEST_TTL_MS)throw new Error('Invalid guest cookie')
 return GUEST_COOKIE+'='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+Math.floor(remainingMs/1000)
}

/** Exact production origin; reject ambiguous duplicate cookie names. */
export function guestRequestOriginAllowed(req:Request) {
 try {
  return new URL(req.url).origin==='https://www.cafe-sativa.com' &&
    req.headers.get('origin')==='https://www.cafe-sativa.com'
 }catch{return false}
}
export function readGuestIdentity(req:Request,secret:string,now=Date.now()):GuestIdentity|null {
 const cookie=req.headers.get('cookie')??''
 if(cookie.length>16384)return null
 const tokens=cookie.split(';').map(part=>part.trim()).filter(part=>part.startsWith(GUEST_COOKIE+'='))
 if(tokens.length!==1)return null
 return verifyGuestIdentity(tokens[0].slice(GUEST_COOKIE.length+1),secret,now)
}

/**
 * Derive a server-only database owner UUID from the verified browser identity.
 * Never use or expose this as a browser session_id: legacy text endpoints accept
 * caller-supplied session IDs. The public bootstrap ID must not be sufficient to
 * address guest voice/text history, even after a feature rollback.
 */
export function guestConversationOwner(identity:GuestIdentity,secret:string):string {
 if(secret.length<32||identity.purpose!==PURPOSE||identity.host!=='zaria'||
    identity.scope!=='www.cafe-sativa.com'||!UUID.test(identity.sessionId))throw new Error('Invalid guest owner')
 const bytes=createHmac('sha256',secret).update('zaria-guest-conversation-owner-v1\0'+identity.sessionId).digest().subarray(0,16)
 // RFC 9562 custom UUIDv8, with RFC variant; not an account ID.
 bytes[6]=(bytes[6]&0x0f)|0x80
 bytes[8]=(bytes[8]&0x3f)|0x80
 const hex=bytes.toString('hex')
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20)
}

/** Resolve only the cookie-bound guest on the canonical same-origin POST.
 * Reject a caller-provided ID that does not match the signed bootstrap.
 */
export function resolveGuestConversationOwner(req:Request,sessionId:unknown,secret:string,now=Date.now()):string|null {
 if(!guestRequestOriginAllowed(req))return null
 const identity=readGuestIdentity(req,secret,now)
 if(!identity||sessionId!==identity.sessionId)return null
 return guestConversationOwner(identity,secret)
}


// Separate guest bearer purpose: cannot be accepted by verifyZariaGrant or
// reused as a browser identity cookie. The existing worker transports it as
// opaque memoryGrant; the bridge must explicitly validate guest capacity.
const GUEST_GRANT_PURPOSE='zaria-guest-voice-grant-v1'
export type GuestVoiceGrant=Omit<Grant,'userId'|'audience'> & {
 purpose:typeof GUEST_GRANT_PURPOSE; audience:typeof PRODUCTION_AUDIENCE; ownerId:string
}
const OWNER_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
function guestGrantMac(payload:string,secret:string) {
 return createHmac('sha256',secret).update(GUEST_GRANT_PURPOSE+'\0'+payload).digest()
}
/** Extra fail-closed switch: do not issue or accept guest rooms when only
 * the identity/text bootstrap is enabled. */
export function guestVoiceGrantSecret(env:NodeJS.ProcessEnv=process.env):string|null {
 return env.CS_ZARIA_GUEST_ROOM_ADMISSION==='true'?guestIdentitySecret(env):null
}
export function issueGuestVoiceGrant(identity:GuestIdentity,secret:string,
 input:{room:string;participantIdentity:string;conversationId:string;nonce:string;galleryWork:string|null},
 now=Date.now()) {
 if(!Number.isSafeInteger(now)||identity.iat>now||identity.exp<=now||
   !ROOM.test(input.room)||![input.participantIdentity,input.conversationId,input.nonce].every(v=>UUID.test(v))||
   !(input.galleryWork===null||galleryWorkSlug(input.galleryWork)===input.galleryWork))throw new Error('Invalid guest voice grant')
 const grant:GuestVoiceGrant={...input,purpose:GUEST_GRANT_PURPOSE,version:VERSION,audience:PRODUCTION_AUDIENCE,
   host:'zaria',scope:'www.cafe-sativa.com',ownerId:guestConversationOwner(identity,secret),iat:now,
   exp:Math.min(identity.exp,now+TTL_MS)}
 const payload=Buffer.from(JSON.stringify(grant)).toString('base64url')
 return {grant,token:payload+'.'+guestGrantMac(payload,secret).toString('base64url')}
}
export function verifyGuestVoiceGrant(token:string,secret:string,scope:string,audience:string,now=Date.now()):GuestVoiceGrant|null {
 try {
  if(secret.length<32||scope!=='www.cafe-sativa.com'||audience!==PRODUCTION_AUDIENCE||
     !Number.isSafeInteger(now)||token.length>2048||!/^\w[\w-]*\.[\w-]+$/.test(token))return null
  const [payload,sig]=token.split('.')
  const actual=Buffer.from(sig,'base64url'),expected=guestGrantMac(payload,secret)
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return null
  const v=JSON.parse(Buffer.from(payload,'base64url').toString())
  if(v.purpose!==GUEST_GRANT_PURPOSE||v.version!==VERSION||v.audience!==audience||v.host!=='zaria'||v.scope!==scope||
     'userId' in v||typeof v.ownerId!=='string'||!OWNER_UUID.test(v.ownerId)||typeof v.room!=='string'||!ROOM.test(v.room)||
     ![v.participantIdentity,v.conversationId,v.nonce].every(x=>typeof x==='string'&&UUID.test(x))||
     !Number.isSafeInteger(v.iat)||!Number.isSafeInteger(v.exp)||v.iat>now||v.exp<=now||
     v.exp-v.iat>TTL_MS||!(v.galleryWork===null||galleryWorkSlug(v.galleryWork)===v.galleryWork))return null
  return v
 }catch{return null}
}
