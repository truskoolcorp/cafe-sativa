import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {createHash,webcrypto} from 'node:crypto'
import {readGalleryAudiencePublicConfig,galleryAudienceDocument,galleryViewerHeaders} from '../lib/events/gallery-close-look-viewer.ts'
import {GALLERY_VIEWER_CLIENT} from '../lib/events/gallery-close-look-viewer-client.ts'
const env={VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_x7gIEqL9s0si4RwIOFYDHtZEq71w',
  VERCEL_GIT_REPO_OWNER:'truskoolcorp',VERCEL_GIT_REPO_SLUG:'cafe-sativa',VERCEL_URL:'virtual-cafe-sativa-abc123-glyph-protocol.vercel.app',
  VERCEL_DEPLOYMENT_ID:'dpl_test',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),CS_GALLERY_QA_ENABLED:'true',
  CS_GALLERY_QA_ADMISSION_ENABLED:'true',CS_GALLERY_QA_VIEWER_ENABLED:'true',
  CS_GALLERY_QA_DATABASE_REF:'abcdefghijklmnopqrst',CS_GALLERY_QA_DATABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',
  CS_GALLERY_QA_SERVICE_ROLE_KEY:'service-private-fixture',CS_GALLERY_QA_LIVEKIT_URL:'wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',
  CS_GALLERY_QA_LIVEKIT_API_KEY:'lk-private-key-fixture',CS_GALLERY_QA_LIVEKIT_API_SECRET:'lk-private-secret-fixture',
  CS_GALLERY_QA_BRIDGE_KEY_HEX:'f'.repeat(64),CS_GALLERY_QA_OCCURRENCE:'339fc640-80d0-472a-9d92-ea2d1bcd8f99-1797706800000',
  CS_GALLERY_QA_APPROVAL_REF:'fixture',CS_GALLERY_QA_WORKER_VERSION:'worker-fixture',CS_GALLERY_QA_AGENT_NAME:'cafe-sativa-zaria-gallery-qa',
  CS_GALLERY_QA_AGENT_DEPLOYMENT:'isolated',CS_GALLERY_QA_ANON_KEY:'sb_publishable_example_fixture_value'}
const origin='https://virtual-cafe-sativa-abc123-glyph-protocol.vercel.app',config=readGalleryAudiencePublicConfig(env,origin)
test('protected viewer only exposes isolated publishable config, never private keys or normal layout',()=>{
  assert.deepEqual(Object.keys(config).sort(),['anonKey','databaseUrl','livekitUrl','origin'])
  for(const bad of [{VERCEL_ENV:'production'},{CS_GALLERY_QA_VIEWER_ENABLED:'false'},{CS_GALLERY_QA_ADMISSION_ENABLED:'false'},
    {CS_GALLERY_QA_ANON_KEY:env.CS_GALLERY_QA_SERVICE_ROLE_KEY},{CS_GALLERY_QA_ANON_KEY:'sb_secret_private_fixture_value'},
    {CS_GALLERY_QA_ANON_KEY:'e30.'+Buffer.from(JSON.stringify({role:'service_role',ref:env.CS_GALLERY_QA_DATABASE_REF})).toString('base64url')+'.sig'},
    {CS_GALLERY_QA_ANON_KEY:undefined,NEXT_PUBLIC_SUPABASE_ANON_KEY:env.CS_GALLERY_QA_ANON_KEY}])
    assert.equal(readGalleryAudiencePublicConfig({...env,...bad},origin),null)
  assert.equal(readGalleryAudiencePublicConfig(env,'https://other.vercel.app'),null)
  const html=galleryAudienceDocument('fixtureNonce',config,GALLERY_VIEWER_CLIENT)
  for(const secret of [env.CS_GALLERY_QA_SERVICE_ROLE_KEY,env.CS_GALLERY_QA_LIVEKIT_API_SECRET,env.CS_GALLERY_QA_BRIDGE_KEY_HEX,'tracker.metricool.com'])assert.ok(!html.includes(secret))
  assert.match(html,/src="\/internal\/gallery\/audience\/sdk"/)
  const headers=galleryViewerHeaders('fixtureNonce',config)
  assert.match(headers['Content-Security-Policy'],/frame-ancestors 'none'/)
  assert.match(headers['Content-Security-Policy'],/form-action 'none'/)
  assert.match(headers['Cache-Control'],/no-store/)
})
const artBytes=new TextEncoder().encode('RIFFxxxxWEBPsynthetic-not-an-image'),artSha=createHash('sha256').update(artBytes).digest('hex')
const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:artSha,title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
const digestId=id=>createHash('sha256').update(JSON.stringify(id)).digest('hex')
const publication={trackName:'cafe-sativa-zaria-gallery-event',trackSid:'TR_verified'},participant={sid:'PA_verified'}
const audioBinding={participantSha256:digestId(participant.sid),trackSha256:digestId(publication.trackSid)}
const firstState={role:'guest',round:'first',questionOpen:true,handoffOpen:false,phase:'first-look',validForMs:25000,audioValidForMs:25000,artwork,audioBinding}
function fixture({deny=false,activities=false,tamper=false,stateHeld=false}={}){
  const nodes=new Map(),calls=[],timers=new Map(),revoked=[];let timer=0,elementId=0,room,monotonic=0,state=firstState,holdState=stateHeld
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:id==='volume'?'0.8':'',checked:false,events:{},children:[],
    addEventListener(k,f){this.events[k]=f},append(...x){this.children.push(...x)},remove(){this.removed=true},pause(){this.paused=true},replaceChildren(){this.children=[]},removeAttribute(key){delete this[key]},async decode(){}});return nodes.get(id)}
  const token='e30.'+Buffer.from(JSON.stringify({iss:config.databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',
    sub:'339fc640-80d0-472a-9d92-ea2d1bcd8f51',session_id:'339fc640-80d0-472a-9d92-ea2d1bcd8f52',exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.sig'
  class Room{constructor(){room=this;this.events={};this.canPlaybackAudio=false}
    on(k,f){this.events[k]=f;return this}async connect(url,token){calls.push(['connect',url,token])}
    async disconnect(){calls.push(['disconnect'])}async startAudio(){for(const e of node('audio').children)if(!e.removed)e.muted=false;this.canPlaybackAudio=true;calls.push(['startAudio'])}}
  const lk={Room,RoomEvent:Object.fromEntries(['TrackSubscribed','TrackUnsubscribed','Reconnecting','Disconnected','AudioPlaybackStatusChanged'].map(k=>[k,k])),Track:{Kind:{Audio:'audio'}}}
  const context={galleryConfig:activities?{...config,interactionEnabled:true}:config,location:{origin,protocol:'https:'},document:{getElementById:node,createElement:()=>node('track-'+(++elementId))},
    window:{LivekitClient:lk,addEventListener(){}},Date,AbortController,atob,performance:{now:()=>monotonic},crypto:webcrypto,Blob,TextEncoder,
    URL:{createObjectURL:()=>{calls.push(['object-url']);return 'blob:verified-artwork'},revokeObjectURL:u=>revoked.push(u)},
    setTimeout:(fn,ms)=>{timers.set(++timer,{fn,ms});return timer},clearTimeout:id=>timers.delete(id),
    fetch:async(url,options)=>{const body=options.body?JSON.parse(options.body):null;calls.push([url,body,options.credentials]);
      if(url===artwork.path)return new Response(tamper?new TextEncoder().encode('RIFFxxxxWEBPchanged'):artBytes,{headers:{'content-type':'image/webp'}})
      if(url.endsWith('/audience-interaction'))return {ok:!(holdState&&body.action==='state'),json:async()=>body.action==='state'?state:{status:'accepted'}}
      return {ok:!(deny&&body?.action==='confirm'),json:async()=>url.includes('/token?')?{access_token:token,refresh_token:'fixture-refresh'}:
        body?.action==='join'?{token:'fixture-ticket'}:{confirmed:true}}}}
  vm.runInNewContext(GALLERY_VIEWER_CLIENT,context)
  node('email').value='fixture@example.invalid';node('password').value='fixture-pass'
  return {node,calls,timers,revoked,setState:s=>{state=s},setStateHeld:v=>{holdState=v},setTime:n=>{monotonic=n},room:()=>room,sign:()=>node('login').events.submit({preventDefault(){}}),join:()=>node('join').events.click()}
}
test('sign in, single join, verified shared audio, user gesture and reconnect hold',async()=>{
  const f=fixture();await f.sign();assert.equal(f.node('password').value,'');assert.equal(f.node('join').disabled,false)
  await f.join()
  assert.ok(f.calls.some(x=>x[0]==='/api/internal/gallery/audience-admission'&&x[1].action==='join'&&x[2]==='same-origin'))
  assert.ok(f.calls.some(x=>x[0]==='/api/internal/gallery/audience-admission'&&x[1].action==='confirm'))
  assert.equal(f.node('join').disabled,true);assert.equal(f.node('enable-audio').disabled,false)
  const track={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
  f.room().events.TrackSubscribed(track,{trackName:'unrelated'});assert.equal(track.element,undefined)
  f.room().events.TrackSubscribed(track,publication,participant)
  assert.equal(track.element,undefined)
  f.node('mute').checked=true;f.node('mute').events.change();assert.equal(track.element,undefined)
  await f.node('enable-audio').events.click();assert.ok(f.calls.some(x=>x[0]==='startAudio'))
  f.room().events.Reconnecting();assert.equal(track.element,undefined);assert.ok(f.calls.some(x=>x[0]==='disconnect'))
  await f.join();assert.equal(f.calls.filter(x=>x[1]?.action==='join').length,1)
})
test('failed provider attendance shuts down the viewer without second ticket',async()=>{
  const f=fixture({deny:true});await f.sign();await f.join();assert.equal(f.node('enable-audio').disabled,true)
  assert.match(f.node('status').textContent,/could not be verified/)
  assert.ok(f.calls.some(x=>x[0]==='disconnect'));await f.join();assert.equal(f.calls.filter(x=>x[1]?.action==='join').length,1)
})
const settle=async()=>{for(let i=0;i<10;i++)await new Promise(resolve=>setTimeout(resolve,2))}
test('verified artwork and phase unlock automatically; one vote per round and fresh state only',async()=>{
  const f=fixture({activities:true});await f.sign();assert.ok(!f.calls.some(x=>x[0]===artwork.path));await f.join();await settle()
  assert.equal(f.node('artwork-image').src,'blob:verified-artwork');assert.equal(f.node('approved-artwork').hidden,false)
  assert.match(f.node('phase-prompt').textContent,/First look/);assert.equal(f.node('vote-fields').disabled,false)
  f.node('vote-choice').value='saxophone';f.node('vote-submit').events.click();await settle();f.node('vote-submit').events.click();await settle()
  assert.equal(f.calls.filter(x=>x[1]?.action==='vote').length,1)
  f.setState({...firstState,round:'second',phase:'second-look'});f.setTime(15000)
  const heartbeat=[...f.timers.values()].find(x=>x.ms===15000);heartbeat.fn();await settle()
  assert.match(f.node('phase-prompt').textContent,/Second look/);assert.equal(f.node('vote-fields').disabled,false)
  assert.equal(f.calls.filter(x=>x[0]===artwork.path).length,1)
  f.setTime(40001);for(const t of [...f.timers.values()].filter(x=>x.ms===25000))t.fn();assert.equal(f.node('vote-fields').disabled,true)
  assert.equal(f.node('approved-artwork').hidden,true);assert.deepEqual(f.revoked,['blob:verified-artwork'])
  f.room().events.Disconnected();assert.equal(f.node('handoff-section').hidden,true)
})
test('substituted WebP bytes never become visible or unlock activities',async()=>{
  const f=fixture({activities:true,tamper:true});await f.sign();await f.join();await settle()
  assert.equal(f.node('approved-artwork').hidden,true);assert.equal(f.node('vote-fields').disabled,true)
  assert.ok(!f.calls.some(x=>x[0]==='object-url'));assert.equal(f.node('artwork-image').src,undefined)
  f.node('vote-submit').events.click();assert.ok(!f.calls.some(x=>x[1]?.action==='vote'))
})
test('only the sealed participant and track can become audible; lease expiry mutes and gesture never bypasses',async()=>{
  const f=fixture({activities:true});await f.sign();await f.join();await settle()
  const track={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
  f.room().events.TrackSubscribed(track,publication,participant);assert.equal(track.element,undefined);await settle()
  assert.equal(track.element.muted,true);assert.match(f.node('status').textContent,/Enable sound/)
  f.node('enable-audio').events.click();await settle()
  assert.equal(track.element.muted,false)
  assert.match(f.node('status').textContent,/enabled on this device/)
  const old=track.element;f.node('mute').checked=true;f.node('mute').events.change();assert.equal(old.muted,true);assert.equal(old.srcObject,null);assert.equal(old.removed,true)
  await f.node('enable-audio').events.click();assert.equal(old.muted,true);assert.equal(old.srcObject,null)
  assert.match(f.node('status').textContent,/muted/)
  f.node('mute').checked=false;f.node('mute').events.change();assert.equal(track.element.muted,false)
  f.room().canPlaybackAudio=false;f.room().events.AudioPlaybackStatusChanged();assert.equal(track.element.muted,true)
  f.room().canPlaybackAudio=true;f.room().events.AudioPlaybackStatusChanged();assert.equal(track.element.muted,false)
  f.node('volume').value='0';f.node('volume').events.input();assert.equal(track.element.volume,0);assert.match(f.node('status').textContent,/muted/)
  f.node('volume').value='0.8';f.node('volume').events.input()
  f.setTime(25001);for(const t of [...f.timers.values()].filter(x=>x.ms===25000))t.fn();await settle()
  // A stale response may not restore the old lease; the callback must obtain a fresh server state.
  f.setTime(50002);f.node('volume').events.input();assert.equal(track.element.muted,true)
  for(const [p,s] of [[{...publication,trackSid:'TR_rogue'},participant],[publication,{sid:'PA_rogue'}]]){
    const bad=fixture({activities:true});await bad.sign();await bad.join();await settle();const rogue={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
    bad.room().events.TrackSubscribed(rogue,p,s);assert.equal(rogue.element,undefined);await settle();assert.equal(rogue.element,undefined);assert.ok(bad.calls.some(x=>x[0]==='disconnect'))
  }
})
test('a transient opening seal hold receives bounded read-only checks; never a second admission or mutation',async()=>{
  const f=fixture({activities:true,stateHeld:true});await f.sign();await f.join();await settle()
  const track={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
  f.room().events.TrackSubscribed(track,publication,participant);f.node('enable-audio').events.click();await settle()
  assert.equal(track.element,undefined);assert.match(f.node('status').textContent,/Waiting for verified/)
  const tick=async()=>{const entry=[...f.timers].find(([,t])=>t.ms===3000);assert.ok(entry);f.timers.delete(entry[0]);entry[1].fn();await settle()}
  await tick();assert.equal(track.element,undefined)
  f.setStateHeld(false);await tick();assert.equal(track.element.muted,false)
  assert.equal([...f.timers.values()].filter(t=>t.ms===3000).length,0)
  assert.equal(f.calls.filter(x=>x[1]?.action==='join').length,1)
  assert.ok(f.calls.filter(x=>x[0]==='/api/internal/gallery/audience-interaction').every(x=>x[1].action==='state'))
  const held=fixture({activities:true,stateHeld:true});await held.sign();await held.join();await settle()
  const initial=held.calls.filter(x=>x[1]?.action==='state').length
  for(let i=0;i<6;i++){const entry=[...held.timers].find(([,t])=>t.ms===3000);assert.ok(entry);held.timers.delete(entry[0]);entry[1].fn();await settle()}
  assert.equal(held.calls.filter(x=>x[1]?.action==='state').length,initial+6)
  assert.equal([...held.timers.values()].filter(t=>t.ms===3000).length,0)
})
test('rejected canonical display does not release audio even when browser sound is enabled',async()=>{
  const f=fixture({activities:true,tamper:true});await f.sign();await f.join();await settle()
  const track={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
  f.room().events.TrackSubscribed(track,publication,participant);f.node('enable-audio').events.click();await settle()
  assert.equal(track.element,undefined);assert.equal(f.node('approved-artwork').hidden,true)
  f.room().events.Disconnected();assert.equal([...f.timers.values()].filter(t=>t.ms===3000).length,0)
})
test('opening readiness observes only an eligible signed-in guest with sound enabled and the sealed track',async()=>{
  const f=fixture({activities:true});await f.sign();await f.join();await settle()
  const track={kind:'audio',attach(e){this.element=e},detach(){this.detached=true}}
  f.room().events.TrackSubscribed(track,publication,participant);await settle()
  assert.equal([...f.timers.values()].filter(t=>t.ms===0).length,0)
  f.node('enable-audio').events.click();await settle()
  const run=async ms=>{const t=[...f.timers].find(([,t])=>t.ms===ms);assert.ok(t);f.timers.delete(t[0]);await t[1].fn();await settle()}
  // The SDK flag/attachment alone must not count. Nor may a paused sink,
  // a stalled media clock, or a sample from a discarded sink count.
  await run(0);assert.equal(f.calls.filter(x=>x[1]?.action==='audio-ready').length,0)
  track.element.paused=true;track.element.readyState=2;track.element.currentTime=0;
  f.setTime(250);await run(250);assert.equal(f.calls.filter(x=>x[1]?.action==='audio-ready').length,0)
  track.element.paused=false;f.setTime(500);await run(250);
  f.setTime(750);await run(250);assert.equal(f.calls.filter(x=>x[1]?.action==='audio-ready').length,0)
  track.element.currentTime=.25;f.setTime(1000);await run(250)
  assert.deepEqual(f.calls.filter(x=>x[1]?.action==='audio-ready').map(x=>x[1]),[{action:'audio-ready',...audioBinding}])
  f.node('mute').checked=true;f.node('mute').events.change();assert.equal([...f.timers.values()].filter(t=>t.ms===5000).length,0)
  f.node('mute').checked=false;f.node('mute').events.change();const again=[...f.timers].find(([,t])=>t.ms===0);assert.ok(again)
  await run(0);assert.equal(f.calls.filter(x=>x[1]?.action==='audio-ready').length,1)
  const pending=[...f.timers].find(([,v])=>v.ms===250);assert.ok(pending)
  f.room().events.Disconnected();assert.equal([...f.timers.values()].filter(t=>t.ms===0).length,0)
  await pending[1].fn();assert.equal(f.calls.filter(x=>x[1]?.action==='audio-ready').length,1)
})
test('SDK unmuting cannot expose an unsealed or withdrawn sink; terminal media error holds',async()=>{
  const f=fixture({activities:true,stateHeld:true});await f.sign();await f.join();await settle()
  const track={kind:'audio',count:0,attach(e){this.count++;this.element=e;e.srcObject={fixture:'remote'};e.muted=false},detach(){/* SDK may leave element unchanged */}}
  f.room().events.TrackSubscribed(track,publication,participant);await settle();await f.node('enable-audio').events.click()
  assert.equal(track.count,0);assert.equal(f.node('audio').children.length,0)
  f.setStateHeld(false);const t=[...f.timers].find(([,v])=>v.ms===3000);f.timers.delete(t[0]);t[1].fn();await settle()
  assert.equal(track.count,1);assert.equal(track.element.muted,false)
  const first=track.element;f.node('mute').checked=true;f.node('mute').events.change()
  await f.node('enable-audio').events.click();assert.equal(first.srcObject,null);assert.equal(first.removed,true);assert.equal(track.count,1)
  // A late SDK unmute on the discarded element cannot restore its media.
  first.muted=false;assert.equal(first.srcObject,null)
  f.node('mute').checked=false;f.node('mute').events.change();assert.equal(track.count,2);assert.notEqual(track.element,first)
  const second=track.element;second.events.error();assert.equal(second.srcObject,null);assert.equal(second.removed,true)
  assert.match(f.node('status').textContent,/Playback held/);assert.ok(f.calls.some(x=>x[0]==='disconnect'))
  assert.equal([...f.timers.values()].filter(v=>v.ms===0||v.ms===5000).length,0)
})
