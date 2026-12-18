import assert from 'node:assert/strict'
import test from 'node:test'
import {galleryProviderRoster,galleryProviderRosterMatches} from '../lib/events/gallery-close-look-provider-roster.ts'
import {handleGalleryInteraction} from '../lib/events/gallery-close-look-interaction.ts'
import {createHash} from 'node:crypto'

const worker={identity:'host',sid:'PA_host',trackSid:'TR_sealed'}
const guest=(identity,sid='PA_'+identity)=>({identity,sid,state:2,permission:{canSubscribe:true,canPublish:false,canPublishData:false},tracks:[]})
const track={sid:worker.trackSid,type:0,source:2,name:'cafe-sativa-zaria-gallery-event',muted:false}
const host={identity:worker.identity,sid:worker.sid,state:2,permission:{canSubscribe:false,canPublish:true,canPublishData:false},tracks:[track]}
const viewers=[guest('one'),guest('two'),guest('moderator')]
const rows=[host,...viewers]
const expected=galleryProviderRoster(rows,worker)
assert.deepEqual([...expected],[['one','PA_one'],['two','PA_two'],['moderator','PA_moderator']])

test('final independent provider read accepts the same complete roster in any order',()=>{
  assert.equal(galleryProviderRosterMatches([...rows].reverse(),expected,worker),true)
})
test('late host failure invalidates the exact admitted roster even if every viewer remains',()=>{
  for(const changed of [null,{...host,state:1},{...host,sid:'PA_rejoined'},
    {...host,permission:{...host.permission,canPublishData:true}},{...host,tracks:[]},
    {...host,tracks:[{...track,muted:true}]},{...host,tracks:[{...track,sid:'TR_replaced'}]},
    {...host,tracks:[{...track,source:1}]},{...host,tracks:[{...track,type:1}]},{...host,tracks:[track,track]}]){
    assert.equal(galleryProviderRosterMatches(changed?[changed,...viewers]:viewers,expected,worker),false)
  }
})
test('late attendee disconnect, unapproved join, replaced moderator or permission drift holds the interaction',()=>{
  for(const current of [[host,...viewers.slice(0,2)],[...rows,guest('stranger')],
    [host,viewers[0],viewers[1],guest('moderator','PA_replaced')],
    [host,viewers[0],{...viewers[1],state:1},viewers[2]],
    [host,viewers[0],{...viewers[1],permission:{...viewers[1].permission,canPublish:true}},viewers[2]],
    [host,viewers[0],{...viewers[1],tracks:[track]},viewers[2]],
    [host,viewers[0],guest('two','PA_one'),viewers[2]],
    [host,viewers[0],guest('one','PA_other'),viewers[2]]]){
    assert.equal(galleryProviderRosterMatches(current,expected,worker),false)
  }
})
test('prepublication worker and ordinary admission snapshots remain supported',()=>{
  assert.equal(galleryProviderRoster(viewers)?.size,3)
  assert.equal(galleryProviderRoster([{...host,tracks:[]},...viewers],{identity:worker.identity,sid:worker.sid})?.size,3)
  assert.equal(galleryProviderRoster(rows,{identity:worker.identity,sid:worker.sid}),null)
  assert.equal(galleryProviderRoster(rows),null)
})

test('real HTTP handler holds writes and private handoff if the final provider snapshot loses its host',async()=>{
  const origin='https://fixture.vercel.app',databaseUrl='https://abcdefghijklmnopqrst.supabase.co'
  const account='339fc640-80d0-472a-9d92-ea2d1bcd8f51',session='339fc640-80d0-472a-9d92-ea2d1bcd8f52'
  const token='e30.'+Buffer.from(JSON.stringify({sub:account,session_id:session,iss:databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',exp:Math.floor(Date.now()/1000)+60})).toString('base64url')+'.fixture'
  const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:'f'.repeat(64),title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
  const text='Fixture private question',sha=createHash('sha256').update(text).digest('hex')
  for(const role of ['guest','moderator']){
    const identity=role==='guest'?'one':'moderator',proof={identity,sid:'PA_'+identity,role,roomSid:'RM_fixture',receiptId:'fixture',startupRef:account,bindingSha256:'a'.repeat(64),participantSidSha256:'b'.repeat(64),trackSidSha256:'c'.repeat(64)}
    const calls=[];let current=role==='guest'?viewers:rows
    const action=role==='guest'?{action:'vote',round:'first',choice:'saxophone'}:{action:'handoff-read'}
    const response=await handleGalleryInteraction(new Request(origin+'/api/internal/gallery/audience-interaction',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(action)}),{origin,databaseUrl,environment:'preview',enabled:true},{now:Date.now,verifyUser:async()=>account,
      verifyBinding:async()=>galleryProviderRosterMatches(current,expected,worker)?artwork:null,
      access:async a=>{calls.push(a);if(a==='context')return proof;if(a==='handoff-read'){current=viewers;return [{ref:account,sha,text,acknowledged:false}]}throw Error('write must be held')}})
    assert.equal(response.status,404);assert.equal(await response.text(),'')
    assert.deepEqual(calls,role==='guest'?['context']:['context','handoff-read','context'])
  }
})
