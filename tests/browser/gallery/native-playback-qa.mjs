// A real Chromium media-element check, with synthetic auth, artwork and
// room/SDK transport. No provider, hosted user, or external network is used.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {galleryAudienceDocument,galleryViewerHeaders} from '../../../lib/events/gallery-close-look-viewer.ts'
import {GALLERY_VIEWER_CLIENT} from '../../../lib/events/gallery-close-look-viewer-client.ts'

const {chromium}=createRequire(import.meta.url)('playwright')
const origin='https://gallery-browser-fixture.invalid'
const config={origin,databaseUrl:origin+'/fixture-db',anonKey:'fixture-only',livekitUrl:'wss://gallery-rtc-fixture.invalid',interactionEnabled:true}
const nonce='nativeGalleryFixture'
// A generated, synthetic 2×2 WebP, not production artwork. Real image decode
// and byte validation must succeed before the browser releases audio.
const artworkBytes=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQqOIVpf+BiOh/AAA=','base64')
const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:createHash('sha256').update(artworkBytes).digest('hex'),
  title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
const digest=id=>createHash('sha256').update(JSON.stringify(id)).digest('hex')
const audioBinding={participantSha256:digest('PA_native_fixture'),trackSha256:digest('TR_native_fixture')}
const state={role:'guest',round:'first',questionOpen:true,handoffOpen:false,phase:'first-look',validForMs:25000,audioValidForMs:25000,artwork,audioBinding}

// Only the SDK adapter is simulated. AudioContext, MediaStream, HTMLAudioElement,
// srcObject, readyState, currentTime, events, and image decode remain native.
// Silence is sourced locally from Web Audio at gain 0, never a provider call.
const sdk=String.raw`
(() => {
  class Room {
    constructor(){this.events={};this.canPlaybackAudio=false;this.audio=new AudioContext();
      const source=this.audio.createConstantSource(),gain=this.audio.createGain(),out=this.audio.createMediaStreamDestination();
      gain.gain.value=0;source.connect(gain).connect(out);source.start();this.stream=out.stream;
      this.track={kind:'audio',attach:e=>{this.sink=e;e.srcObject=this.stream;e.muted=false;void e.play().catch(()=>{})},detach:()=>{this.sink=null}};}
    on(event,callback){this.events[event]=callback;return this}
    async connect(){this.events.TrackSubscribed(this.track,{trackName:'cafe-sativa-zaria-gallery-event',trackSid:'TR_native_fixture'},{sid:'PA_native_fixture'})}
    async startAudio(){await this.audio.resume();this.canPlaybackAudio=true;if(this.sink){this.sink.muted=false;await this.sink.play()}this.events.AudioPlaybackStatusChanged()}
    async disconnect(){this.stream.getTracks().forEach(t=>t.stop());await this.audio.close()}
  }
  window.LivekitClient={Room,RoomEvent:Object.fromEntries(['TrackSubscribed','TrackUnsubscribed','Reconnecting','Disconnected','AudioPlaybackStatusChanged'].map(k=>[k,k])),Track:{Kind:{Audio:'audio'}}};
})();`

const browser=await chromium.launch({headless:true})
const errors=[]
async function guest(index){
  const ctx=await browser.newContext({serviceWorkers:'block'}), page=await ctx.newPage()
  const access='e30.'+Buffer.from(JSON.stringify({iss:config.databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',
    sub:`339fc640-80d0-472a-9d92-ea2d1bcd8f5${index}`,session_id:`339fc640-80d0-472a-9d92-ea2d1bcd8f6${index}`,exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.sig'
  const calls=[];let sealed=false
  page.on('pageerror',e=>errors.push(e.message))
  await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url())
    if(url.origin!==origin){errors.push('unexpected browser network origin');return route.abort()}
    const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
    if(url.pathname==='/fixture')return route.fulfill({status:200,headers:galleryViewerHeaders(nonce,config),body:galleryAudienceDocument(nonce,config,GALLERY_VIEWER_CLIENT)})
    if(url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''})
    if(url.pathname==='/internal/gallery/audience/sdk')return route.fulfill({status:200,contentType:'application/javascript',body:sdk})
    if(url.pathname===artwork.path)return route.fulfill({status:200,contentType:'image/webp',body:artworkBytes})
    if(url.pathname==='/fixture-db/auth/v1/token')return json({access_token:access,refresh_token:'fixture-refresh'})
    if(url.pathname==='/fixture-db/auth/v1/logout')return json({})
    if(url.pathname==='/api/internal/gallery/audience-admission'||url.pathname==='/api/internal/gallery/audience-interaction'){
      assert.equal(request.headers().authorization,'Bearer '+access)
      const body=request.postDataJSON();calls.push(body)
      if(body.action==='join')return json({token:'fixture-room-ticket'})
      if(body.action==='confirm')return json({confirmed:true})
      if(body.action==='state')return sealed?json(state):json({},423)
      if(body.action==='audio-ready'){assert.deepEqual(body,{action:'audio-ready',...audioBinding});return json({status:'accepted'})}
    }
    errors.push('unexpected request '+url.pathname);return route.abort()
  })
  await page.goto(origin+'/fixture')
  await page.locator('#email').fill(`guest${index}@example.invalid`)
  await page.locator('#password').fill('synthetic-only')
  await page.locator('#signin').click()
  await page.locator('#join').click()
  await page.locator('#enable-audio').waitFor({state:'visible'})
  await page.waitForFunction(()=>!document.querySelector('#enable-audio').disabled)
  await page.waitForFunction(()=>document.querySelector('#activity-status').textContent.includes('await verification'))
  assert.equal(await page.locator('#audio audio').count(),0)
  return {ctx,page,calls,seal:()=>{sealed=true},revoke:()=>{sealed=false},count:action=>calls.filter(c=>c.action===action).length}
}
const waitCount=async(g,action,n)=>{
  const deadline=Date.now()+10000
  while(g.count(action)<n&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100))
  assert.ok(g.count(action)>=n,`guest failed to produce ${action} observation ${n}`)
}
try{
  const [a,b]=await Promise.all([guest(1),guest(2)])
  for(const g of [a,b]){
    g.seal();await g.page.locator('#activity-refresh').click()
    await g.page.locator('#approved-artwork').waitFor({state:'visible'})
    await g.page.locator('#audio audio').waitFor({state:'attached'})
    assert.equal(g.count('audio-ready'),0,'attachment alone cannot attest opening')
  }
  // Separate media-element clocks: first guest cannot stand in for the second.
  await a.page.locator('#enable-audio').click();await waitCount(a,'audio-ready',1)
  assert.equal(b.count('audio-ready'),0,'second guest has not enabled sound')
  await b.page.locator('#enable-audio').click();await waitCount(b,'audio-ready',1)
  for(const g of [a,b]){
    const native=await g.page.locator('#audio audio').evaluate(e=>({stream:e.srcObject instanceof MediaStream,muted:e.muted,paused:e.paused,ready:e.readyState,time:e.currentTime}))
    assert.ok(native.stream&&!native.muted&&!native.paused&&native.ready>=2&&native.time>=.15,JSON.stringify(native))
    assert.equal(g.count('join'),1)
  }
  // Revoke guest A's native output, including a late SDK-style unmute. Its
  // discarded element may never regain media or emit another observation.
  await a.page.locator('#audio audio').evaluate(e=>{window.discardedFixtureSink=e})
  await a.page.locator('#mute').check()
  assert.equal(await a.page.locator('#audio audio').count(),0)
  assert.equal(await a.page.evaluate(()=>{const e=window.discardedFixtureSink;e.muted=false;return e.srcObject===null&&e.paused&&!e.isConnected}),true)
  const mutedCount=a.count('audio-ready'),otherCount=b.count('audio-ready')
  await waitCount(b,'audio-ready',otherCount+1)
  assert.equal(a.count('audio-ready'),mutedCount)
  await a.page.locator('#mute').uncheck();await waitCount(a,'audio-ready',mutedCount+1)
  // A fresh rejected activity read withdraws the lease synchronously.
  a.revoke();await a.page.locator('#activity-refresh').click()
  await a.page.waitForFunction(()=>!document.querySelector('#audio audio'))
  assert.equal(await a.page.locator('#approved-artwork').isVisible(),false)
  for(const g of [a,b]){await g.page.locator('#leave').click();await g.ctx.close()}
  assert.deepEqual(errors,[])
  console.log('Gallery native browser: separate synthetic sessions observed advancing MediaStream clocks; mute, withdrawn lease and discarded sink held; no external network or hosted acceptance.')
}finally{await browser.close()}
