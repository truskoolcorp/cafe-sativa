import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto'
import {UUID} from './zaria-voice-v1'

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
