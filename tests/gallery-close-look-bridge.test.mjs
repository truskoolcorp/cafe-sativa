import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {handleGallerySpeechBridge} from '../lib/events/gallery-close-look-bridge.ts'

const START=1797706800000, ID='339fc640-80d0-472a-9d92-ea2d1bcd8f99', KEY=ID+'-'+START
const CLAIM='339fc640-80d0-472a-9d92-ea2d1bcd8f94', ROOM='cs-gallery-close-look-'+KEY
const config={environment:'preview',enabled:true,origin:'https://gallery-fixture.vercel.app',
  approvedDatabaseRef:'abcdefghijklmnopqrst',databaseUrl:'https://abcdefghijklmnopqrst.supabase.co',
  deploymentId:'fixture-deployment',siteCommit:'a'.repeat(40),occurrenceKey:KEY,roomId:ROOM,
  workerVersion:'fixture-worker',approvalRef:'fixture-approval',keyHex:'ab'.repeat(32)}
const ENDPOINT=config.origin+'/api/internal/gallery/voice-speech'
const speech='Notice the brass — and the evening light.'
const WORKER={jobId:'job-one',startupRef:CLAIM,participantSid:'worker-sid',trackSid:'track-one'}
const track={sid:WORKER.trackSid,type:0,source:2,name:'cafe-sativa-zaria-gallery-event',muted:false}
const digest=(v)=>createHash('sha256').update(JSON.stringify(v)).digest('hex')
const clientDirectory=fileURLToPath(new URL('../services/zaria-voice-agent/',import.meta.url))
function python(script,input){
  const r=spawnSync('python3',['-c',script],{cwd:clientDirectory,input:JSON.stringify(input),encoding:'utf8',timeout:5000})
  assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout)
}
function pyConfig(c){return {origin:c.origin,deployment_id:c.deploymentId,site_commit:c.siteCommit,database_ref:c.approvedDatabaseRef,
  occurrence_key:c.occurrenceKey,room_id:c.roomId,worker_version:c.workerVersion,approval_ref:c.approvalRef,key_hex:c.keyHex}}
function signed(payload,c=config,now=START+10){return python(`import json,sys,base64\nfrom gallery_bridge_client import BridgeConfig,sign_request\nx=json.load(sys.stdin)\nb,h=sign_request(BridgeConfig(**x['c']),x['p'],x['now'])\nprint(json.dumps({'body':base64.b64encode(b).decode(),'headers':h}))`,{c:pyConfig(c),p:payload,now})}
function request(signed,body=Buffer.from(signed.body,'base64'),headers=signed.headers,url=ENDPOINT){
  return new Request(url,{method:'POST',headers,body})
}
async function verified(response,requestSignature,c=config){
  const b=await response.arrayBuffer()
  return python(`import json,sys,base64\nfrom gallery_bridge_client import BridgeConfig,verify_response\nx=json.load(sys.stdin)\nprint(json.dumps(verify_response(BridgeConfig(**x['c']),x['sig'],base64.b64decode(x['body']),x['mac'])))`,
    {c:pyConfig(c),sig:requestSignature,body:Buffer.from(b).toString('base64'),mac:response.headers.get('x-cs-gallery-response')})
}
function fixture(){
  let now=START+10, reads=0, rpcCalls=0, reserved=false, consumed=false, currentReceipt='receipt-one', revoked=false,
    startupBinding=null, startupConsumed=false, confirmedTrack=null, joined=false, job='job-one', workerSid='worker-sid', capacityRef='capacity-one', tracks=[], missingMod=false
  const approval={approvalRef:config.approvalRef,databaseRef:config.approvedDatabaseRef,deploymentId:config.deploymentId,
    siteCommit:config.siteCommit,workerVersion:config.workerVersion,eventId:ID,slug:'fixture',venueRoomId:'gallery',
    providerRoomId:ROOM,doorsAtMs:START-900000,startsAtMs:START,closesAtMs:START+900000,artworkSlug:'brass',
    displayPath:'/gallery/brass-display.webp',displaySha256:'b'.repeat(64),approvedVoiceId:'approved-voice'}
  const row={id:ID,slug:'fixture',category:'gallery',room_id:'gallery',presenter_name:'Zaria Solenne',status:'draft',
    ticket_price_cents:0,zoom_join_url:null,recording_url:null,starts_at:new Date(START).toISOString(),ends_at:new Date(START+900000).toISOString()}
  const deps={now:()=>now,readApproval:async()=>{reads++;return revoked?null:approval},
    readApprovedDisplay:async()=>({slug:'brass',path:approval.displayPath,sha256:approval.displaySha256,siteCommit:config.siteCommit,approvedForPublicDisplay:true}),
    readCanonicalVoice:async()=>({host:'zaria',voiceId:approval.approvedVoiceId,model:'eleven_v4',workerVersion:config.workerVersion}),
    readAuthorization:async(cue)=>({booking:{eventId:ID,startsAtMs:START,approved:true},cue,approvalRef:config.approvalRef,
      roomId:ROOM,workerVersion:config.workerVersion,receiptId:'receipt-one',approvedSpeech:speech}),
    db:{from(table){reads++;return{select(){return{eq(){return{async maybeSingle(){return{data:table==='events'?row:{provider_receipt_id:currentReceipt},error:null}}}}}}}},
      async rpc(name,args){rpcCalls++;
        if(name==='cs_seal_gallery_worker_question_review') {
          if(!confirmedTrack||startupBinding!==args.p_binding_sha256||args.p_startup_ref!==CLAIM||args.p_participant_sid_sha256!==digest(WORKER.participantSid)||args.p_track_sid_sha256!==confirmedTrack)return{data:null,error:null}
          assert.equal(args.p_moderator_sha256,digest(['account-moderator','session-moderator']))
          assert.equal(args.p_review_ref,CLAIM)
          assert.equal(args.p_reviewed_at_ms,reviewAt)
          assert(args.p_questions.every(q=>Object.keys(q).sort().join(',')==='ref,sha'))
          if(reviewSealed)return{data:null,error:null}
          reviewSealed=true
          return {data:planResult,error:null}
        }
        if(name==='cs_claim_gallery_worker_startup') {
          if(startupBinding!==null)return{data:null,error:null};startupBinding=args.p_binding_sha256;return{data:CLAIM,error:null}
        }
        if(name==='cs_consume_gallery_worker_startup') {
          if(startupConsumed||startupBinding!==args.p_binding_sha256||args.p_startup_ref!==CLAIM)return{data:false,error:null};startupConsumed=true;return{data:true,error:null}
        }
        if(name==='cs_confirm_gallery_worker_track') {
          if(!startupConsumed||confirmedTrack||startupBinding!==args.p_binding_sha256||args.p_startup_ref!==CLAIM||args.p_participant_sid_sha256!==digest(WORKER.participantSid))return{data:false,error:null}
          confirmedTrack=args.p_track_sid_sha256;return{data:true,error:null}
        }
        if(!confirmedTrack||startupBinding!==args.p_binding_sha256||args.p_startup_ref!==CLAIM||args.p_participant_sid_sha256!==digest(WORKER.participantSid)||args.p_track_sid_sha256!==confirmedTrack)return{data:null,error:null}
        if(name==='cs_claim_gallery_worker_speech'){
        if(reserved)return{data:null,error:null};reserved=true;
        return{data:{occurrenceKey:KEY,cue:args.p_cue,claimRef:CLAIM,speechSha256:args.p_speech_sha256,expiresAtMs:START+(args.p_cue==='guided-look'?360000:120000)},error:null}}
        if(consumed)return{data:false,error:null};consumed=true;return{data:true,error:null}}}}
  let planResult={compare:false,questionCount:0},reviewSealed=false
  const audience=['moderator','guest1','guest2'].map(identity=>({identity,sid:'sid-'+identity,state:2,permission:{canSubscribe:true}}))
  deps.startup={agentName:'zaria-gallery-qa',agentDeployment:'isolated',
    dispatchService:{async listDispatch(room){assert.equal(room,ROOM);return [{id:'receipt-one',room:ROOM,agentName:'zaria-gallery-qa',deployment:'isolated',
      state:{deletedAt:0n,jobs:[{id:job,dispatchId:'receipt-one',agentName:'zaria-gallery-qa',type:0,room:{name:ROOM,sid:'room-sid'},enableRecording:false,
        state:{status:1,workerId:'worker-one',participantIdentity:'host',startedAt:1n,endedAt:0n}}]}}]}},
    roomService:{async listParticipants(room){assert.equal(room,ROOM);const current=missingMod?audience.slice(1):audience;return joined?[...current,{identity:'host',sid:workerSid,state:2,
      permission:{canPublish:true,canSubscribe:false,canPublishData:false},tracks}]:current}},
    async readAdmissions(){return audience.map(p=>({approvalRef:config.approvalRef,occurrenceKey:KEY,roomId:ROOM,providerIdentity:p.identity,providerSid:p.sid,
      accountRef:'account-'+p.identity,sessionRef:'session-'+p.identity,role:p.identity==='moderator'?'moderator':'guest',authenticated:true,
      verifiedAtMs:now,authorizedFromMs:approval.doorsAtMs,authorizedUntilMs:approval.closesAtMs+1}))},
    async readCapacity(){return{reservationRef:capacityRef,occurrenceKey:KEY,workerVersion:config.workerVersion,reservedUntilMs:approval.closesAtMs+1,withinExistingAllowance:true,noAdditionalSpend:true}}}
  return {deps,get reads(){return reads},get rpcCalls(){return rpcCalls},setTime(v){now=v},revoke(){revoked=true},changeReceipt(){currentReceipt='other'},row,
    join(){joined=true},changeJob(){job='job-two'},changeSid(){workerSid='wrong-sid'},changeCapacity(){capacityRef='capacity-two'},publishTrack(){tracks=[{}]},
    setTracks(v){tracks=v},setMissingMod(){missingMod=true},setPlan(v){planResult=v}}
}
async function start(f,{confirm=true}={}) {
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'join',jobId:WORKER.jobId})),config,f.deps)).status,200)
  f.join()
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'publish',jobId:WORKER.jobId,startupRef:WORKER.startupRef,participantSid:WORKER.participantSid})),config,f.deps)).status,200)
  f.setTracks([track])
  if(confirm)assert.equal((await handleGallerySpeechBridge(request(signed({action:'confirm',worker:WORKER})),config,f.deps)).status,200)
}

test('Python worker signature drives real server reserve and bound consume once',async()=>{
  const f=fixture();await start(f);const r=signed({action:'reserve',cue:'first-look',worker:WORKER})
  const response=await handleGallerySpeechBridge(request(r),config,f.deps)
  assert.equal(response.status,200)
  const packet=await verified(response,r.headers['x-cs-gallery-signature'])
  assert(packet);assert.equal(packet.speech,speech);assert.equal(packet.claim.claimRef,CLAIM)
  assert.equal((await handleGallerySpeechBridge(request(r),config,f.deps)).status,404)
  const c=signed({action:'consume',...packet,worker:WORKER})
  const consumed=await handleGallerySpeechBridge(request(c),config,f.deps)
  assert.equal(consumed.status,200)
  assert.deepEqual(await verified(consumed,c.headers['x-cs-gallery-signature']),{consumed:true})
  assert.equal((await handleGallerySpeechBridge(request(c),config,f.deps)).status,404)
  assert.equal(f.rpcCalls,7)
})
test('unauthenticated, tampered, cross-deployment, wrong host and stale requests never read protected records',async()=>{
  const r=signed({action:'reserve',cue:'first-look',worker:WORKER}), f=fixture()
  for(const [req,c] of [
    [request(r,undefined,{'Content-Type':'application/json'}),config],
    [request(r,Buffer.from('{"action":"reserve","cue":"guided-look"}')),config],
    [request(r,undefined,{...r.headers,'x-cs-gallery-nonce':'c'.repeat(32)}),config],
    [request(r),{...config,siteCommit:'c'.repeat(40)}],
    [request(r),{...config,environment:'production'}],
    [request(r),{...config,enabled:false}],
    [request(r,undefined,r.headers,'https://different.vercel.app/api/internal/gallery/voice-speech'),config],
    [request(r,Buffer.alloc(8193,97)),config],
    [request(signed({action:'reserve',cue:'first-look'},config,START-16000)),config],
  ]) assert.equal((await handleGallerySpeechBridge(req,c,f.deps)).status,404)
  assert.equal(f.reads,0);assert.equal(f.rpcCalls,0)
})
test('signed request still fails for revoked approval, edited booking, mismatched provider receipt, and worker-supplied speech',async()=>{
  for(const alter of [f=>f.revoke(),f=>f.row.status='scheduled',f=>f.changeReceipt()]){
    const f=fixture();await start(f);alter(f)
    assert.equal((await handleGallerySpeechBridge(request(signed({action:'reserve',cue:'first-look',worker:WORKER})),config,f.deps)).status,404)
    assert.equal(f.rpcCalls,3)
  }
  const f=fixture()
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'reserve',cue:'first-look',speech:'forged',worker:WORKER})),config,f.deps)).status,404)
  assert.equal(f.reads,0)
})
test('response authentication binds the exact request, and revoked approval prevents consume',async()=>{
  const f=fixture();await start(f);const r=signed({action:'reserve',cue:'first-look',worker:WORKER})
  const resp=await handleGallerySpeechBridge(request(r),config,f.deps)
  const packet=await verified(resp.clone(),r.headers['x-cs-gallery-signature'])
  const sameBody=signed({action:'reserve',cue:'first-look',worker:WORKER})
  assert.notEqual(sameBody.headers['x-cs-gallery-signature'],r.headers['x-cs-gallery-signature'])
  assert.equal(await verified(resp.clone(),sameBody.headers['x-cs-gallery-signature']),null)
  assert.equal(await verified(resp,'a'.repeat(64)),null)
  f.revoke()
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'consume',...packet,worker:WORKER})),config,f.deps)).status,404)
  assert.equal(f.rpcCalls,4)
})
test('Python client pairs the protected consume with the speaking boundary and holds ambiguity',()=>{
  const run=spawnSync('python3',['-m','unittest','test_gallery_bridge_client'],{cwd:clientDirectory,encoding:'utf8',timeout:10000})
  assert.equal(run.status,0,run.stderr)
})

test('signed provider-bound startup gates join and publish independently and only once',async()=>{
  const f=fixture(), join=signed({action:'join',jobId:'job-one'}), response=await handleGallerySpeechBridge(request(join),config,f.deps)
  assert.equal(response.status,200)
  assert.deepEqual(await verified(response,join.headers['x-cs-gallery-signature']),{startupRef:CLAIM})
  assert.equal((await handleGallerySpeechBridge(request(join),config,f.deps)).status,404)
  const publish=signed({action:'publish',jobId:'job-one',startupRef:CLAIM,participantSid:'worker-sid'})
  assert.equal((await handleGallerySpeechBridge(request(publish),config,f.deps)).status,404)
  f.join()
  const permitted=await handleGallerySpeechBridge(request(publish),config,f.deps)
  assert.equal(permitted.status,200)
  assert.deepEqual(await verified(permitted,publish.headers['x-cs-gallery-signature']),{publish:true})
  assert.equal((await handleGallerySpeechBridge(request(publish),config,f.deps)).status,404)
})
test('startup rejects altered assigned job, receipt, participant, capacity, approval, tracks or time',async()=>{
  for(const alter of [f=>f.changeJob(),f=>f.changeReceipt(),f=>f.changeSid(),f=>f.changeCapacity(),f=>f.revoke(),
    f=>f.publishTrack(),f=>f.setTime(START+120000)]){
    const f=fixture(), join=signed({action:'join',jobId:'job-one'})
    assert.equal((await handleGallerySpeechBridge(request(join),config,f.deps)).status,200)
    f.join();alter(f)
    const pub=signed({action:'publish',jobId:'job-one',startupRef:CLAIM,participantSid:'worker-sid'})
    assert.equal((await handleGallerySpeechBridge(request(pub),config,f.deps)).status,404)
  }
  const f=fixture();f.deps.startup.agentDeployment='production'
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'join',jobId:'job-one'})),config,f.deps)).status,404)
  assert.equal(f.rpcCalls,0)
})

test('signed speech cannot bypass startup or track confirmation; seal is one-time',async()=>{
  const f=fixture(), reserve=signed({action:'reserve',cue:'first-look',worker:WORKER})
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'reserve',cue:'first-look'})),config,f.deps)).status,404)
  assert.equal(f.rpcCalls,0)
  assert.equal((await handleGallerySpeechBridge(request(reserve),config,f.deps)).status,404)
  await start(f,{confirm:false})
  assert.equal((await handleGallerySpeechBridge(request(reserve),config,f.deps)).status,404)
  const confirm=signed({action:'confirm',worker:WORKER})
  assert.equal((await handleGallerySpeechBridge(request(confirm),config,f.deps)).status,200)
  assert.equal((await handleGallerySpeechBridge(request(confirm),config,f.deps)).status,404)
  assert.equal((await handleGallerySpeechBridge(request(reserve),config,f.deps)).status,200)
})
test('track confirmation requires provider-owned exact active audio track and one effective publication',async()=>{
  for(const tracks of [[],[{...track,source:1}],[{...track,type:1}],[{...track,name:'different'}],
    [{...track,muted:true}],[{...track,sid:'replacement'}],[track,{...track,sid:'extra'}]]) {
    const f=fixture();await start(f,{confirm:false});f.setTracks(tracks)
    assert.equal((await handleGallerySpeechBridge(request(signed({action:'confirm',worker:WORKER})),config,f.deps)).status,404)
    assert.equal(f.rpcCalls,2)
  }
})
test('later cue rechecks exact sealed track, staff, worker and capacity before consume',async()=>{
  for(const alter of [f=>f.changeJob(),f=>f.changeSid(),f=>f.changeCapacity(),f=>f.setMissingMod(),f=>f.setTracks([]),
    f=>f.setTracks([{...track,muted:true}]),f=>f.setTracks([track,{...track,sid:'extra'}]),f=>f.setTracks([{...track,sid:'replacement'}])]){
    const f=fixture();await start(f);f.setTime(START+130000)
    const req=signed({action:'reserve',cue:'guided-look',worker:WORKER},config,START+130000)
    const resp=await handleGallerySpeechBridge(request(req),config,f.deps);assert.equal(resp.status,200)
    const packet=await resp.json();alter(f)
    const consume=signed({action:'consume',...packet,worker:WORKER},config,START+130000)
    assert.equal((await handleGallerySpeechBridge(request(consume),config,f.deps)).status,404)
  }
  const f=fixture();await start(f);f.setTime(START+130000)
  f.setTracks([{...track,sid:'replacement'}])
  const req=signed({action:'reserve',cue:'guided-look',worker:{...WORKER,trackSid:'replacement'}},config,START+130000)
  assert.equal((await handleGallerySpeechBridge(request(req),config,f.deps)).status,404)
})
test('the same confirmed worker and track can consume a later valid cue after the opening window',async()=>{
  const f=fixture();await start(f);f.setTime(START+130000)
  const reserve=signed({action:'reserve',cue:'guided-look',worker:WORKER},config,START+130000)
  const result=await handleGallerySpeechBridge(request(reserve),config,f.deps);assert.equal(result.status,200)
  const packet=await result.json()
  const consume=signed({action:'consume',...packet,worker:WORKER},config,START+130000)
  assert.equal((await handleGallerySpeechBridge(request(consume),config,f.deps)).status,200)
})

const reviewAt=START+600010
const reviewed=(questions=[])=>({occurrenceKey:KEY,roomId:ROOM,approvalRef:config.approvalRef,receiptId:'receipt-one',
  verifiedAtMs:reviewAt,complete:true,reviewRef:CLAIM,moderatorAccountRef:'account-moderator',
  moderatorSessionRef:'session-moderator',questions})
const reviewedQuestion=(ref,text)=>({ref,text,decision:'approved-for-room',reviewedTextSha256:createHash('sha256').update(text).digest('hex')})
const q1=reviewedQuestion('339fc640-80d0-472a-9d92-ea2d1bcd8f91','What inspired the brass?')
const q2=reviewedQuestion('339fc640-80d0-472a-9d92-ea2d1bcd8f92','What inspired the sunset?')
test('signed question phase returns only ordered cue names, not audience text or counts',async()=>{
  for(const [questions,compare,cues] of [[[],false,['question-fallback']],[[],true,['tally','question-fallback']],
    [[q1],false,['question-1']],[[q1,q2],true,['tally','question-1','question-2']]]){
    const f=fixture();await start(f);f.setTime(reviewAt);f.setPlan({compare,questionCount:questions.length})
    f.deps.readQuestionReview=async()=>reviewed(questions)
    const req=signed({action:'questions',worker:WORKER},config,reviewAt)
    const result=await handleGallerySpeechBridge(request(req),config,f.deps)
    assert.equal(result.status,200);assert.deepEqual(await verified(result,req.headers['x-cs-gallery-signature']),{cues})
    assert.equal(f.rpcCalls,4)
    assert.equal((await handleGallerySpeechBridge(request(req),config,f.deps)).status,404)
  }
})
test('question plan holds missing, incomplete, stale, mismatched, unsealed, duplicate or revoked decisions',async()=>{
  for(const [read,result] of [[null,{compare:false,questionCount:0}],
    [{...reviewed(),complete:false},{compare:false,questionCount:0}],
    [{...reviewed(),verifiedAtMs:reviewAt-30001},{compare:false,questionCount:0}],
    [{...reviewed(),receiptId:'other'},{compare:false,questionCount:0}],
    [{...reviewed(),moderatorAccountRef:'account-guest1'},{compare:false,questionCount:0}],
    [{...reviewed(),moderatorSessionRef:'former-session'},{compare:false,questionCount:0}],
    [reviewed([{...q1,text:'changed'}]),{compare:false,questionCount:1}],
    [reviewed([{...q1,decision:'held'}]),{compare:false,questionCount:1}],
    [reviewed([q1,q1]),{compare:false,questionCount:2}],
    [reviewed(),null],[reviewed([q1]),{compare:false,questionCount:0}],
    [reviewed(),{compare:'false',questionCount:0}]]){
    const f=fixture();await start(f);f.setTime(reviewAt);f.setPlan(result);f.deps.readQuestionReview=async()=>read
    assert.equal((await handleGallerySpeechBridge(request(signed({action:'questions',worker:WORKER},config,reviewAt)),config,f.deps)).status,404)
  }
  const f=fixture();await start(f);f.setTime(reviewAt);f.deps.readQuestionReview=async()=>{f.revoke();return reviewed()}
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'questions',worker:WORKER},config,reviewAt)),config,f.deps)).status,404)
  assert.equal(f.rpcCalls,3)
  const gone=fixture();await start(gone);gone.setTime(reviewAt);gone.deps.readQuestionReview=async()=>{gone.setMissingMod();return reviewed()}
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'questions',worker:WORKER},config,reviewAt)),config,gone.deps)).status,404)
  assert.equal(gone.rpcCalls,3)
})
test('question plan cannot run early or without durable track confirmation',async()=>{
  const f=fixture();await start(f,{confirm:false});f.deps.readQuestionReview=async()=>reviewed();
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'questions',worker:WORKER})),config,f.deps)).status,404)
  f.setTime(reviewAt)
  assert.equal((await handleGallerySpeechBridge(request(signed({action:'questions',worker:WORKER},config,reviewAt)),config,f.deps)).status,404)
})
