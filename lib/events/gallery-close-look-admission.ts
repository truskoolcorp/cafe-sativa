import type { GalleryBridgeConfig } from './gallery-close-look-bridge.ts'

type Admission = { identity:string; claimedAtMs:number|null; expiresAtMs:number|null; authorizedUntilMs:number }
type Participant = { identity:string; sid:string; state:number; permission?:{canSubscribe:boolean;canPublish:boolean;canPublishData:boolean}; tracks?:readonly unknown[] }
type Dependencies = {
  now:()=>number
  verifyUser:(jwt:string)=>Promise<string|null>
  booking:()=>Promise<{doorsAtMs:number;closesAtMs:number}|null>
  admission:(action:'read'|'claim'|'confirm',account:string,session:string,jwtExpiryMs:number,sid?:string)=>Promise<Admission|null>
  roomExists:()=>Promise<boolean>
  participants:()=>Promise<readonly Participant[]>
  mint:(identity:string,ttlSeconds:number)=>Promise<string>
}
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const held=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
const reply=(data:unknown)=>Response.json(data,{headers:{'Cache-Control':'no-store'}})
const validIdentity=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)
const validSid=(v:unknown):v is string=>typeof v==='string'&&/^PA_[a-zA-Z0-9_-]{1,125}$/.test(v)
const safeTime=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0

// Browser input can request admission or confirm attendance, never select its
// occurrence, identity, role, session, provider SID or authorization window.
export async function handleGalleryAudienceAdmission(req:Request,config:GalleryBridgeConfig,deps:Dependencies):Promise<Response> {
  try {
    if(config.environment!=='preview'||!config.enabled||req.method!=='POST'||
      req.url!==config.origin+'/api/internal/gallery/audience-admission'||req.headers.get('origin')!==config.origin||
      req.headers.get('content-type')?.split(';')[0]!=='application/json')return held()
    const bearer=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/)
    if(!bearer||bearer[1].length>8192)return held()
    // Network verification against the isolated auth server precedes use of
    // the signed JWT claims; a decoded token alone never establishes a session.
    const account=await deps.verifyUser(bearer[1])
    if(!account||!uuid.test(account))return held()
    const claims=JSON.parse(Buffer.from(bearer[1].split('.')[1],'base64url').toString('utf8'))
    const expiry=claims.exp*1000,session=claims.session_id
    if(claims.sub!==account||claims.role!=='authenticated'||claims.aud!=='authenticated'||
      claims.iss!==config.databaseUrl+'/auth/v1'||typeof session!=='string'||!uuid.test(session)||
      !Number.isSafeInteger(claims.exp)||!safeTime(expiry)||expiry<=deps.now())return held()
    const reader=req.body?.getReader()
    if(!reader)return held()
    let raw='',size=0
    const decoder=new TextDecoder('utf-8',{fatal:true})
    try{
      for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>512){await reader.cancel();return held()}raw+=decoder.decode(value,{stream:true})}
      raw+=decoder.decode()
    }finally{reader.releaseLock()}
    const body=JSON.parse(raw)
    if(!body||Object.keys(body).length!==1||!['join','confirm'].includes(body.action))return held()
    const currentBooking=async()=>{
      const b=await deps.booking(),now=deps.now()
      return b&&safeTime(b.doorsAtMs)&&safeTime(b.closesAtMs)&&b.doorsAtMs<=now&&now<b.closesAtMs&&now<expiry?b:null
    }
    const booking=await currentBooking()
    if(!booking)return held()
    const a=await deps.admission('read',account,session,expiry)
    if(!a||!validIdentity(a.identity)||!safeTime(a.authorizedUntilMs)||a.authorizedUntilMs<=booking.closesAtMs)return held()
    if(!await deps.roomExists())return held()
    const same=(b:Admission|null)=>!!b&&b.identity===a.identity&&b.authorizedUntilMs===a.authorizedUntilMs
    if(body.action==='join'){
      if(a.claimedAtMs!==null||a.expiresAtMs!==null)return held()
      const claim=await deps.admission('claim',account,session,expiry)
      if(!claim||!same(claim)||!safeTime(claim.claimedAtMs)||!safeTime(claim.expiresAtMs))return held()
      const ttl=Math.min(90,Math.floor((Math.min(claim.expiresAtMs,expiry,booking.closesAtMs)-deps.now())/1000)-2)
      if(ttl<10)return held()
      const token=await deps.mint(a.identity,ttl)
      const [latest,b]=await Promise.all([deps.admission('read',account,session,expiry),currentBooking()])
      if(!latest||!same(latest)||latest.claimedAtMs!==claim.claimedAtMs||latest.expiresAtMs!==claim.expiresAtMs||
        !b||b.doorsAtMs!==booking.doorsAtMs||b.closesAtMs!==booking.closesAtMs||deps.now()+ttl*1000>=claim.expiresAtMs||
        typeof token!=='string'||token.length===0)return held()
      return reply({token})
    }
    if(!safeTime(a.claimedAtMs)||!safeTime(a.expiresAtMs))return held()
    const active=async()=>{
      const matches=(await deps.participants()).filter(p=>p.identity===a.identity)
      const p=matches[0]
      return matches.length===1&&p.state===2&&validSid(p.sid)&&p.permission?.canSubscribe===true&&
        p.permission.canPublish===false&&p.permission.canPublishData===false&&Array.isArray(p.tracks)&&p.tracks.length===0?p.sid:null
    }
    const sid=await active()
    if(!sid||!await currentBooking()||await active()!==sid)return held()
    const confirmed=await deps.admission('confirm',account,session,expiry,sid)
    return same(confirmed)?reply({confirmed:true}):held()
  }catch{return held()}
}
