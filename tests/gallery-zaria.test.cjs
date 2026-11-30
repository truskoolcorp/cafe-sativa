const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
function compile(path, deps={}) {
  const module={exports:{}}
  const code=ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  new Function('require','exports','module',code)(id=>{
    if(Object.hasOwn(deps,id))return deps[id]
    if(id==='node:crypto')return require(id)
    throw Error('Unexpected dependency: '+id)
  },module.exports,module)
  return module.exports
}
const policy=compile('lib/gallery/zaria.ts')
const debut=compile('app/gallery/debut-work.ts')
const d=compile('lib/gallery/zaria-catalog.ts',{'./zaria':policy,'@/app/gallery/debut-work':debut,'@supabase/supabase-js':{createClient(){throw Error('No network')}}})
const grants=compile('lib/concierge/livekit-session.ts',{'@/lib/gallery/zaria':policy})
const validVoice={NEXT_PUBLIC_CS_ZARIA_GALLERY_CHAT:'true',CS_ZARIA_GALLERY_LIVE_VOICE:'true',CS_ZARIA_LIVEKIT_VERIFIED_VOICE_ID:policy.ZARIA_VOICE.id,CS_ZARIA_LIVEKIT_VERIFIED_VOICE_MODEL:policy.ZARIA_VOICE.model,CS_ZARIA_LIVEKIT_AGENT_NAME:'cafe-sativa-zaria',CS_LIVEKIT_AGENT_NAME:'cafe-sativa-hosts'}
test('isolates Zaria rollout and refuses default, shared, and incompatible voice setup',()=>{
  assert.equal(policy.zariaVoiceAgent({}),null)
  assert.equal(policy.zariaVoiceAgent(validVoice),'cafe-sativa-zaria')
  for(const broken of [{CS_ZARIA_LIVEKIT_AGENT_NAME:'cafe-sativa-hosts'},{CS_ZARIA_LIVEKIT_VERIFIED_VOICE_MODEL:'eleven_turbo_v2_5'},{CS_ZARIA_LIVEKIT_VERIFIED_VOICE_ID:'different'},{NEXT_PUBLIC_CS_ZARIA_GALLERY_CHAT:'false'}])assert.equal(policy.zariaVoiceAgent({...validVoice,...broken}),null)
})
test('only the exact canonical primary approved portrait can display',()=>{
  const row={id:'zaria-solenne',production_ready:true,rights_status:'approved',primary_asset_id:policy.ZARIA_PORTRAIT.id,sha256:policy.ZARIA_PORTRAIT.sha256}
  assert.equal(policy.approvedZariaPortrait(row),true)
  for(const broken of [{sha256:'mismatch'},{rights_status:'pending'},{production_ready:false},{id:'ginger'}])assert.equal(policy.approvedZariaPortrait({...row,...broken}),false)
})
test('serves current work and real alternate links without leaking private or NFT candidates',()=>{
  const items=[{slug:'alternate',title:'Alternate',kind:'physical'},{slug:'current',title:'Current piece',kind:'digital'},{slug:'nft',title:'NFT',kind:'nft'},{slug:'../../admin',title:'Private',kind:'digital'}]
  const data=d.publicGallerySelection(items,'current')
  assert.equal(JSON.parse(data.context).current.title,'Current piece')
  assert.deepEqual(data.links.map(v=>v.path),['/gallery/current','/gallery/alternate','/gallery'])
  assert.equal(d.publicGallerySelection(items,'private').links.some(v=>v.path==='/gallery/private'),false)
  assert.equal(policy.zariaGalleryHref('/malicious'),' /ask?host=zaria'.trim())
})
test('empty and unverified catalog statuses are different and both offer a real Gallery link',()=>{
  for(const [rows,unavailable,status] of [[[],false,'no_public_listings'],[[{slug:'ignored',title:'Ignored',kind:'digital'}],true,'unavailable']]){
    const data=d.publicGallerySelection(rows,'ignored',unavailable)
    assert.equal(JSON.parse(data.context).status,status)
    assert.equal(JSON.parse(data.context).current,null)
    assert.deepEqual(data.links,[{label:'Explore the Gallery',path:'/gallery'}])
  }
})
test('selected work is signed for Zaria only; cross-host/invalid selections are not accepted',()=>{
  const base={conversationId:'10000000-0000-0000-0000-000000000000',userId:'20000000-0000-0000-0000-000000000000',expires:1800001}
  const encode=(host,galleryWork)=>grants.verifyVoiceSession(grants.signVoiceSession({...base,host,galleryWork},'fake'),'fake',100)
  assert.equal(encode('zaria','current').galleryWork,'current')
  assert.equal(encode('zaria','//outside'),null)
  assert.equal(encode('laviche','current'),null)
  assert.equal(encode('laviche',undefined).host,'laviche')
})

const bridge=compile('lib/gallery/zaria-voice-v1.ts',{'./zaria':policy})
const cfg={...validVoice,VERCEL_ENV:'preview',VERCEL_URL:'unique-preview.vercel.app',CS_ZARIA_PREVIEW_EXPECTED_HOST:'unique-preview.vercel.app',
 CS_ZARIA_PREVIEW_BRIDGE:'true',CS_LIVEKIT_ENABLED:'true',CS_ZARIA_PREVIEW_BRIDGE_SECRET:'test-only-secret-that-has-32-characters',
 NEXT_PUBLIC_SUPABASE_URL:'https://isolated.supabase.co',CS_ZARIA_PREVIEW_SUPABASE_URL:'https://isolated.supabase.co',
 CS_ZARIA_DENY_PRODUCTION_SUPABASE_URL:'https://separate.supabase.co',
 CS_ZARIA_PREVIEW_LIVEKIT_URL:'wss://dedicated-zaria.livekit.cloud',CS_ZARIA_PREVIEW_LIVEKIT_EXPECTED_HOST:'dedicated-zaria.livekit.cloud',
 CS_ZARIA_PREVIEW_LIVEKIT_API_KEY:'synthetic-qa-key',CS_ZARIA_PREVIEW_LIVEKIT_API_SECRET:'synthetic-qa-secret',
 LIVEKIT_URL:'wss://shared-hosts.livekit.cloud',LIVEKIT_API_KEY:'synthetic-shared-key',LIVEKIT_API_SECRET:'synthetic-shared-secret',
 CS_ZARIA_PREVIEW_QA_USER_IDS:'20000000-0000-0000-0000-000000000000'}
const origin='https://'+cfg.VERCEL_URL
const grant={version:bridge.VERSION,audience:bridge.AUDIENCE,host:'zaria',scope:cfg.VERCEL_URL,room:'cs-10000000-0000-0000-0000-000000000000',
 participantIdentity:'10000000-0000-0000-0000-000000000001',userId:cfg.CS_ZARIA_PREVIEW_QA_USER_IDS,
 conversationId:'10000000-0000-0000-0000-000000000002',nonce:'10000000-0000-0000-0000-000000000003',galleryWork:'current',iat:500,exp:300500}
test('voice bridge gate rejects production, alternate host, shared secret and nonisolated database',()=>{
 assert.ok(bridge.privateZariaConfig(origin,cfg))
 assert.ok(bridge.privateZariaMember(origin,cfg.CS_ZARIA_PREVIEW_QA_USER_IDS,cfg))
 assert.equal(bridge.privateZariaMember(origin,'30000000-0000-0000-0000-000000000000',cfg),null)
 assert.equal(bridge.privateZariaMember(origin,null,cfg),null)
 assert.equal(bridge.privateZariaConfig('https://other.vercel.app',cfg),null)
 for(const broken of [{VERCEL_ENV:'production'},{CS_ZARIA_PREVIEW_BRIDGE:'false'},{CS_ZARIA_PREVIEW_QA_USER_IDS:''},
 {CS_ZARIA_LIVEKIT_VERIFIED_VOICE_MODEL:'wrong'},{CS_LIVEKIT_BRIDGE_SECRET:cfg.CS_ZARIA_PREVIEW_BRIDGE_SECRET},
 {NEXT_PUBLIC_SUPABASE_URL:'https://separate.supabase.co'}])assert.equal(bridge.privateZariaConfig(origin,{...cfg,...broken}),null)
})
test('stable preview branch alias survives redeploy only within the pinned project and Git ref',()=>{
 const expectedHost='isolated-zaria-git-private-qa.vercel.app'
 const stable={...cfg,CS_ZARIA_PREVIEW_EXPECTED_HOST:expectedHost,VERCEL_BRANCH_URL:expectedHost,
  CS_ZARIA_PREVIEW_EXPECTED_PROJECT_ID:'prj_zaria123',VERCEL_PROJECT_ID:'prj_zaria123',
  CS_ZARIA_PREVIEW_EXPECTED_GIT_REF:'feat/zaria-private-qa',VERCEL_GIT_COMMIT_REF:'feat/zaria-private-qa'}
 const request='https://'+expectedHost
 for(const VERCEL_URL of ['generated-old.vercel.app','generated-new.vercel.app',undefined])
  assert.equal(bridge.privateZariaConfig(request,{...stable,VERCEL_URL}).scope,expectedHost)
 for(const denied of [{VERCEL_ENV:'production'},{VERCEL_PROJECT_ID:'prj_other'},{VERCEL_GIT_COMMIT_REF:'main'},
  {VERCEL_BRANCH_URL:undefined},{VERCEL_BRANCH_URL:'other.vercel.app'},{CS_ZARIA_PREVIEW_EXPECTED_GIT_REF:undefined},
  {CS_ZARIA_PREVIEW_EXPECTED_PROJECT_ID:undefined}])
  assert.equal(bridge.privateZariaConfig(request,{...stable,...denied}),null)
 assert.equal(bridge.privateZariaConfig(origin,stable),null)
})
test('voice grant rejects wrong audience, identity, room, deployment, duration, expiry or signature',()=>{
 const secret=cfg.CS_ZARIA_PREVIEW_BRIDGE_SECRET
 const token=bridge.signZariaGrant(grant,secret)
 assert.deepEqual(bridge.verifyZariaGrant(token,secret,cfg.VERCEL_URL,bridge.PREVIEW_AUDIENCE,600),grant)
 assert.equal(bridge.verifyZariaGrant(token,secret,'other.vercel.app',bridge.PREVIEW_AUDIENCE,600),null)
 assert.equal(bridge.verifyZariaGrant(token+'.extra',secret,cfg.VERCEL_URL,bridge.PREVIEW_AUDIENCE,600),null)
 assert.equal(bridge.verifyZariaGrant(token,secret,cfg.VERCEL_URL,bridge.PREVIEW_AUDIENCE,300500),null)
 for(const broken of [{audience:'public'},{host:'laviche'},{room:'another-room'},{participantIdentity:'not-signed-in'},
 {exp:300501},{galleryWork:'//private'}])assert.equal(bridge.verifyZariaGrant(bridge.signZariaGrant({...grant,...broken},secret),secret,cfg.VERCEL_URL,bridge.PREVIEW_AUDIENCE,600),null)
})
test('production voice opens only for the exact production host, database and approved user allowlist',()=>{
 const host='www.cafe-sativa.com'
 const production={...validVoice,VERCEL_ENV:'production',VERCEL_PROJECT_PRODUCTION_URL:'virtual-cafe-sativa-glyph-protocol.vercel.app',
  CS_ZARIA_PRODUCTION_EXPECTED_HOST:host,CS_ZARIA_PRODUCTION_BRIDGE:'true',CS_LIVEKIT_ENABLED:'true',
  CS_ZARIA_PRODUCTION_BRIDGE_SECRET:'production-fixture-secret-at-least-32-chars',
  CS_ZARIA_PRODUCTION_USER_IDS:'20000000-0000-0000-0000-000000000000',
  NEXT_PUBLIC_SUPABASE_URL:'https://production.supabase.co',CS_ZARIA_PRODUCTION_SUPABASE_URL:'https://production.supabase.co',
  CS_ZARIA_DENY_PREVIEW_SUPABASE_URL:'https://isolated.supabase.co',
  CS_ZARIA_PRODUCTION_LIVEKIT_URL:'wss://dedicated-zaria.livekit.cloud',CS_ZARIA_PRODUCTION_LIVEKIT_EXPECTED_HOST:'dedicated-zaria.livekit.cloud',
  CS_ZARIA_PRODUCTION_LIVEKIT_API_KEY:'synthetic-prod-key',CS_ZARIA_PRODUCTION_LIVEKIT_API_SECRET:'synthetic-prod-secret',
  LIVEKIT_URL:'wss://shared-hosts.livekit.cloud',LIVEKIT_API_KEY:'synthetic-shared-key',LIVEKIT_API_SECRET:'synthetic-shared-secret'}
 const url='https://'+host, selected=bridge.privateZariaConfig(url,production)
 assert.equal(selected?.environment,'production')
 assert.equal(selected?.audience,bridge.PRODUCTION_AUDIENCE)
 assert.ok(bridge.privateZariaMember(url,production.CS_ZARIA_PRODUCTION_USER_IDS,production))
 assert.equal(bridge.privateZariaMember(url,'30000000-0000-0000-0000-000000000000',production),null)
 const visitor='30000000-0000-0000-0000-000000000000'
 assert.equal(bridge.zariaMemberAllowed(selected,visitor),false)
 const expansion={...production,CS_ZARIA_AUTHENTICATED_PUBLIC_VOICE:'true',CS_HOST_EVENT_ACCESS_ENABLED:'true'}
 assert.equal(bridge.zariaMemberAllowed(bridge.privateZariaConfig(url,expansion),visitor),true)
 assert.equal(bridge.zariaVoiceHistoryMember(url,visitor,production),null)
 assert.equal(bridge.zariaVoiceHistoryMember(url,visitor,expansion)?.environment,'production')
 assert.equal(bridge.privateZariaMember(url,visitor,expansion),null) // no QA quota exemption
 assert.equal(bridge.zariaVoiceHistoryMember(url,null,expansion),null)
 assert.equal(bridge.zariaVoiceHistoryMember(url,visitor,{...expansion,CS_HOST_EVENT_ACCESS_ENABLED:'false'}),null)
 assert.equal(bridge.zariaVoiceHistoryMember(origin,visitor,{...cfg,CS_ZARIA_AUTHENTICATED_PUBLIC_VOICE:'true',CS_HOST_EVENT_ACCESS_ENABLED:'true'}),null)
 assert.equal(bridge.zariaVoiceHistoryMember(origin,cfg.CS_ZARIA_PREVIEW_QA_USER_IDS,cfg)?.environment,'preview')
 assert.equal(bridge.zariaMemberAllowed(bridge.privateZariaConfig(url,expansion),null),false)
 assert.equal(bridge.zariaMemberAllowed(bridge.privateZariaConfig(url,expansion),'not-a-uuid'),false)
 assert.equal(bridge.zariaMemberAllowed(bridge.privateZariaConfig(url,{...expansion,CS_HOST_EVENT_ACCESS_ENABLED:'false'}),visitor),false)
 assert.equal(bridge.zariaMemberAllowed(bridge.privateZariaConfig(origin,{...cfg,CS_ZARIA_AUTHENTICATED_PUBLIC_VOICE:'true',CS_HOST_EVENT_ACCESS_ENABLED:'true'}),visitor),false)
 for(const broken of [{VERCEL_ENV:'preview'},{CS_ZARIA_PRODUCTION_EXPECTED_HOST:'cafe-sativa.com'},
  {CS_ZARIA_PRODUCTION_USER_IDS:''},{NEXT_PUBLIC_SUPABASE_URL:'https://isolated.supabase.co'},
  {CS_ZARIA_PRODUCTION_LIVEKIT_URL:'wss://shared-hosts.livekit.cloud'}])
  assert.equal(bridge.privateZariaConfig(url,{...production,...broken}),null)
})
test('worker wire body has no override fields, v1 speech is plain and bounded',()=>{
 const req={version:bridge.VERSION,room:grant.room}
 assert.ok(bridge.parseZariaBridgeBody(req,'admit'))
 assert.equal(bridge.parseZariaBridgeBody({...req,user_id:grant.userId},'admit'),null)
 const turn={...req,utterance:'What is this piece? ',event_id:grant.nonce}
 assert.equal(bridge.parseZariaBridgeBody(turn,'turn').utterance,'What is this piece?')
 assert.equal(bridge.parseZariaBridgeBody({...turn,selection:'internal'},'turn'),null)
 assert.equal(bridge.parseZariaBridgeBody({...turn,utterance:'a'.repeat(1601)},'turn'),null)
 assert.equal(bridge.zariaSpeech('See [Artwork](/gallery/current) **now**.'),'See Artwork now.')
 assert.ok(bridge.zariaSpeech('word '.repeat(350)).length<=600)
})
test('admit HTTP checks ownership and room with no model or database turn mutation',async()=>{
 const now=Date.now(), mockCalls={reads:0,model:0,rpc:0}
 let owned=true, availability=true
 const ownedRow={user_id:grant.userId,session_id:null,host_agent:'zaria',ended_at:null}
 const handler=compile('lib/gallery/zaria-voice-v1-handler.ts',{
  '@anthropic-ai/sdk':{default:class{constructor(){mockCalls.model++;throw Error('No provider allowed')}}},
  '@/lib/supabase/admin':{createAdminClient(){return{from(){return{select(){return this},eq(){return this},async maybeSingle(){mockCalls.reads++;return{data:owned?ownedRow:null}}}},rpc(){mockCalls.rpc++;throw Error('Not allowed on admission')}}}},
  '@/lib/concierge/conversation-access':compile('lib/concierge/conversation-access.ts'),
  '@/lib/content/concierge-canon':{canonicalConciergeHost:async()=>({voiceId:policy.ZARIA_VOICE.id})},
  '@/lib/concierge/history':{},'@/lib/concierge/personas':{},'@/lib/concierge/response-engine':{},
  '@/lib/events/stage-host-availability':{stageHostIsPerforming:()=>false},
  '@/lib/events/host-interaction-authority':{hostEventPolicyEnabled:()=>false,resolveHostInteraction:async()=>{throw Error('Event registry must be opt-in')}},
  './zaria-answer':{},'./zaria':policy,'./zaria-guest-identity':{guestVoiceGrantSecret:()=>null},'./zaria-voice-v1':{...bridge,privateZariaConfig:url=>availability?bridge.privateZariaConfig(url,cfg):null},
 })
 const token=bridge.signZariaGrant({...grant,iat:now,exp:now+180000},cfg.CS_ZARIA_PREVIEW_BRIDGE_SECRET)
 const req=(body={},headers={})=>new Request(origin+'/api/concierge/zaria/voice-v1/admit',{method:'POST',
  headers:{authorization:'Bearer '+token,'content-type':'application/json',...headers},
  body:JSON.stringify({version:bridge.VERSION,room:grant.room,...body})})
 assert.equal((await handler.zariaBridge(req({},{origin}),'admit')).status,403)
 assert.equal((await handler.zariaBridge(req({room:'cs-10000000-0000-0000-0000-000000000009'}),'admit')).status,403)
 assert.equal(mockCalls.reads,0)
 assert.equal((await (await handler.zariaBridge(req(),'admit')).json()).participant_identity,grant.participantIdentity)
 owned=false
 assert.equal((await handler.zariaBridge(req(),'admit')).status,403)
 availability=false
 assert.equal((await handler.zariaBridge(req(),'admit')).status,404)
 assert.deepEqual(mockCalls,{reads:2,model:0,rpc:0})
})

test('requires dedicated scoped LiveKit config and blocks every shared-host fallback',()=>{
 assert.deepEqual(bridge.privateZariaConfig(origin,cfg).livekit,{
  url:cfg.CS_ZARIA_PREVIEW_LIVEKIT_URL,key:cfg.CS_ZARIA_PREVIEW_LIVEKIT_API_KEY,secret:cfg.CS_ZARIA_PREVIEW_LIVEKIT_API_SECRET,
 })
 for(const broken of [
  {CS_ZARIA_PREVIEW_LIVEKIT_URL:undefined},{CS_ZARIA_PREVIEW_LIVEKIT_API_KEY:undefined},{CS_ZARIA_PREVIEW_LIVEKIT_API_SECRET:undefined},
  {CS_ZARIA_PREVIEW_LIVEKIT_EXPECTED_HOST:undefined},{CS_ZARIA_PREVIEW_LIVEKIT_URL:'wss://wrong.livekit.cloud'},
  {CS_ZARIA_PREVIEW_LIVEKIT_API_KEY:cfg.LIVEKIT_API_KEY},{CS_ZARIA_PREVIEW_LIVEKIT_API_SECRET:cfg.LIVEKIT_API_SECRET},
  {LIVEKIT_URL:cfg.CS_ZARIA_PREVIEW_LIVEKIT_URL},{CS_ZARIA_PREVIEW_LIVEKIT_URL:cfg.CS_ZARIA_PREVIEW_LIVEKIT_URL+'/other'},
  {CS_ZARIA_PREVIEW_LIVEKIT_URL:'https://dedicated-zaria.livekit.cloud'},
 ])assert.equal(bridge.privateZariaConfig(origin,{...cfg,...broken}),null)
})

test('session endpoint signs Zaria admission only with the isolated key and chooses the existing shared host independently',async()=>{
 const availableEnv={...cfg,CS_LIVEKIT_BRIDGE_SECRET:'synthetic unrelated voice bridge'}
 const saved=Object.fromEntries(Object.keys(availableEnv).map(key=>[key,process.env[key]]))
 for(const [key,value] of Object.entries(availableEnv))process.env[key]=value
 let user={id:grant.userId,is_anonymous:false}
 let selectedHost='zaria'
 const signatures=[]
 class Token{
  constructor(key,secret,opts){this.key=key;this.secret=secret;this.opts=opts}
  addGrant(value){this.grant=value}
  async toJwt(){signatures.push({key:this.key,secret:this.secret,room:this.grant.room,agent:this.roomConfig.agents[0].agentName});return 'synthetic-session-token'}
 }
 class Config{constructor(v){Object.assign(this,v)}}
 const session=compile('app/api/concierge/livekit/session/route.ts',{
  '@/lib/gallery/zaria':policy,'@/lib/gallery/zaria-voice-v1':bridge,'@/lib/gallery/zaria-guest-identity':{guestVoiceGrantSecret:()=>null},'@/lib/gallery/zaria-answer':{zariaGrounding:async()=>({links:[]})},
  'livekit-server-sdk':{AccessToken:Token,RoomConfiguration:Config,RoomAgentDispatch:Config,TrackSource:{MICROPHONE:1}},
  '@/lib/supabase/server':{createClient:()=>({auth:{getUser:async()=>({data:{user}})}})},
  '@/lib/supabase/admin':{createAdminClient:()=>({from:()=>({select(){return this},eq(){return this},async maybeSingle(){return{data:{user_id:grant.userId,session_id:null,host_agent:selectedHost,ended_at:null}}}})})},
  '@/lib/content/concierge-canon':{canonicalConciergeHost:async()=>({voiceId:policy.ZARIA_VOICE.id})},
  '@/lib/concierge/conversation-access':compile('lib/concierge/conversation-access.ts'),
  '@/lib/concierge/livekit-session':grants,
  '@/lib/events/stage-host-availability':{stageHostIsPerforming:()=>false},
  '@/lib/events/host-interaction-authority':{hostEventPolicyEnabled:()=>false,resolveHostInteraction:async()=>{throw Error('Event registry must be opt-in')}},
 })
 const makeRequest=()=>new Request(origin+'/api/concierge/livekit/session',{method:'POST',
  headers:{origin,'content-type':'application/json'},body:JSON.stringify({host:selectedHost,conversation_id:grant.conversationId})})
 try{
  assert.equal((await session.GET(new Request(origin+'/api/concierge/livekit/session?host=zaria'))).status,200)
  const allowed=await session.POST(makeRequest())
  assert.equal(allowed.status,201)
  assert.equal((await allowed.json()).server_url,cfg.CS_ZARIA_PREVIEW_LIVEKIT_URL)
  assert.deepEqual({...signatures[0],room:'ignored'},{key:cfg.CS_ZARIA_PREVIEW_LIVEKIT_API_KEY,secret:cfg.CS_ZARIA_PREVIEW_LIVEKIT_API_SECRET,room:'ignored',agent:'cafe-sativa-zaria'})
  user={...user,is_anonymous:true}
  assert.equal((await session.POST(makeRequest())).status,403)
  assert.equal((await (await session.GET(new Request(origin+'/api/concierge/livekit/session?host=zaria'))).json()).available,false)
  user={...user,is_anonymous:false}
  process.env.CS_ZARIA_PREVIEW_LIVEKIT_URL=cfg.LIVEKIT_URL
  assert.equal((await session.POST(makeRequest())).status,503)
  assert.equal(signatures.length,1)
  selectedHost='laviche'
  const shared=await session.POST(makeRequest())
  assert.equal(shared.status,201)
  assert.equal((await shared.json()).server_url,cfg.LIVEKIT_URL)
  assert.equal(signatures[1].key,cfg.LIVEKIT_API_KEY)
  assert.equal(signatures[1].agent,'cafe-sativa-hosts')
 }finally{
  for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value}
 }
})


test('Zaria renders the public approved portrait derivative and keeps generated Markdown out of the chat bubble',()=>{
  assert.equal(policy.ZARIA_DISPLAY_PORTRAIT,'https://www.cafe-sativa.com/api/gallery/zaria-portrait')
  assert.equal(policy.zariaChatDisplay('*[Explore the Gallery](/gallery)** — first stop'), 'Explore the Gallery — first stop')
  assert.equal(policy.zariaChatDisplay('## Try this\n\n**An artwork** and _its artist_.'), 'Try this\n\nAn artwork and its artist.')
  assert.equal(policy.zariaChatDisplay('[Safe link label](https://untrusted.invalid)'), 'Safe link label')
  assert.match(fs.readFileSync('app/ask/page.tsx','utf8'),/avatar: ZARIA_DISPLAY_PORTRAIT/)
})

test('Zaria voice history is owner and conversation scoped across grant renewal, with bounded mode-specific reads',async()=>{
 const helper=compile('lib/gallery/zaria-answer.ts',{'./zaria-catalog':d})
 for(const [environment,table] of [['production','zaria_voice_turns'],['preview','zaria_preview_voice_turns']]){
  const calls=[]
  const query={select(...v){calls.push(['select',...v]);return this},eq(...v){calls.push(['eq',...v]);return this},not(...v){calls.push(['not',...v]);return this},order(...v){calls.push(['order',...v]);return this},limit(n){calls.push(['limit',n]);return Promise.resolve({data:[]})}}
  const result=await helper.loadZariaVoiceHistory({from(name){calls.push(['from',name]);return query}},environment,grant.userId,grant.conversationId)
  assert.deepEqual(result,{data:[]})
  assert.deepEqual(calls,[['from',table],['select','utterance,speech,created_at'],['eq','conversation_id',grant.conversationId],['eq','user_id',grant.userId],['not','speech','is',null],['order','created_at',{ascending:false}],['order','event_id',{ascending:false}],['limit',7]])
 }
})
test('Zaria merges text and voice history without pending reservations or reversed voice pairs',()=>{
 const helper=compile('lib/gallery/zaria-answer.ts',{'./zaria-catalog':d})
 const stamp=n=>'2026-11-29T12:0'+n+':00Z'
 const result=helper.mergeZariaVoiceHistory([{role:'user',content:'text question',created_at:stamp(2)},{role:'assistant',content:'text answer',created_at:stamp(2)}],[
  {utterance:'pending',speech:null,created_at:stamp(4)},
  {utterance:'new voice question',speech:'new voice answer',created_at:stamp(3)},
  {utterance:'first voice question',speech:'first voice answer',created_at:stamp(1)}
 ])
 assert.deepEqual(result.map(m=>m.content),['first voice question','first voice answer','text question','text answer','new voice question','new voice answer'])
 assert.deepEqual(result.map(m=>m.role),['user','assistant','user','assistant','user','assistant'])
 assert.match(fs.readFileSync('lib/gallery/zaria-voice-v1-handler.ts','utf8'),/loadZariaVoiceHistory\(db,config.environment,member!\.userId,grant.conversationId\)/)
 assert.match(fs.readFileSync('app/api/concierge/route.ts','utf8'),/loadZariaVoiceHistory\(admin, voiceHistoryMember.environment, userId, conversationId!\)/)
 assert.match(fs.readFileSync('app/api/concierge/route.ts','utf8'),/!userData\?\.user\?\.is_anonymous\s*\? zariaVoiceHistoryMember\(req.url,userId\) : null/))
})


const guestIdentity=compile('lib/gallery/zaria-guest-identity.ts',{'./zaria-voice-v1':bridge,'./zaria':policy})
test('guest identities are separately signed, random, host-scoped and expire',()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const first=guestIdentity.issueGuestIdentity(secret,1000)
 const second=guestIdentity.issueGuestIdentity(secret,1000)
 assert.notEqual(first.identity.sessionId,second.identity.sessionId)
 assert.deepEqual(guestIdentity.verifyGuestIdentity(first.token,secret,1000),first.identity)
 assert.equal(guestIdentity.verifyGuestIdentity(first.token,secret,999),null)
 assert.equal(guestIdentity.verifyGuestIdentity(first.token,secret,first.identity.exp),null)
 assert.equal(guestIdentity.verifyGuestIdentity(first.token+'x',secret,1001),null)
 assert.equal(guestIdentity.verifyGuestIdentity(first.token,'another-secret-that-is-long-enough',1001),null)
 assert.equal(guestIdentity.verifyGuestIdentity(bridge.signZariaGrant(grant,secret),secret,1001),null)
 const header=guestIdentity.guestCookieHeader(first.token,guestIdentity.GUEST_TTL_MS)
 assert.ok(header.startsWith('__Host-cs-zaria-guest='))
 assert.match(header,/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900$/)
 assert.throws(()=>guestIdentity.guestCookieHeader(first.token,guestIdentity.GUEST_TTL_MS+1))
})
test('guest identity remains disabled by default, in previews and without separate event authority',()=>{
 const key='guest-test-only-secret-not-used-for-bridge'
 const env={VERCEL_ENV:'production',CS_ZARIA_GUEST_VOICE_ENABLED:'true',CS_HOST_EVENT_ACCESS_ENABLED:'true',CS_ZARIA_GUEST_IDENTITY_SECRET:key}
 assert.equal(guestIdentity.guestIdentitySecret(env),key)
 for(const changes of [{VERCEL_ENV:'preview'},{CS_ZARIA_GUEST_VOICE_ENABLED:'false'},{CS_HOST_EVENT_ACCESS_ENABLED:'false'},{CS_ZARIA_GUEST_IDENTITY_SECRET:'short'},{CS_ZARIA_PRODUCTION_BRIDGE_SECRET:key},{CS_ZARIA_PREVIEW_BRIDGE_SECRET:key},{CS_LIVEKIT_BRIDGE_SECRET:key}])assert.equal(guestIdentity.guestIdentitySecret({...env,...changes}),null)
 assert.equal(guestIdentity.guestIdentitySecret({}),null)
})

test('guest bootstrap requires exact same production origin and an unambiguous signed cookie',()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const {identity,token}=guestIdentity.issueGuestIdentity(secret,1000)
 const req=(cookie,origin='https://www.cafe-sativa.com',url='https://www.cafe-sativa.com/api/concierge/zaria/guest')=>new Request(url,{headers:{cookie,origin}})
 const name=guestIdentity.GUEST_COOKIE
 assert.equal(guestIdentity.guestRequestOriginAllowed(req(name+'='+token)),true)
 assert.equal(guestIdentity.guestRequestOriginAllowed(req('', 'https://elsewhere.test')),false)
 assert.equal(guestIdentity.guestRequestOriginAllowed(req('', 'https://www.cafe-sativa.com','https://other.vercel.app')),false)
 assert.equal(guestIdentity.guestRequestOriginAllowed(new Request('https://www.cafe-sativa.com')),false)
 assert.deepEqual(guestIdentity.readGuestIdentity(req('other=1; '+name+'='+token),secret,1001),identity)
 for(const cookie of ['',name+'=invalid',name+'='+token+'; '+name+'='+token,name+'='+token+'; other='+'x'.repeat(17000)])assert.equal(guestIdentity.readGuestIdentity(req(cookie),secret,1001),null)
 assert.equal(guestIdentity.readGuestIdentity(req(name+'='+token),secret,identity.exp),null)
})

test('guest bootstrap remains off without explicit production canary and guest gates; event denial issues no identity',async()=>{
 let authCalls=0, decisionCalls=0, user=null, authError=null, enabled=false, allowed=true, configured=true
 const secret='guest-test-only-secret-not-used-for-bridge'
 const route=compile('app/api/concierge/zaria/guest/route.ts',{
  '@/lib/supabase/server':{createClient:()=>({auth:{getUser:async()=>{authCalls++;return {data:{user},error:authError}}}})},
  '@/lib/events/host-interaction-authority':{resolveHostInteraction:async(host,signedIn)=>{decisionCalls++;assert.equal(host,'zaria');assert.equal(signedIn,false);return allowed?{allowed:true}:{allowed:false,status:401,code:'host_event_sign_in',message:'Busy',offerSignIn:true}}},
  '@/lib/gallery/zaria-guest-identity':{...guestIdentity,guestIdentitySecret:()=>enabled?secret:null},
  '@/lib/gallery/zaria-voice-v1':{privateZariaConfig:()=>configured?{}:null}
 })
 const req=(cookie='',origin='https://www.cafe-sativa.com')=>new Request('https://www.cafe-sativa.com/api/concierge/zaria/guest',{method:'POST',headers:{origin,cookie}})
 assert.equal((await route.POST(req('', 'https://other.test'))).status,403)
 assert.equal((await route.POST(req())).status,404)
 assert.equal(authCalls,0)
 enabled=true;configured=false
 assert.equal((await route.POST(req())).status,404)
 assert.equal(authCalls,0)
 configured=true;authError={name:'OtherAuthError'}
 assert.equal((await route.POST(req())).status,503)
 authError=null;user={id:'member'}
 assert.equal((await route.POST(req())).status,409)
 user=null;allowed=false
 const denied=await route.POST(req())
 assert.equal(denied.status,401)
 assert.equal(denied.headers.get('set-cookie'),null)
 assert.equal((await denied.json()).code,'host_event_sign_in')
 allowed=true
 const created=await route.POST(req())
 assert.equal(created.status,201)
 const cookie=created.headers.get('set-cookie').split(';')[0]
 const identity=await created.json()
 assert.equal(guestIdentity.readGuestIdentity(req(cookie),secret).sessionId,identity.session_id)
 const resumed=await route.POST(req(cookie))
 assert.equal(resumed.status,200)
 assert.equal(resumed.headers.get('set-cookie'),null)
 assert.deepEqual(await resumed.json(),identity)
 allowed=false
 assert.equal((await route.POST(req(cookie))).status,401)
 assert.equal(decisionCalls,4)
})

test('guest browser IDs are not database owner IDs and cookie-bound ownership cannot be spoofed',()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const a=guestIdentity.issueGuestIdentity(secret,1000)
 const b=guestIdentity.issueGuestIdentity(secret,1000)
 const req=(token,origin='https://www.cafe-sativa.com')=>new Request('https://www.cafe-sativa.com/api/concierge',{method:'POST',headers:{origin,cookie:guestIdentity.GUEST_COOKIE+'='+token}})
 const owner=guestIdentity.guestConversationOwner(a.identity,secret)
 assert.match(owner,/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
 assert.notEqual(owner,a.identity.sessionId)
 assert.notEqual(owner,guestIdentity.guestConversationOwner(b.identity,secret))
 assert.notEqual(owner,guestIdentity.guestConversationOwner(a.identity,'another-secret-that-is-long-enough'))
 assert.equal(guestIdentity.resolveGuestConversationOwner(req(a.token),a.identity.sessionId,secret,1001),owner)
 for(const id of [owner,b.identity.sessionId,undefined])assert.equal(guestIdentity.resolveGuestConversationOwner(req(a.token),id,secret,1001),null)
 assert.equal(guestIdentity.resolveGuestConversationOwner(req(b.token),a.identity.sessionId,secret,1001),null)
 assert.equal(guestIdentity.resolveGuestConversationOwner(req(a.token,'https://other.test'),a.identity.sessionId,secret,1001),null)
 assert.equal(guestIdentity.resolveGuestConversationOwner(req(a.token),a.identity.sessionId,secret,a.identity.exp),null)
})


test('guest room bearer is independently scoped, expires with its cookie and cannot authenticate as member',()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const a=guestIdentity.issueGuestIdentity(secret,1000)
 const input={room:grant.room,participantIdentity:grant.participantIdentity,conversationId:grant.conversationId,nonce:grant.nonce,galleryWork:null}
 const issued=guestIdentity.issueGuestVoiceGrant(a.identity,secret,input,a.identity.exp-2000)
 const verify=(token=issued.token,now=a.identity.exp-1000,scope='www.cafe-sativa.com',audience=bridge.PRODUCTION_AUDIENCE)=>guestIdentity.verifyGuestVoiceGrant(token,secret,scope,audience,now)
 assert.equal(issued.grant.exp,a.identity.exp)
 assert.equal(issued.grant.ownerId,guestIdentity.guestConversationOwner(a.identity,secret))
 assert.equal('userId' in issued.grant,false)
 assert.deepEqual(verify(),issued.grant)
 assert.equal(verify(issued.token,a.identity.exp),null)
 assert.equal(verify(issued.token,a.identity.exp-2001),null)
 assert.equal(verify(issued.token+'x'),null)
 assert.equal(verify(a.token),null)
 assert.equal(verify(issued.token,a.identity.exp-1000,'preview.vercel.app'),null)
 assert.equal(verify(issued.token,a.identity.exp-1000,'www.cafe-sativa.com',bridge.PREVIEW_AUDIENCE),null)
 assert.equal(bridge.verifyZariaGrant(issued.token,secret,'www.cafe-sativa.com',bridge.PRODUCTION_AUDIENCE,a.identity.exp-1000),null)
 assert.equal(guestIdentity.verifyGuestIdentity(issued.token,secret,a.identity.exp-1000),null)
 assert.throws(()=>guestIdentity.issueGuestVoiceGrant(a.identity,secret,input,a.identity.exp))
 assert.throws(()=>guestIdentity.issueGuestVoiceGrant(a.identity,secret,{...input,room:'invalid'},1001))
 assert.equal(guestIdentity.issueGuestVoiceGrant(a.identity,secret,input,1001).grant.exp,1001+bridge.TTL_MS)
})
test('guest room bearer requires separate explicit admission switch and never accepts preview',()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const env={VERCEL_ENV:'production',CS_ZARIA_GUEST_VOICE_ENABLED:'true',CS_HOST_EVENT_ACCESS_ENABLED:'true',CS_ZARIA_GUEST_IDENTITY_SECRET:secret}
 assert.equal(guestIdentity.guestVoiceGrantSecret(env),null)
 assert.equal(guestIdentity.guestVoiceGrantSecret({...env,CS_ZARIA_GUEST_ROOM_ADMISSION:'true'}),secret)
 assert.equal(guestIdentity.guestVoiceGrantSecret({...env,CS_ZARIA_GUEST_ROOM_ADMISSION:'true',VERCEL_ENV:'preview'}),null)
 assert.equal(guestIdentity.guestVoiceGrantSecret({...env,CS_ZARIA_GUEST_ROOM_ADMISSION:'true',CS_HOST_EVENT_ACCESS_ENABLED:'false'}),null)
})


test('guest bridge verifies reservation and event access before admitting, and rechecks at turn entry',async()=>{
 const secret='guest-test-only-secret-not-used-for-bridge'
 const now=Date.now()
 const {identity}=guestIdentity.issueGuestIdentity(secret,now)
 const issued=guestIdentity.issueGuestVoiceGrant(identity,secret,{room:grant.room,participantIdentity:grant.participantIdentity,conversationId:grant.conversationId,nonce:grant.nonce,galleryWork:null},now)
 const owner=issued.grant.ownerId
 let roomActive=true,owned=true,eventAllowed=true,gate=true,model=0,rpc=0
 const handler=compile('lib/gallery/zaria-voice-v1-handler.ts',{
  '@anthropic-ai/sdk':{default:class{constructor(){model++;throw Error('No provider allowed')}}},
  '@/lib/supabase/admin':{createAdminClient:()=>({from(table){
    const checks={}
    return {select(){return this},eq(k,v){checks[k]=v;return this},is(){return this},gt(){return this},async maybeSingle(){
      if(table==='host_conversations')return {data:{user_id:null,session_id:owned?owner:'other',host_agent:'zaria',ended_at:null}}
      assert.equal(table,'zaria_guest_voice_rooms')
      assert.equal(checks.nonce,grant.nonce);assert.equal(checks.guest_session_id,owner);assert.equal(checks.conversation_id,grant.conversationId)
      return {data:roomActive?{nonce:grant.nonce}:null}
    }}
  },rpc(){rpc++;throw Error('No reservation expected')}})},
  '@/lib/concierge/conversation-access':compile('lib/concierge/conversation-access.ts'),
  '@/lib/content/concierge-canon':{canonicalConciergeHost:async()=>({voiceId:policy.ZARIA_VOICE.id})},
  '@/lib/concierge/history':{},'@/lib/concierge/personas':{},'@/lib/concierge/response-engine':{},
  '@/lib/events/stage-host-availability':{stageHostIsPerforming:()=>false},
  '@/lib/events/host-interaction-authority':{hostEventPolicyEnabled:()=>true,resolveHostInteraction:async(host,signedIn)=>{assert.equal(host,'zaria');assert.equal(signedIn,false);return eventAllowed?{allowed:true}:{allowed:false,code:'host_event_sign_in',status:401}}},
  './zaria-answer':{},'./zaria':policy,'./zaria-guest-identity':{...guestIdentity,guestVoiceGrantSecret:()=>gate?secret:null},
  './zaria-voice-v1':{...bridge,privateZariaConfig:()=>({environment:'production',secret:'separate-member-grant-signing-secret',scope:'www.cafe-sativa.com',audience:bridge.PRODUCTION_AUDIENCE,members:[]})}
 })
 const req=(op='admit')=>new Request('https://www.cafe-sativa.com/api/concierge/zaria/voice-v1/'+op,{method:'POST',headers:{authorization:'Bearer '+issued.token,'content-type':'application/json'},body:JSON.stringify({version:bridge.VERSION,room:grant.room,...(op==='turn'?{event_id:grant.nonce,utterance:'Show me a painting'}:{})})})
 assert.equal((await handler.zariaBridge(req(),'admit')).status,200)
 roomActive=false
 assert.equal((await handler.zariaBridge(req(),'admit')).status,403)
 roomActive=true;owned=false
 assert.equal((await handler.zariaBridge(req(),'admit')).status,403)
 owned=true;eventAllowed=false
 const denied=await handler.zariaBridge(req('turn'),'turn')
 assert.equal(denied.status,401);assert.equal((await denied.json()).code,'host_event_sign_in')
 gate=false
 assert.equal((await handler.zariaBridge(req(),'admit')).status,401)
 assert.equal(model,0);assert.equal(rpc,0)
})
