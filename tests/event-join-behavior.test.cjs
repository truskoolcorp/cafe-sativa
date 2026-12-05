const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync('app/api/events/[slug]/join/route.ts','utf8')
const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const windowJs = ts.transpileModule(fs.readFileSync('lib/events/stage-join-window.ts','utf8'),
 {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const stageJoinWindow={exports:{},Date}
vm.runInNewContext(windowJs,stageJoinWindow)
const { stageJoinClosed, STALE_STAGE_WITHOUT_END_MS } = stageJoinWindow.exports
const ago = (ms) => new Date(Date.now()-ms).toISOString()
const stage = {category:'stage', status:'scheduled', starts_at:ago(2*STALE_STAGE_WITHOUT_END_MS), ends_at:null}

function load({user={id:'test-user'},event={},ticket=false,membership=null,errors={}}={}) {
 const rows = {
   events: { data: Object.assign({id:'event1',status:'scheduled',ticket_price_cents:2000,free_for_tiers:['vip'],zoom_join_url:'SECRET_LINK',zoom_meeting_id:'SECRET_ID'},event),error:errors.events||null },
   tickets: { data: ticket ? [{id:'ticket1'}] : [],error:errors.tickets||null },
   memberships: { data: membership,error:errors.memberships||null },
 }
 const chain = (name) => {
   const q={select:()=>q,eq:()=>q,in:()=>q,maybeSingle:()=>Promise.resolve(rows[name]),limit:()=>Promise.resolve(rows[name])}
   return q
 }
 const exports={}
 const context={exports,require:(n)=>{
   if(n==='next/server')return {NextResponse:{json:(body,options)=>({body,status:options.status,headers:options.headers})}}
   if(n==='@/lib/supabase/server')return {createClient:()=>({auth:{getUser:async()=>({data:{user},error:null})}})}
   if(n==='@/lib/supabase/admin')return {createAdminClient:()=>({from:chain})}
   if(n==='@/lib/events/stage-join-window')return stageJoinWindow.exports
   throw Error('Unexpected dependency '+n)
 },Date,Promise}
 vm.runInNewContext(js,context)
 return exports.GET({}, {params:{slug:'test-event'}})
}
const scenarios=[
 ['anonymous', {user:null},401,false],
 ['explorer', {},403,false],
 ['expired VIP', {membership:{tier:'vip',status:'active',current_period_end:'2020-01-01T00:00:00Z'}},403,false],
 ['past-due VIP', {membership:{tier:'vip',status:'past_due',current_period_end:null}},403,false],
 ['active VIP', {membership:{tier:'vip',status:'active',current_period_end:'2099-01-01T00:00:00Z'}},200,true],
 ['valid ticket', {ticket:true},200,true],
 ['signed-in free event', {event:{ticket_price_cents:0}},200,true],
 ['event read failure', {errors:{events:{message:'failed'}}},503,false],
 ['ticket lookup failure', {errors:{tickets:{message:'failed'}}},503,false],
 ['ended event', {event:{status:'ended'}},404,false],
 ['stale Stage schedule cannot return join details even to an existing ticket holder', {event:stage,ticket:true},410,false],
 ['stale live Stage record without an end cannot return join details', {event:{...stage,status:'live'},ticket:true},410,false],
 ['Stage end bounds a still-live record', {event:{...stage,status:'live',ends_at:ago(1000)},ticket:true},410,false],
 ['canceled Stage record has no join details', {event:{...stage,status:'canceled'},ticket:true},410,false],
 ['in-window Stage event retains its usual venue access', {event:{...stage,status:'live',starts_at:ago(10000)},ticket:true},200,true],
 ['non-Stage venue joins are not changed by the Stage hold', {event:{...stage,category:'community'},ticket:true},200,true],
]
for(const [name,fixture,status,allowed] of scenarios)test(name,async()=>{
 const res=await load(fixture)
 assert.equal(res.status,status)
 assert.equal(res.headers['Cache-Control'],'private, no-store')
 if(allowed){assert.equal(res.body.zoom_join_url,'SECRET_LINK')}else{
  assert.equal(JSON.stringify(res.body).includes('SECRET_LINK'),false)
  assert.equal(JSON.stringify(res.body).includes('SECRET_ID'),false)
 }
})

test('a missing Stage end uses the shared stale-event threshold; a verified end uses its own boundary',()=>{
 const start=Date.parse('2026-12-01T06:00:00Z')
 const row={...stage,starts_at:new Date(start).toISOString()}
 const expiry=start+STALE_STAGE_WITHOUT_END_MS
 assert.equal(stageJoinClosed(row,expiry-1),false)
 assert.equal(stageJoinClosed(row,expiry),true)
 const withEnd={...row,ends_at:new Date(expiry+1000).toISOString()}
 assert.equal(stageJoinClosed(withEnd,expiry),false)
 assert.equal(stageJoinClosed(withEnd,expiry+1000),true)
 assert.equal(stageJoinClosed({...row,starts_at:'invalid'},expiry),true)
 assert.equal(stageJoinClosed({...row,ends_at:row.starts_at},expiry),true)
})
