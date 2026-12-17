import test from 'node:test'
import assert from 'node:assert/strict'
import {lifecycleConfig,protectedTick,runLifecycle} from '../scripts/gallery-lifecycle-runner.mjs'
import {authenticateGalleryLifecycleTick,galleryLifecycleResponse} from '../lib/events/gallery-close-look-lifecycle.ts'
import {galleryClosedLedgerEvidence} from '../lib/events/gallery-close-look-close-evidence.ts'
const start=1800000000000, doors=start-60000, commit='a'.repeat(40), ref='339fc640-80d0-472a-9d92-ea2d1bcd8f91'
const env={CS_GALLERY_QA_TICK_ENABLED:'true',GITHUB_REPOSITORY:'truskoolcorp/cafe-sativa',GITHUB_SHA:commit,
  CS_GALLERY_QA_TICK_ORIGIN:'https://virtual-cafe-sativa-abc-glyph-protocol.vercel.app',CS_GALLERY_QA_TICK_DEPLOYMENT_ID:'dpl_fixture',CS_GALLERY_QA_TICK_SITE_COMMIT:commit,
  CS_GALLERY_QA_TICK_DATABASE_REF:'abcdefghijklmnopqrst',CS_GALLERY_QA_TICK_OCCURRENCE:ref+'-'+start,CS_GALLERY_QA_TICK_WORKER_VERSION:'worker',
  CS_GALLERY_QA_TICK_APPROVAL_REF:'fixture',CS_GALLERY_QA_TICK_KEY_HEX:'ab'.repeat(32),CS_GALLERY_QA_TICK_PROTECTION_SECRET:'fixture-protection',CS_GALLERY_QA_TICK_DOORS_MS:String(doors)}
const c=lifecycleConfig(env),server={environment:'preview',enabled:true,origin:env.CS_GALLERY_QA_TICK_ORIGIN,deploymentId:c.deployment,
  siteCommit:c.commit,approvedDatabaseRef:c.database,occurrenceKey:c.occurrence,roomId:c.room,workerVersion:c.worker,approvalRef:c.approval,keyHex:'cd'.repeat(32)}
test('exact preview and separate scope are mandatory; no production or fallback',()=>{
  assert.ok(c)
  for(const v of [{CS_GALLERY_QA_TICK_ENABLED:'false'},{GITHUB_SHA:'b'.repeat(40)},{CS_GALLERY_QA_TICK_DATABASE_REF:'nwfxvhqbjtfvoopcadff'},
    {CS_GALLERY_QA_TICK_ORIGIN:'https://www.cafe-sativa.com'},{CS_GALLERY_QA_TICK_ORIGIN:env.CS_GALLERY_QA_TICK_ORIGIN+'/other'},{CS_GALLERY_QA_TICK_KEY_HEX:''},
    {CS_GALLERY_QA_TICK_PROTECTION_SECRET:''},{CS_GALLERY_QA_TICK_DOORS_MS:String(start+1)}])assert.equal(lifecycleConfig({...env,...v}),null)
})
test('real signer/route verifier interoperate, response MAC prevents forged/stale receipt',async()=>{
  let saved
  const setup={now:()=>doors,nonce:()=> '12'.repeat(16),timeout:()=>undefined}
  assert.equal(await protectedTick(c,{...setup,send:async(url,init)=>{
    assert.equal(init.redirect,'error');assert.equal(init.credentials,'omit');assert.equal(init.headers['x-vercel-protection-bypass'],'fixture-protection')
    assert.equal(new URL(url).search,'');const req=new Request(url,init)
    assert.equal(await authenticateGalleryLifecycleTick(req,server,c.key,()=>doors),true)
    saved=galleryLifecycleResponse(req,c.key,'room-open');return saved.clone()
  }}),'room-open')
  assert.equal(await protectedTick(c,{...setup,nonce:()=> '34'.repeat(16),send:async()=>saved.clone()}),'transport-held')
  assert.equal(await protectedTick(c,{...setup,send:async()=>new Response('{"status":"closed"}',{headers:{'Content-Type':'application/json'}})}),'transport-held')
  assert.equal(await protectedTick(c,{...setup,send:async()=>new Response('sign in',{status:302})}),'transport-held')
})
test('bounded run recovers transport ambiguity, keeps ticking through close and never claims playback',async()=>{
  let n=doors-10000,prev=[],calls=0
  const result=await runLifecycle(c,{now:()=>n,wait:async ms=>{n+=ms},tick:async()=>{calls++;return n<start?(calls===1?'transport-held':'room-open'):n<c.close?'already-submitted':'closed'},report:x=>prev.push(x.status)})
  assert.deepEqual(result,{result:'dispatch-and-close-observed',dispatchObserved:true,closeObserved:true})
  assert.deepEqual(prev,['transport-held','room-open','already-submitted','closed']);assert.ok(calls<150)
})
test('never reports success on incomplete/early/ambiguous close; no out-of-window requests',async()=>{
  let n=doors-600001,calls=0
  const deps={now:()=>n,wait:async ms=>{n+=ms},tick:async()=>{calls++;return 'transport-held'}}
  assert.equal((await runLifecycle(c,deps)).result,'outside-run-window');assert.equal(calls,0)
  n=doors;assert.equal((await runLifecycle(c,{...deps,tick:async()=> 'closed'})).result,'closed-with-incomplete-run')
  n=c.close;assert.equal((await runLifecycle(c,deps)).result,'close-reconciliation-required');assert.ok(calls<=30)
})
test('signed close observations are redacted, exact-shaped and never playback proof',async()=>{
  const evidence={kind:'closed-ledger-observation-v1',closeClaimedAtMs:c.close,closeConfirmedAtMs:c.close+50,
    roomRecorded:true,dispatchRecorded:true,trackRecorded:true,tallySealed:true,firstBallots:2,secondBallots:2,
    questionsRecorded:1,handoffsQueued:1,handoffsAcknowledged:1,speechPermitsConsumed:['close','first-look'],hostedPlaybackVerified:false}
  assert.deepEqual(galleryClosedLedgerEvidence(evidence),evidence)
  for(const invalid of [{...evidence,privateQuestion:'secret'}, {...evidence,hostedPlaybackVerified:true},
    {...evidence,handoffsAcknowledged:2}, {...evidence,dispatchRecorded:false}, {...evidence,firstBallots:-1},
    {...evidence,speechPermitsConsumed:['first-look','first-look']},{...evidence,closeConfirmedAtMs:c.close-1}])assert.equal(galleryClosedLedgerEvidence(invalid),null)
  let observed='untouched',saved
  const opts={now:()=>c.close,nonce:()=> '12'.repeat(16),timeout:()=>undefined,observeEvidence:v=>{observed=v}}
  assert.equal(await protectedTick(c,{...opts,send:async(url,init)=>{saved=galleryLifecycleResponse(new Request(url,init),c.key,'closed',evidence);return saved.clone()}}),'closed')
  assert.deepEqual(observed,evidence)
  observed='untouched'
  assert.equal(await protectedTick(c,{...opts,nonce:()=> '34'.repeat(16),send:async()=>saved.clone()}),'transport-held')
  assert.equal(observed,'untouched')
  assert.equal(await protectedTick(c,{...opts,send:async(url,init)=>galleryLifecycleResponse(new Request(url,init),c.key,'closed',{...evidence,privateQuestion:'secret'})}),'closed')
  assert.equal(observed,null)
})
