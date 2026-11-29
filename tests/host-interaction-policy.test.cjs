const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript')
const assert = require('node:assert/strict'), { test } = require('node:test')
const scope = { exports: {}, Date, Number }
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/events/host-interaction-policy.ts','utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, scope)
const decide = scope.exports.hostInteractionPolicy
const assignments = [
  { host: 'ahnika', role: 'performing', startsAt: 100, endsAt: 200 },
  { host: 'laviche', role: 'involved', startsAt: 90, endsAt: 250 }
]
test('anonymous and signed-in visitors can use unrelated hosts during show', () => {
  for (const host of ['zaria', 'ginger', 'andromeda', 'freya', 'don-aurelio'])
    for (const signedIn of [false, true]) assert.equal(decide(host, signedIn, assignments, 150).allowed, true)
})
test('involved host shows busy notification only to guests', () => {
  const guest = decide('laviche', false, assignments, 150)
  assert.equal(guest.allowed, false)
  assert.equal(guest.code, 'host_event_sign_in')
  assert.equal(guest.offerSignIn, true)
  assert.equal(decide('laviche', true, assignments, 150).allowed, true)
})
test('performer silence overrides participation, authentication and sign-in CTA', () => {
  for (const signedIn of [false, true]) {
    const result = decide('ahnika', signedIn, [...assignments, {host:'ahnika',role:'involved',startsAt:90,endsAt:250}], 150)
    assert.equal(result.code, 'host_performing')
    assert.equal(result.offerSignIn, false)
  }
})
test('per-turn re-evaluation handles guest session crossing start and end', () => {
  for (const [now, allowed] of [[89,true],[90,false],[249,false],[250,true]])
    assert.equal(decide('laviche', false, assignments, now).allowed, allowed)
  assert.equal(decide('ahnika', true, assignments, 99).allowed, true)
  assert.equal(decide('ahnika', true, assignments, 100).allowed, false)
  assert.equal(decide('ahnika', true, assignments, 200).allowed, true)
})
test('multiple concurrent events are scoped by exact host identity', () => {
  const events = [...assignments, {host:'zaria',role:'involved',startsAt:120,endsAt:180}]
  assert.equal(decide('zaria', false, events, 150).code, 'host_event_sign_in')
  assert.equal(decide('zaria', true, events, 150).allowed, true)
  assert.equal(decide('zaria', false, events, 180).allowed, true)
  assert.equal(decide('ginger', false, events, 150).allowed, true)
})
test('unknown or malformed authority fails closed, authoritative empty list permits access', () => {
  assert.equal(decide('zaria', false, null, 150).code, 'host_status_unavailable')
  assert.equal(decide('zaria', true, [{host:'zaria',role:'performing',startsAt:200,endsAt:100}],150).code, 'host_status_unavailable')
  assert.equal(decide('zaria', false, [], 150).allowed, true)
})


function authorityHarness(result, enabled = true) {
  const calls = []
  const query = {}
  for (const method of ['select','eq','in','lte','gt','limit'])
    query[method] = (...args) => { calls.push([method,...args]); return query }
  query.then = (resolve, reject) => result instanceof Error ? Promise.reject(result).then(resolve,reject) : Promise.resolve(result).then(resolve,reject)
  const context = { exports: {}, Date, Number, process: {env:{CS_HOST_EVENT_ACCESS_ENABLED: enabled?'true':'false'}},
    require(id) {
      if(id==='@/lib/supabase/admin')return {createAdminClient:()=>({from(table){calls.push(['from',table]);return query}})}
      if(id==='./host-interaction-policy')return scope.exports
      throw Error('Unexpected dependency: '+id)
    }
  }
  vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/events/host-interaction-authority.ts','utf8'), {
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}
  }).outputText,context)
  return { ...context.exports, calls }
}
const instant=Date.parse('2026-12-01T06:00:00Z')
const row={host:'zaria',role:'involved',starts_at:new Date(instant-1000).toISOString(),ends_at:new Date(instant+1000).toISOString()}
test('trusted authority uses exact host, active event status, bounded rows and server time',async()=>{
  const h=authorityHarness({data:[row],error:null})
  assert.equal(h.hostEventPolicyEnabled(),true)
  assert.equal((await h.resolveHostInteraction('zaria',false,{now:instant})).code,'host_event_sign_in')
  assert.equal((await h.resolveHostInteraction('zaria',true,{now:instant})).allowed,true)
  assert.ok(h.calls.some(c=>c[0]==='eq'&&c[1]==='host'&&c[2]==='zaria'))
  assert.ok(h.calls.some(c=>c[0]==='in'&&c[1]==='events.status'&&c[2].join(',')==='scheduled,live'))
  assert.ok(h.calls.some(c=>c[0]==='limit'&&c[1]===65))
  assert.ok(h.calls.some(c=>c[0]==='gt'&&c[1]==='ends_at'&&c[2]===new Date(instant).toISOString()))
})
test('authority absence, query error, unexpected host and overflow fail closed',async()=>{
  for(const result of [{data:null},{data:[],error:'unavailable'},new Error('offline'),{data:[{...row,host:'other'}]},{data:Array(65).fill(row)}]){
    const h=authorityHarness(result)
    assert.equal((await h.resolveHostInteraction('zaria',false,{now:instant})).code,'host_status_unavailable')
  }
  assert.equal((await authorityHarness({data:[]}).resolveHostInteraction('zaria',false,{now:instant})).allowed,true)
  assert.equal(authorityHarness({data:[]},false).hostEventPolicyEnabled(),false)
})
test('voice lead protects an existing session from crossing a scheduled performance',async()=>{
  const next={...row,role:'performing',starts_at:new Date(instant+30000).toISOString(),ends_at:new Date(instant+90000).toISOString()}
  const h=authorityHarness({data:[next]})
  assert.equal((await h.resolveHostInteraction('zaria',true,{now:instant,leadMs:40000})).code,'host_performing')
  assert.equal((await h.resolveHostInteraction('zaria',true,{now:instant,leadMs:0})).allowed,true)
  assert.equal((await h.resolveHostInteraction('zaria',true,{now:instant,leadMs:60001})).code,'host_status_unavailable')
})
