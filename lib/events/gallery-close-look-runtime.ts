import type { GalleryBridgeConfig, handleGallerySpeechBridge } from './gallery-close-look-bridge.ts'
import { galleryVoiceOccurrence, GALLERY_QA_AGENT_NAME, isGalleryQAWorkerTarget } from './gallery-close-look-dispatch.ts'

type Dependencies=Parameters<typeof handleGallerySpeechBridge>[2]
type SourceDb=Dependencies['db']
type RuntimeEnv=Readonly<Record<string,string|undefined>>
const QA_URL='wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud'
const ref=(v:unknown):v is string=>typeof v==='string'&&/^[\x21-\x7e]{1,256}$/.test(v)
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>object(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))

// No ordinary production Supabase, LiveKit or concierge environment value
// is used. Missing deployment metadata or dedicated credentials means 404.
export function readGalleryRuntimeConfig(e:RuntimeEnv) {
  if(e.VERCEL_ENV!=='preview'||e.CS_GALLERY_QA_ENABLED!=='true'||
    e.VERCEL_PROJECT_ID!=='prj_x7gIEqL9s0si4RwIOFYDHtZEq71w'||
    e.VERCEL_GIT_REPO_OWNER!=='truskoolcorp'||e.VERCEL_GIT_REPO_SLUG!=='cafe-sativa'||
    !ref(e.VERCEL_URL)||!/^virtual-cafe-sativa-[a-z0-9]+-glyph-protocol\.vercel\.app$/.test(e.VERCEL_URL)||
    !ref(e.VERCEL_DEPLOYMENT_ID)||!/^dpl_[A-Za-z0-9]+$/.test(e.VERCEL_DEPLOYMENT_ID)||
    !ref(e.VERCEL_GIT_COMMIT_SHA)||!/^[0-9a-f]{40}$/.test(e.VERCEL_GIT_COMMIT_SHA)||
    e.CS_GALLERY_QA_LIVEKIT_URL!==QA_URL)return null
  const db=e.CS_GALLERY_QA_DATABASE_REF,dbUrl=e.CS_GALLERY_QA_DATABASE_URL,
    dbKey=e.CS_GALLERY_QA_SERVICE_ROLE_KEY,lkKey=e.CS_GALLERY_QA_LIVEKIT_API_KEY,
    lkSecret=e.CS_GALLERY_QA_LIVEKIT_API_SECRET,keyHex=e.CS_GALLERY_QA_BRIDGE_KEY_HEX,
    occurrenceKey=e.CS_GALLERY_QA_OCCURRENCE,approvalRef=e.CS_GALLERY_QA_APPROVAL_REF,
    workerVersion=e.CS_GALLERY_QA_WORKER_VERSION,agentName=e.CS_GALLERY_QA_AGENT_NAME,
    agentDeployment=e.CS_GALLERY_QA_AGENT_DEPLOYMENT
  if(!ref(db)||!/^[a-z0-9]{20}$/.test(db)||db==='nwfxvhqbjtfvoopcadff'||
    dbUrl!==`https://${db}.supabase.co`||!ref(dbKey)||!ref(lkKey)||!ref(lkSecret)||
    !sha(keyHex)||!ref(occurrenceKey)||!ref(approvalRef)||!ref(workerVersion)||
    !isGalleryQAWorkerTarget(agentName,agentDeployment))return null
  const match=/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-([0-9]{1,16})$/.exec(occurrenceKey)
  const target=match&&galleryVoiceOccurrence({eventId:match[1],startsAtMs:Number(match[2]),approved:true})
  if(!target||target.key!==occurrenceKey)return null
  const config:GalleryBridgeConfig={environment:'preview',enabled:true,origin:`https://${e.VERCEL_URL}`,
    databaseUrl:dbUrl,approvedDatabaseRef:db,deploymentId:e.VERCEL_DEPLOYMENT_ID,siteCommit:e.VERCEL_GIT_COMMIT_SHA,
    workerVersion,occurrenceKey,roomId:target.room,approvalRef,keyHex}
  return {config,dbKey,lkKey,lkSecret,lkUrl:QA_URL,agentName:GALLERY_QA_AGENT_NAME,agentDeployment}
}

// Each read uses the isolated owner-controlled RPC, with no caching and no
// caller-provided scope. The bridge separately checks provider job and roster.
export function galleryRuntimeSourceReaders(config:GalleryBridgeConfig,agentName:string,agentDeployment:string,db:SourceDb) {
  const source=async()=>{
    const {data,error}=await db.rpc('cs_read_gallery_protected_runtime',{
      p_approval_ref:config.approvalRef,p_occurrence_key:config.occurrenceKey,p_room_id:config.roomId,
      p_database_ref:config.approvedDatabaseRef,p_deployment_id:config.deploymentId,p_site_commit:config.siteCommit,
      p_worker_version:config.workerVersion,p_agent_name:agentName,p_agent_deployment:agentDeployment})
    if(error||!exact(data,['approval','display','voice','capacity','admissions'])||
       !object(data.approval)||!object(data.display)||!object(data.voice)||!object(data.capacity)||
       !Array.isArray(data.admissions)||data.admissions.length>500)return null
    const a=data.approval
    if(a.approvalRef!==config.approvalRef||a.databaseRef!==config.approvedDatabaseRef||
       a.deploymentId!==config.deploymentId||a.siteCommit!==config.siteCommit||a.workerVersion!==config.workerVersion||
       a.providerRoomId!==config.roomId)return null
    return data
  }
  // The untrusted RPC result receives structural/scope checks here, then the
  // existing booking and readiness adapters validate each typed field.
  return {
    readApproval:async()=>((await source())?.approval??null) as Awaited<ReturnType<Dependencies['readApproval']>>,
    readApprovedDisplay:async()=>((await source())?.display??null) as Awaited<ReturnType<Dependencies['readApprovedDisplay']>>,
    readCanonicalVoice:async()=>((await source())?.voice??null) as Awaited<ReturnType<Dependencies['readCanonicalVoice']>>,
    readAdmissions:async(room:string)=>room===config.roomId?
      ((await source())?.admissions??null) as Awaited<ReturnType<NonNullable<Dependencies['startup']>['readAdmissions']>>:null,
    readCapacity:async(key:string)=>key===config.occurrenceKey?
      ((await source())?.capacity??null) as Awaited<ReturnType<NonNullable<Dependencies['startup']>['readCapacity']>>:null,
  }
}
