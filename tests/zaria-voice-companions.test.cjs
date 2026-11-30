const test=require('node:test'), assert=require('node:assert/strict')
const fs=require('node:fs'), vm=require('node:vm'), ts=require('typescript')
const ParticipantKind={STANDARD:0,AGENT:4}, c={exports:{},TextDecoder,require:()=>({ParticipantKind})}
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/concierge/live-voice-client.ts','utf8'),{
 compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,c)
const parse=c.exports.parseGalleryVoiceLinks
const topic='cafe-sativa.zaria.gallery-links.v1'
const user={kind:0,attributes:{'lk.agent.name':'cafe-sativa-zaria'}}
const agent={kind:4,attributes:{'lk.agent.name':'cafe-sativa-zaria'}}
const packet=(sequence=3,path='/gallery/blue-hour')=>Buffer.from(JSON.stringify({sequence,links:[{label:'Blue Hour',path}]}))
test('named LiveKit agent only, no guest metadata or avatar impersonation',()=>{
 assert.equal(parse(packet(),user,topic,0),null)
 assert.equal(parse(packet(),undefined,topic,0),null)
 assert.equal(parse(packet(),{...agent,attributes:{'lk.agent.name':'another-host'}},topic,0),null)
 assert.equal(parse(packet(),{...agent,attributes:{...agent.attributes,'lk.publish_on_behalf':'other'}},topic,0),null)
 assert.equal(parse(packet(),agent,'other',0),null)
 assert.equal(parse(packet(),agent,topic,0).links[0].path,'/gallery/blue-hour')
})
test('stale packet after interruption stays hidden; links never leave Gallery',()=>{
 assert.equal(parse(packet(3),agent,topic,3),null)
 const clear=Buffer.from(JSON.stringify({sequence:4,links:[]}))
 assert.equal(parse(clear,agent,topic,3).links.length,0)
 assert.equal(parse(packet(3),agent,topic,4),null)
 for(const path of ['//evil.test/gallery','/gallery/../checkout','/gallery/%2f','/gallery?url=foo','https://evil.test','/gallery/fake/manage'])
   assert.equal(parse(packet(5,path),agent,topic,4),null)
 assert.equal(parse(Buffer.from([255]),agent,topic,4),null)
 assert.equal(parse(Buffer.alloc(2050),agent,topic,4),null)
})


// Provider-free render fixture; actual browser/device transition acceptance is separate.
function renderNotice(notice, signedIn) {
 const values=[false,true,notice,false,'idle','',[]]
 const jsx=(type,props)=>({type,props})
 const context={exports:{},require(id){
   if(id==='react')return {useState:()=>[values.shift(),()=>{}],useEffect:()=>{},useRef:v=>({current:v})}
   if(id==='react/jsx-runtime')return {jsx,jsxs:jsx,Fragment:'fragment'}
   throw Error('Unexpected dependency: '+id)
 }}
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('components/LiveVoiceConversation.tsx','utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
 }).outputText,context)
 return context.exports.default({host:'zaria',conversationId:null,signedIn,onStart(){},onActive(){}})
}
function nodes(value) {
 if(Array.isArray(value))return value.flatMap(nodes)
 if(!value||typeof value!=='object')return []
 return [value,...nodes(value.props?.children)]
}
test('event-busy voice notice provides Gallery sign-in only to anonymous visitors',()=>{
 const guest=nodes(renderNotice('host_event_sign_in',false))
 assert.ok(guest.some(n=>n.props?.role==='status'&&/busy with a live event/.test(n.props.children)))
 assert.ok(guest.some(n=>n.type==='a'&&n.props.href==='/auth/signin?redirect=%2Fgallery'))
 assert.ok(guest.some(n=>n.type==='a'&&n.props.href==='/gallery'&&n.props.children==='Continue exploring'))
 assert.ok(!nodes(renderNotice('host_event_sign_in',true)).some(n=>n.type==='a'))
})
test('performing or unknown event status does not promise text access or sign-in',()=>{
 for(const code of ['host_performing','host_status_unavailable']) {
  const items=nodes(renderNotice(code,false))
  assert.ok(!items.some(n=>n.type==='a'))
  assert.ok(!items.some(n=>n.props?.role==='status'&&/chat with Zaria by text/.test(n.props.children)))
 }
 assert.ok(nodes(renderNotice(null,false)).some(n=>n.props?.role==='status'&&/chat with Zaria by text/.test(n.props.children)))
})


test('Zaria retries transient availability failures and recovers without reload',async()=>{
 const effects=[], states=[], timers=new Map(), cleared=[], listeners=new Map()
 let requests=0, timerId=0
 const jsx=(type,props)=>({type,props})
 const context={exports:{},AbortController,Map,
   document:{hidden:false,addEventListener:(k,v)=>listeners.set(k,v),removeEventListener:k=>listeners.delete(k)},
   fetch:async()=>{requests++;if(requests===1)return {ok:false};return {ok:true,json:async()=>({available:true})}},
   setTimeout:(fn,ms)=>{const id=++timerId;timers.set(id,{fn,ms});return id},
   clearTimeout:id=>{cleared.push(id);timers.delete(id)},
   require(id){
     if(id==='react')return {useState:v=>{const i=states.length;states.push(v);return [v,n=>states[i]=n]},useEffect:f=>effects.push(f),useRef:v=>({current:v})}
     if(id==='react/jsx-runtime')return {jsx,jsxs:jsx,Fragment:'fragment'}
     throw Error('Unexpected dependency: '+id)
   }
 }
 vm.runInNewContext(ts.transpileModule(fs.readFileSync('components/LiveVoiceConversation.tsx','utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}
 }).outputText,context)
 context.exports.default({host:'zaria',conversationId:null,signedIn:true,onStart(){},onActive(){}})
 const cleanup=effects[0]()
 await new Promise(resolve=>setImmediate(resolve))
 assert.equal(states[0],false)
 assert.equal(states[2],'host_status_unavailable')
 assert.equal(timers.size,1)
 const retry=[...timers.values()][0]
 assert.equal(retry.ms,30000)
 await retry.fn()
 assert.equal(states[0],true)
 assert.equal(states[2],null)
 assert.equal(requests,2)
 cleanup()
 assert.equal(timers.size,0)
 assert.equal(listeners.size,0)
})
