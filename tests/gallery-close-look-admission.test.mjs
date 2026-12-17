import test from 'node:test'
import assert from 'node:assert/strict'
import {handleGalleryAudienceAdmission} from '../lib/events/gallery-close-look-admission.ts'
const now=1797706800000
const account='339fc640-80d0-472a-9d92-ea2d1bcd8f51',session='339fc640-80d0-472a-9d92-ea2d1bcd8f52'
const config={environment:'preview',enabled:true,origin:'https://gallery-test.vercel.app',databaseUrl:'https://abcdefghijklmnopqrst.supabase.co'}
const path=config.origin+'/api/internal/gallery/audience-admission'
const jwt=(updates={})=>['e30',Buffer.from(JSON.stringify({sub:account,session_id:session,role:'authenticated',
  aud:'authenticated',iss:config.databaseUrl+'/auth/v1',exp:now/1000+600,...updates})).toString('base64url'),'c2ln'].join('.')
const req=(action='join',changes={})=>new Request(path,{method:'POST',headers:{origin:config.origin,
  'content-type':'application/json',authorization:'Bearer '+jwt(),...changes.headers},
  body:JSON.stringify(changes.body??{action})})
const member={identity:'guest-fixture',sid:'PA_valid',state:2,permission:{canSubscribe:true,canPublish:false,canPublishData:false},tracks:[]}
function fixture(){
  const calls=[]
  let row={identity:member.identity,claimedAtMs:null,expiresAtMs:null,authorizedUntilMs:now+900001}
  let deps={now:()=>now,verifyUser:async()=>{calls.push('auth');return account},
    booking:async()=>({doorsAtMs:now-1,closesAtMs:now+900000}),roomExists:async()=>true,
    admission:async(action,u,s,expiry,sid)=>{
      calls.push(action);assert.equal(u,account);assert.equal(s,session);assert.equal(expiry,now+600000)
      if(action==='claim'){if(row.claimedAtMs!==null)return null;row={...row,claimedAtMs:now,expiresAtMs:now+90000}}
      if(action==='confirm')assert.equal(sid,member.sid)
      return {...row}
    },participants:async()=>[member],mint:async(id,ttl)=>{calls.push('mint');assert.equal(id,member.identity);assert.equal(ttl,88);return 'fixture-token'}}
  return {calls,deps,run:(r)=>handleGalleryAudienceAdmission(r,config,deps)}
}
test('only verified server-selected identity gets one bounded ticket; confirmation uses provider SID',async()=>{
  const f=fixture()
  let result=await f.run(req());assert.equal(result.status,200);assert.equal(result.headers.get('cache-control'),'no-store')
  assert.deepEqual(await result.json(),{token:'fixture-token'})
  assert.deepEqual(f.calls,['auth','read','claim','mint','read'])
  assert.equal((await f.run(req())).status,404)
  assert.deepEqual(await (await f.run(req('confirm'))).json(),{confirmed:true})
})
test('invalid auth, JWT scope and caller-selected role/SID fail before accessing protected rows',async()=>{
  for(const claims of [{iss:'https://wrong.supabase.co/auth/v1'},{role:'service_role'},{sub:session},{session_id:'wrong'},{exp:1}]){
    const f=fixture();assert.equal((await f.run(req('join',{headers:{authorization:'Bearer '+jwt(claims)}}))).status,404)
    assert.deepEqual(f.calls,['auth'])
  }
  for(const extra of [{headers:{origin:'https://other.example'}},{body:{action:'join',identity:'guest'}},{body:{action:'confirm',sid:'PA_valid'}}]){
    const f=fixture();assert.equal((await f.run(req('join',extra))).status,404);assert.ok(!f.calls.includes('read'))
  }
  const f=fixture();f.deps.verifyUser=async()=>null;assert.equal((await f.run(req())).status,404);assert.deepEqual(f.calls,[])
})
test('no room, revoked or closed booking, missing authorization or revoked claim never returns a token',async()=>{
  for(const delta of [{roomExists:async()=>false},{booking:async()=>null},{admission:async()=>null},
    {booking:async()=>({doorsAtMs:now+1,closesAtMs:now+900000})}]){
    const f=fixture();Object.assign(f.deps,delta);assert.equal((await f.run(req())).status,404);assert.ok(!f.calls.includes('mint'))
  }
  const f=fixture();const read=f.deps.admission;let claimed=false
  f.deps.admission=async(...args)=>{if(claimed&&args[0]==='read')return null;const r=await read(...args);if(args[0]==='claim')claimed=true;return r}
  assert.equal((await f.run(req())).status,404);assert.ok(f.calls.includes('mint'))
})
test('no unclaimed, absent, duplicate, inactive, publishing, tracked or changing provider participant can confirm',async()=>{
  const unclaimed=fixture();assert.equal((await unclaimed.run(req('confirm'))).status,404)
  for(const members of [[],[member,member],[{...member,state:1}],[{...member,sid:'wrong'}],
    [{...member,permission:{...member.permission,canPublish:true}}],[{...member,permission:{...member.permission,canPublishData:true}}],
    [{...member,tracks:[{}]}]]){
    const f=fixture();assert.equal((await f.run(req())).status,200);f.deps.participants=async()=>members
    assert.equal((await f.run(req('confirm'))).status,404);assert.ok(!f.calls.includes('confirm'))
  }
  const f=fixture();await f.run(req());let reads=0
  f.deps.participants=async()=>[reads++?{...member,sid:'PA_changed'}:member]
  assert.equal((await f.run(req('confirm'))).status,404)
})
