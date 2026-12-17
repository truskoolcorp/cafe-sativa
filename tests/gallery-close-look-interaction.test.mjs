import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {handleGalleryInteraction} from '../lib/events/gallery-close-look-interaction.ts'
const origin='https://fixture.vercel.app', databaseUrl='https://abcdefghijklmnopqrst.supabase.co'
const account='339fc640-80d0-472a-9d92-ea2d1bcd8f51',session='339fc640-80d0-472a-9d92-ea2d1bcd8f52'
const now=Date.now(),config={environment:'preview',enabled:true,origin,databaseUrl}
const token='e30.'+Buffer.from(JSON.stringify({sub:account,session_id:session,iss:databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',exp:Math.floor(now/1000)+60})).toString('base64url')+'.sig'
const digest=s=>createHash('sha256').update(s).digest('hex')
function fixture({role='guest',verified=true,bound=true,result={status:'accepted'}}={}){
  const calls=[],proof={identity:'fixture',sid:'PA_fixture',role,roomSid:'RM_fixture',receiptId:'receipt',startupRef:account,bindingSha256:'a'.repeat(64),participantSidSha256:'b'.repeat(64),trackSidSha256:'c'.repeat(64)}
  const deps={now:()=>now,verifyUser:async()=>verified?account:null,verifyBinding:async(actor,p)=>{assert.equal(actor.session,session);assert.deepEqual(p,proof);return bound},
    access:async(action,actor,p,input)=>{calls.push(action);assert.equal(actor.account,account);assert.equal(actor.session,session);if(action==='context')return proof;assert.deepEqual(p,proof);return result}}
  const send=(body,over={})=>handleGalleryInteraction(new Request(origin+'/api/internal/gallery/audience-interaction',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...over},body:JSON.stringify(body)}),config,deps)
  return {calls,send}
}
test('guest gets only its exact durable status, no receipt or provider IDs',async()=>{
  const f=fixture();assert.deepEqual(await (await f.send({action:'vote',round:'first',choice:'saxophone'})).json(),{status:'accepted'});assert.deepEqual(f.calls,['context','vote'])
  assert.equal((await f.send({action:'vote',round:'first',choice:'saxophone',account})).status,404)
  assert.equal((await f.send({action:'handoff-read'})).status,404);assert.deepEqual(f.calls,['context','vote','context'])
})
test('denies unverified auth, foreign origin, missing live worker and oversized body before mutation',async()=>{
  for(const f of [fixture({verified:false}),fixture({bound:false})]){assert.equal((await f.send({action:'question',text:'question'})).status,404);assert.ok(!f.calls.includes('question'))}
  const f=fixture();assert.equal((await f.send({action:'state'},{origin:'https://foreign.invalid'})).status,404)
  assert.equal((await f.send({action:'question',text:'x'.repeat(5000)})).status,404);assert.deepEqual(f.calls,[])
})
test('private handoff belongs to moderator only; exact text hash and shape required',async()=>{
  const q={ref:account,sha:digest('Private question'),text:'Private question',acknowledged:false}
  const m=fixture({role:'moderator',result:[q]});assert.deepEqual(await (await m.send({action:'handoff-read'})).json(),{handoffs:[q]})
  assert.equal((await m.send({action:'question',text:'hello'})).status,404)
  for(const bad of [{...q,sha:'f'.repeat(64)},{...q,guest:account}])assert.equal((await fixture({role:'moderator',result:[bad]}).send({action:'handoff-read'})).status,404)
})
test('state cannot leak staff controls or internal fields to guest',async()=>{
  const state={role:'guest',round:'first',questionOpen:true,handoffOpen:false}
  assert.deepEqual(await (await fixture({result:state}).send({action:'state'})).json(),state)
  for(const result of [{...state,handoffOpen:true},{...state,receiptId:'internal'}])assert.equal((await fixture({result}).send({action:'state'})).status,404)
})
