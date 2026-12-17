import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {handleGalleryInteraction} from '../lib/events/gallery-close-look-interaction.ts'
const origin='https://fixture.vercel.app', databaseUrl='https://abcdefghijklmnopqrst.supabase.co'
const account='339fc640-80d0-472a-9d92-ea2d1bcd8f51',session='339fc640-80d0-472a-9d92-ea2d1bcd8f52'
const now=Date.now(),config={environment:'preview',enabled:true,origin,databaseUrl}
const token='e30.'+Buffer.from(JSON.stringify({sub:account,session_id:session,iss:databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',exp:Math.floor(now/1000)+60})).toString('base64url')+'.sig'
const digest=s=>createHash('sha256').update(s).digest('hex')
const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:'f'.repeat(64),title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
function fixture({role='guest',verified=true,bound=true,result={status:'accepted'},display=artwork}={}){
  const calls=[],proof={identity:'fixture',sid:'PA_fixture',role,roomSid:'RM_fixture',receiptId:'receipt',startupRef:account,bindingSha256:'a'.repeat(64),participantSidSha256:'b'.repeat(64),trackSidSha256:'c'.repeat(64)}
  const deps={now:()=>now,verifyUser:async()=>verified?account:null,verifyBinding:async(actor,p)=>{assert.equal(actor.session,session);assert.deepEqual(p,proof);return bound?display:null},
    access:async(action,actor,p,input)=>{calls.push(action);assert.equal(actor.account,account);assert.equal(actor.session,session);if(action==='context')return proof;assert.deepEqual(p,proof);return result}}
  const send=(body,over={})=>handleGalleryInteraction(new Request(origin+'/api/internal/gallery/audience-interaction',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...over},body:JSON.stringify(body)}),config,deps)
  return {calls,send}
}
test('guest gets only its exact durable status, no receipt or provider IDs',async()=>{
  const f=fixture();assert.deepEqual(await (await f.send({action:'vote',round:'first',choice:'saxophone'})).json(),{status:'accepted'});assert.deepEqual(f.calls,['context','vote'])
  assert.equal((await f.send({action:'vote',round:'first',choice:'saxophone',account})).status,404)
  assert.equal((await f.send({action:'handoff-read'})).status,404);assert.deepEqual(f.calls,['context','vote','context'])
})
test('only a current guest can submit a matching sealed track observation',async()=>{
  const body={action:'audio-ready',participantSha256:'b'.repeat(64),trackSha256:'c'.repeat(64)}
  const f=fixture({result:{status:'observed'}})
  assert.deepEqual(await (await f.send(body)).json(),{status:'observed'})
  assert.equal((await f.send({...body,trackSha256:'d'.repeat(64)})).status,404)
  assert.equal((await f.send({...body,account})).status,404)
  assert.equal((await fixture({role:'moderator',result:{status:'observed'}}).send(body)).status,404)
  assert.equal((await fixture({bound:false,result:{status:'observed'}}).send(body)).status,404)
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
test('state returns canonical display and bounded phase, never internal fields or staff controls',async()=>{
  const state={role:'guest',round:'first',questionOpen:true,handoffOpen:false,elapsedMs:1000,validForMs:24000,audioValidForMs:25000}
  assert.deepEqual(await (await fixture({result:state}).send({action:'state'})).json(),{role:'guest',round:'first',questionOpen:true,handoffOpen:false,phase:'first-look',validForMs:24000,audioValidForMs:25000,artwork,audioBinding:{participantSha256:'b'.repeat(64),trackSha256:'c'.repeat(64)}})
  for(const result of [{...state,handoffOpen:true},{...state,receiptId:'internal'},{...state,elapsedMs:119999},{...state,validForMs:25001},{...state,elapsedMs:900000},{...state,audioValidForMs:23000},{...state,audioValidForMs:25001}])assert.equal((await fixture({result}).send({action:'state'})).status,404)
  for(const display of [{...artwork,path:'/gallery/private-master.webp'},{...artwork,path:'https://foreign.invalid/x.webp'},{...artwork,sha256:'invalid'}])
    assert.equal((await fixture({result:state,display}).send({action:'state'})).status,404)
})
test('phase boundaries keep intake, second vote and moderator handoff independent',async()=>{
  const states=[[120000,'guided-look',null,true,false],[360000,'second-look','second',true,false],[540000,'second-look','second',false,false],[600000,'questions',null,false,false],[840000,'close',null,false,false]]
  for(const [elapsedMs,phase,round,questionOpen,handoffOpen] of states){
    const result={role:'guest',elapsedMs,round,questionOpen,handoffOpen,validForMs:1000,audioValidForMs:25000}
    assert.equal((await (await fixture({result}).send({action:'state'})).json()).phase,phase)
  }
  const result={role:'moderator',elapsedMs:600000,round:null,questionOpen:false,handoffOpen:true,validForMs:1000,audioValidForMs:25000}
  assert.equal((await (await fixture({role:'moderator',result}).send({action:'state'})).json()).handoffOpen,true)
})
