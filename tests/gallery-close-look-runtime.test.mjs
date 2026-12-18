import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readGalleryRuntimeConfig,galleryRuntimeSourceReaders} from '../lib/events/gallery-close-look-runtime.ts'
import {readyDuringGalleryEvent} from '../lib/events/gallery-close-look-opening.ts'

const start=1797706800000, occurrenceKey='339fc640-80d0-472a-9d92-ea2d1bcd8f99-'+start
const env={VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_x7gIEqL9s0si4RwIOFYDHtZEq71w',
  VERCEL_GIT_REPO_OWNER:'truskoolcorp',VERCEL_GIT_REPO_SLUG:'cafe-sativa',VERCEL_URL:'virtual-cafe-sativa-abc123-glyph-protocol.vercel.app',
  VERCEL_DEPLOYMENT_ID:'dpl_test',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),CS_GALLERY_QA_ENABLED:'true',
  CS_GALLERY_QA_DATABASE_REF:'abcdefghijklmnopqrst',CS_GALLERY_QA_DATABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
  CS_GALLERY_QA_SERVICE_ROLE_KEY:'fixture-not-real',CS_GALLERY_QA_LIVEKIT_URL:'wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',
  CS_GALLERY_QA_LIVEKIT_API_KEY:'fixture-not-real',CS_GALLERY_QA_LIVEKIT_API_SECRET:'fixture-not-real',
  CS_GALLERY_QA_BRIDGE_KEY_HEX:'f'.repeat(64),CS_GALLERY_QA_OCCURRENCE:occurrenceKey,CS_GALLERY_QA_APPROVAL_REF:'fixture',
  CS_GALLERY_QA_WORKER_VERSION:'worker-fixture',CS_GALLERY_QA_AGENT_NAME:'cafe-sativa-zaria-gallery-qa',CS_GALLERY_QA_AGENT_DEPLOYMENT:'isolated'}
const target=readGalleryRuntimeConfig(env)
const config=target.config
test('runtime cannot fall through to production or generic credentials',()=>{
  assert.equal(config.roomId,'cs-gallery-close-look-'+occurrenceKey)
  for(const bad of [{VERCEL_ENV:'production'},{CS_GALLERY_QA_ENABLED:'false'},{VERCEL_PROJECT_ID:'wrong'},
    {VERCEL_GIT_REPO_OWNER:'wrong'},{VERCEL_URL:'www.cafe-sativa.com'},{VERCEL_URL:'gallery-test.vercel.app'},
    {VERCEL_URL:'virtual-cafe-sativa-git-codex-gallery-pro-798d91-glyph-protocol.vercel.app'},{VERCEL_DEPLOYMENT_ID:undefined},
    {VERCEL_GIT_COMMIT_SHA:undefined},{CS_GALLERY_QA_DATABASE_REF:'nwfxvhqbjtfvoopcadff',CS_GALLERY_QA_DATABASE_URL:'https://nwfxvhqbjtfvoopcadff.supabase.co'},
    {CS_GALLERY_QA_DATABASE_URL:'https://other.supabase.co'},{CS_GALLERY_QA_SERVICE_ROLE_KEY:undefined,SUPABASE_SERVICE_ROLE_KEY:'fallback'},
    {CS_GALLERY_QA_LIVEKIT_URL:'wss://other.livekit.cloud'},{CS_GALLERY_QA_AGENT_DEPLOYMENT:'production'},
    {CS_GALLERY_QA_AGENT_DEPLOYMENT:''},{CS_GALLERY_QA_AGENT_DEPLOYMENT:'a'.repeat(23)},
    {CS_GALLERY_QA_AGENT_NAME:'cafe-sativa-zaria'},{CS_GALLERY_QA_AGENT_NAME:'other'},
    {CS_GALLERY_QA_LIVEKIT_API_SECRET:undefined,LIVEKIT_API_SECRET:'fallback'},{CS_GALLERY_QA_BRIDGE_KEY_HEX:'short'},
    {CS_GALLERY_QA_OCCURRENCE:'wrong'}])assert.equal(readGalleryRuntimeConfig({...env,...bad}),null,JSON.stringify(bad))
})
const approval={approvalRef:config.approvalRef,databaseRef:config.approvedDatabaseRef,deploymentId:config.deploymentId,
  siteCommit:config.siteCommit,workerVersion:config.workerVersion,providerRoomId:config.roomId,
  doorsAtMs:start-300000,startsAtMs:start,closesAtMs:start+900000}
test('runtime reads exact isolated scope on every call; missing/revoked/changed sources fail closed',async()=>{
  let calls=0, result={approval,display:{slug:'one'},voice:{host:'zaria'},capacity:{reservationRef:'cap'},admissions:[]}
  const db={rpc:async(name,args)=>{calls++;assert.equal(name,'cs_read_gallery_protected_runtime');assert.deepEqual(args,{
    p_approval_ref:config.approvalRef,p_occurrence_key:config.occurrenceKey,p_room_id:config.roomId,
    p_database_ref:config.approvedDatabaseRef,p_deployment_id:config.deploymentId,p_site_commit:config.siteCommit,
    p_worker_version:config.workerVersion,p_agent_name:target.agentName,p_agent_deployment:target.agentDeployment});return {data:result,error:null}}}
  const readers=galleryRuntimeSourceReaders(config,target.agentName,target.agentDeployment,db)
  assert.deepEqual(await readers.readApproval(),approval)
  assert.equal(await readers.readAdmissions('other'),null)
  assert.equal(await readers.readCapacity('other'),null)
  assert.equal(calls,1)
  assert.deepEqual(await readers.readApprovedDisplay(),result.display)
  assert.deepEqual(await readers.readCanonicalVoice(),result.voice)
  assert.deepEqual(await readers.readAdmissions(config.roomId),[])
  assert.deepEqual(await readers.readCapacity(config.occurrenceKey),result.capacity)
  assert.equal(calls,5)
  result={...result,approval:{...approval,deploymentId:'changed'}}
  assert.equal(await readers.readApproval(),null)
  result=null
  assert.equal(await readers.readCanonicalVoice(),null)
})
test('opening and speech use the same independently verified unattended moderator policy',()=>{
  const p=(id,role)=>({accountRef:id,sessionRef:'s-'+id,occurrenceKey,roomId:config.roomId,role,authenticated:true,joined:true,
    authorizedFromMs:start-300000,authorizedUntilMs:start+900001})
  const mod=p('moderator','moderator')
  const evidence={approvalRef:approval.approvalRef,occurrenceKey,roomId:config.roomId,databaseRef:approval.databaseRef,
    deploymentId:approval.deploymentId,siteCommit:approval.siteCommit,workerVersion:approval.workerVersion,observedAtMs:start,
    moderator:mod,guests:[p('one','guest'),p('two','guest')],capacity:{reservationRef:'cap',occurrenceKey,
    workerVersion:approval.workerVersion,reservedUntilMs:start+900001,withinExistingAllowance:true,noAdditionalSpend:true}}
  const occurrence={key:occurrenceKey,room:config.roomId,startsAtMs:start}
  const opted={...approval,unattendedQuestionPolicy:'canonical-facts-v1',
    unattendedModeratorSha256:createHash('sha256').update(JSON.stringify([mod.accountRef,mod.sessionRef])).digest('hex')}
  assert.equal(readyDuringGalleryEvent(opted,occurrence,evidence,start),true)
  assert.equal(readyDuringGalleryEvent({...opted,unattendedModeratorSha256:'a'.repeat(64)},occurrence,evidence,start),false)
  assert.equal(readyDuringGalleryEvent(opted,occurrence,{...evidence,moderator:p('other','moderator')},start),false)
  assert.equal(readyDuringGalleryEvent({...opted,unattendedQuestionPolicy:undefined},occurrence,evidence,start),false)
})
