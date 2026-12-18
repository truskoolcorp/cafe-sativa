// The pinned browser LiveKit SDK and real Python Gallery audio transport
// meet in a loopback-only local room. Auth, booking, and permits are fixtures.
import assert from 'node:assert/strict'
import {createHash,X509Certificate} from 'node:crypto'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createServer} from 'node:https'
import {request as httpRequest} from 'node:http'
import {connect as tcpConnect} from 'node:net'
import {galleryAudienceDocument,galleryViewerHeaders} from '../../../lib/events/gallery-close-look-viewer.ts'
import {GALLERY_VIEWER_CLIENT} from '../../../lib/events/gallery-close-look-viewer-client.ts'
import {handleGalleryInteraction} from '../../../lib/events/gallery-close-look-interaction.ts'
import {galleryProviderRoster,galleryProviderRosterMatches} from '../../../lib/events/gallery-close-look-provider-roster.ts'
import {readProtectedGalleryRoomReadiness} from '../../../lib/events/gallery-close-look-roster.ts'
import {readyDuringGalleryEvent} from '../../../lib/events/gallery-close-look-opening.ts'
import {galleryVoiceOccurrence} from '../../../lib/events/gallery-close-look-dispatch.ts'
import {RoomServiceClient} from 'livekit-server-sdk'
import {seedBrowserOpening} from '../../db/gallery-browser-opening-db.mjs'

const {chromium}=createRequire(import.meta.url)('playwright')
// LiveKit reserves 7881 for ICE/TCP. Keep the HTTPS signaling fixture distinct.
const origin='https://127.0.0.1:17881',rtcOrigin='wss://127.0.0.1:17881'
const config={origin,databaseUrl:origin+'/fixture-db',anonKey:'fixture-only',livekitUrl:rtcOrigin,interactionEnabled:true}
const nonce='galleryLoopbackFixture'
const sdk=await readFile(new URL('../../../node_modules/livekit-client/dist/livekit-client.umd.js',import.meta.url),'utf8')
const artworkBytes=Buffer.from('UklGRh4AAABXRUJQVlA4TBEAAAAvAUAAAAdQqOIVpf+BiOh/AAA=','base64')
const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:createHash('sha256').update(artworkBytes).digest('hex'),
  title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
// Exercise the production HTTPS/WSS CSP unchanged. The loopback-only TLS
// proxy preserves native WebSocket handshakes (including failed upgrades and
// SDK version fallback), unlike a Playwright WebSocket message relay.
const headers=galleryViewerHeaders(nonce,config)
const endpoints=[];const sockets=new Set();const tlsFailures=[]
const isRTC=path=>path==='/rtc'||path.startsWith('/rtc/')
const acceptedRTC=url=>url.origin===rtcOrigin&&isRTC(url.pathname)
const certificate=await readFile(process.env.GALLERY_FIXTURE_TLS_CERT)
const trustPin=createHash('sha256').update(new X509Certificate(certificate).publicKey.export({type:'spki',format:'der'})).digest('base64')
const proxy=createServer({key:await readFile(process.env.GALLERY_FIXTURE_TLS_KEY),cert:certificate},(req,res)=>{
  const path=new URL(req.url,origin).pathname
  // Real TLS navigation and static responses, not Playwright fulfilled HTML.
  if(req.method==='GET'&&path==='/fixture'){res.writeHead(200,headers).end(galleryAudienceDocument(nonce,config,GALLERY_VIEWER_CLIENT));return}
  if(req.method==='GET'&&path==='/internal/gallery/audience/sdk'){res.writeHead(200,{'Content-Type':'application/javascript','X-Content-Type-Options':'nosniff','Cache-Control':'no-store'}).end(sdk);return}
  if(req.method==='GET'&&path===artwork.path){res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'no-store'}).end(artworkBytes);return}
  if(req.method==='GET'&&path==='/favicon.ico'){res.writeHead(204).end();return}
  if(!isRTC(path)){res.writeHead(404).end();return}
  const entry={kind:'http',path,status:null};endpoints.push(entry)
  const upstream=httpRequest({hostname:'127.0.0.1',port:7880,path:req.url,method:req.method,headers:req.headers},answer=>{
    entry.status=answer.statusCode;res.writeHead(answer.statusCode,answer.headers);answer.pipe(res)
  });upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(upstream)
})
proxy.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket))})
proxy.on('tlsClientError',error=>tlsFailures.push(typeof error.code==='string'?error.code:'TLS_ERROR'))
proxy.on('upgrade',(req,socket,head)=>{
  const path=new URL(req.url,origin).pathname
  if(!isRTC(path)){socket.destroy();return}
  const entry={kind:'upgrade',path,status:null};endpoints.push(entry)
  socket.pause();const upstream=tcpConnect(7880,'127.0.0.1')
  upstream.once('data',bytes=>{const status=/^HTTP\/1\.[01] (\d{3})/.exec(bytes.toString('latin1',0,32));entry.status=status?Number(status[1]):null})
  upstream.once('connect',()=>{
    const fields=[];for(let i=0;i<req.rawHeaders.length;i+=2)fields.push(req.rawHeaders[i]+': '+req.rawHeaders[i+1])
    upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${fields.join('\r\n')}\r\n\r\n`)
    if(head.length)upstream.write(head)
    socket.pipe(upstream).pipe(socket);socket.resume()
  })
  upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.once('close',()=>upstream.destroy());upstream.once('close',()=>socket.destroy())
})
await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(17881,'127.0.0.1',resolve)})

const child=spawn('python',['-u','services/zaria-voice-agent/local_gallery_browser_qa.py'],{
  stdio:['pipe','pipe','inherit'],env:{PATH:process.env.PATH,PYTHONUNBUFFERED:'1'}})
const messages=[];let exitCode=null,browser=null,binding=null,openingDb=null
// A separate server-side client reads the actual loopback provider. Never use
// ambient credentials or a remote endpoint in this fixture.
const roomService=new RoomServiceClient('http://127.0.0.1:7880','devkey','secret')
const identities=['browser-guest-one','browser-guest-two','browser-fixture-moderator']
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
let roomName,providerRoomSid,providerRoster,providerWorker,booking,approval,occurrence
const fixtureActors=new Map()
// Synthetic admission/capacity records are deliberately bound to the exact
// real first provider snapshot, not regenerated from a changed roster.
const readReadiness=(changeAdmissions=rows=>rows,changeCapacity=value=>value)=>readProtectedGalleryRoomReadiness(booking,approval,{
  now:Date.now,roomService,
  readAdmissions:async room=>{assert.equal(room,roomName);return changeAdmissions(identities.map(identity=>{
    const actor=fixtureActors.get(identity)
    return {...actor,providerIdentity:identity,providerSid:providerRoster.get(identity),approvalRef:approval.approvalRef,
      occurrenceKey:occurrence.key,roomId:roomName,authenticated:true,verifiedAtMs:Date.now(),
      authorizedFromMs:approval.doorsAtMs,authorizedUntilMs:approval.closesAtMs+1000}
  }))},
  readCapacity:async key=>{assert.equal(key,occurrence.key);return changeCapacity({reservationRef:'local-fixture-capacity',
    occurrenceKey:key,workerVersion:approval.workerVersion,reservedUntilMs:approval.closesAtMs+1000,
    withinExistingAllowance:true,noAdditionalSpend:true})}
},providerWorker)
const lineReader=createInterface({input:child.stdout})
lineReader.on('line',line=>{try{const data=JSON.parse(line);if(data&&typeof data.stage==='string')messages.push(data)}catch{/* Never log fixture tokens. */}})
child.on('exit',code=>{exitCode=code??-1})
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function stage(name){
  const end=Date.now()+20000
  while(Date.now()<end){const found=messages.find(x=>x.stage===name);if(found)return found;if(exitCode!==null)break;await wait(50)}
  throw Error('loopback publisher missing stage: '+name)
}
const errors=[]
// Shared synthetic RPC results, keyed by the isolated synthetic session.
// The real interaction request handler authenticates the exact fixture token,
// validates its claims, routes actions and gates responses. Authentication and
// DB remain fixtures; provider binding uses real loopback service readbacks.
let phase='first-look';const ballots=new Map(),questions=new Map();let acknowledged=false,departOnHandoffRead=null
const privateQuestion='Fixture private question about accessibility.'
const handoff={ref:'339fc640-80d0-472a-9d92-ea2d1bcd8f81',sha:createHash('sha256').update(privateQuestion).digest('hex'),text:privateQuestion}
async function guest(index,ticket,role='guest'){
  // Do not register routeWebSocket at all: Playwright may install a global
  // message relay even when a socket fails to match a predicate. The real
  // browser performs TLS and signaling directly; CSP permits only loopback.
  const ctx=await browser.newContext({serviceWorkers:'block'})
  const page=await ctx.newPage()
  const native=[];const cdp=await ctx.newCDPSession(page);await cdp.send('Network.enable')
  cdp.on('Network.webSocketCreated',e=>{const u=new URL(e.url);native.push({kind:'ws-created',path:acceptedRTC(u)?u.pathname:'unexpected'});if(!acceptedRTC(u)){errors.push('unexpected websocket');void ctx.close()}})
  cdp.on('Network.webSocketHandshakeResponseReceived',e=>native.push({kind:'ws-response',status:e.response.status}))
  cdp.on('Network.webSocketFrameError',()=>native.push({kind:'ws-error'}))
  page.on('requestfailed',r=>{const code=r.failure()?.errorText?.match(/net::ERR_[A-Z_]+/)?.[0];if(code)native.push({kind:'request-failed',code})})
  page.on('console',m=>{if(m.type()==='error'&&/Content Security Policy/i.test(m.text()))native.push({kind:'csp-block'})})
  const account=`339fc640-80d0-472a-9d92-ea2d1bcd8f5${index}`,session=`339fc640-80d0-472a-9d92-ea2d1bcd8f6${index}`
  fixtureActors.set(identities[index-1],{accountRef:account,sessionRef:session,role})
  const access='e30.'+Buffer.from(JSON.stringify({iss:config.databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',
    sub:account,session_id:session,exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.sig'
  const calls=[];let revoked=false
  const rpcCalls=[]
  page.on('pageerror',()=>errors.push('viewer page error'))
  await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url())
    if(url.origin!==origin){errors.push('unexpected HTTP origin');return route.abort()}
    if(isRTC(url.pathname)||['/fixture','/favicon.ico','/internal/gallery/audience/sdk',artwork.path].includes(url.pathname))return route.continue()
    const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
    if(url.pathname==='/fixture-db/auth/v1/token')return json({access_token:access,refresh_token:'fixture-refresh'})
    if(url.pathname==='/fixture-db/auth/v1/logout')return json({})
    if(url.pathname==='/api/internal/gallery/audience-admission'){
      assert.equal(request.headers().authorization,'Bearer '+access)
      const body=request.postDataJSON();calls.push(body)
      if(body.action==='join')return json({token:ticket})
      if(body.action==='confirm')return json({confirmed:true})
    }
    if(url.pathname==='/api/internal/gallery/audience-interaction'){
      const body=request.postDataJSON();calls.push(body)
      const proof=()=>binding&&!revoked?{identity:identities[index-1],sid:providerRoster.get(identities[index-1]),role,roomSid:providerRoomSid,receiptId:'local-fixture',startupRef:openingDb?.startupRef??session,
        bindingSha256:'d'.repeat(64),participantSidSha256:binding.participantSha256,trackSidSha256:binding.trackSha256}:null
      const assertActor=actor=>{assert.equal(actor.account,account);assert.equal(actor.session,session)}
      const response=await handleGalleryInteraction(new Request(request.url(),{method:request.method(),headers:await request.allHeaders(),body:request.postData()}),
        {...config,environment:'preview',enabled:true},{now:Date.now,verifyUser:async jwt=>jwt===access&&!revoked?account:null,
          verifyBinding:async(actor,p)=>{assertActor(actor);assert.deepEqual(p,proof());
            const rooms=await roomService.listRooms([roomName]);if(rooms.length!==1||rooms[0].sid!==providerRoomSid)return null
            const readiness=await readReadiness()
            if(!readiness||!readyDuringGalleryEvent(approval,occurrence,readiness,Date.now())||readiness.providerRoster.get(p.identity)!==p.sid)return null
            const matches=v=>v.accountRef===actor.account&&v.sessionRef===actor.session
            if(p.role==='guest'?!readiness.guests.some(matches):!matches(readiness.moderator))return null
            const rows=await roomService.listParticipants(roomName)
            return galleryProviderRosterMatches(rows,providerRoster,providerWorker)?artwork:null},
          access:async(action,actor,p,input)=>{
            assertActor(actor);rpcCalls.push(action)
            if(openingDb&&phase==='first-look'&&['context','state','audio-ready'].includes(action))return revoked?null:openingDb.access(action,actor,p,input)
            if(action==='context')return proof()
            assert.deepEqual(p,proof());if(revoked)return null
            const round=phase==='first-look'?'first':phase==='second-look'?'second':null
            const elapsedMs=phase==='first-look'?1000:phase==='second-look'?540000:600000
            if(action==='state')return {role,round:role==='guest'?round:null,questionOpen:role==='guest'&&phase==='first-look',handoffOpen:role==='moderator'&&phase==='questions',elapsedMs,validForMs:25000,audioValidForMs:25000}
            if(action==='audio-ready'){assert.equal(role,'guest');assert.deepEqual(input,{action:'audio-ready',...binding});return {status:'observed'}}
            if(action==='vote'){
              assert.equal(role,'guest');assert.ok(round);assert.equal(input.round,round);assert.ok(!ballots.has(`${index}:${round}`))
              ballots.set(`${index}:${round}`,input.choice);return {status:'accepted'}
            }
            if(action==='question'){
              assert.equal(role,'guest');assert.equal(phase,'first-look');assert.ok(!questions.has(index));assert.equal(input.text,privateQuestion)
              questions.set(index,input.text);return {status:'accepted'}
            }
            if(action==='handoff-read'){
              assert.equal(role,'moderator');assert.equal(phase,'questions');assert.equal(questions.get(1),handoff.text)
              const rows=[{...handoff,acknowledged}]
              // A real participant can depart while the private DB read is
              // outstanding. Do not return the materialized rows until the
              // independent provider snapshot proves that this happened.
              if(departOnHandoffRead){const depart=departOnHandoffRead;departOnHandoffRead=null;await depart()}
              return rows
            }
            if(action==='handoff-ack'){
              assert.equal(role,'moderator');assert.equal(phase,'questions');assert.equal(acknowledged,false)
              assert.deepEqual(input,{action:'handoff-ack',ref:handoff.ref,sha:handoff.sha});acknowledged=true;return {status:'acknowledged'}
            }
            return null
          }})
      return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()})
    }
    errors.push('unexpected fixture request '+url.pathname);return route.abort()
  })
  await page.goto(origin+'/fixture')
  assert.deepEqual(await page.evaluate(()=>({secure:isSecureContext,rtc:typeof RTCPeerConnection,sdk:typeof window.LivekitClient?.Room})),{secure:true,rtc:'function',sdk:'function'})
  await page.locator('#email').fill(`guest${index}@example.invalid`);await page.locator('#password').fill('synthetic-only')
  await page.locator('#signin').click();await page.locator('#join').click()
  try{await page.waitForFunction(()=>!document.querySelector('#enable-audio').disabled||/held|disconnected|timed out/i.test(document.querySelector('#status').textContent),{},{timeout:30000});assert.equal(await page.locator('#enable-audio').isEnabled(),true)}
  catch{throw Error('guest '+index+' admission: '+JSON.stringify({status:await page.locator('#status').textContent(),actions:calls.map(c=>c.action),endpoints,tlsFailures,native,errors}))}
  assert.equal(await page.locator('#audio audio').count(),0)
  return {ctx,page,revoke:()=>{revoked=true},count:action=>calls.filter(c=>c.action===action).length,rpcCount:action=>rpcCalls.filter(c=>c===action).length,
    attempt:body=>page.evaluate(async({body,access})=>{const r=await fetch('/api/internal/gallery/audience-interaction',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+access},body:JSON.stringify(body)});return {status:r.status,text:await r.text()}},{body,access})}
}
async function observe(g){
  await g.page.locator('#activity-refresh').click()
  await g.page.locator('#approved-artwork').waitFor({state:'visible',timeout:10000})
  await g.page.locator('#audio audio').waitFor({state:'attached',timeout:10000})
  await g.page.locator('#enable-audio').click()
  const deadline=Date.now()+10000
  while(g.count('audio-ready')<1&&Date.now()<deadline)await wait(100)
  assert.ok(g.count('audio-ready')>0,'no real RTC media-clock observation')
  const clock=await g.page.locator('#audio audio').evaluate(e=>({stream:e.srcObject instanceof MediaStream,muted:e.muted,paused:e.paused,time:e.currentTime,ready:e.readyState}))
  assert.ok(clock.stream&&!clock.muted&&!clock.paused&&clock.time>=.15&&clock.ready>=2,JSON.stringify(clock))
  // Measure actual received PCM independently of the viewer's clock assertion.
  // Analyser output is connected through a zero-gain sink, not another speaker.
  await g.page.locator('#audio audio').evaluate(async e=>{
    const ctx=new AudioContext(),source=ctx.createMediaStreamSource(e.srcObject),analyser=ctx.createAnalyser(),mute=ctx.createGain()
    mute.gain.value=0;source.connect(analyser).connect(mute).connect(ctx.destination)
    await ctx.resume();window.galleryFixtureAnalysis={ctx,source,analyser,mute}
  })
}
async function refreshPhase(g,prompt){
  await g.page.locator('#activity-refresh').click()
  await g.page.waitForFunction(s=>document.querySelector('#phase-prompt').textContent.startsWith(s),prompt,{timeout:10000})
}
async function status(g,expected){
  await g.page.waitForFunction(s=>document.querySelector('#activity-status').textContent===s,expected,{timeout:10000})
}
async function vote(g,choice,round){
  await g.page.locator('#vote-choice').selectOption(choice)
  await g.page.locator('#vote-submit').click()
  await status(g,'Vote: accepted')
  await g.page.waitForFunction(()=>document.querySelector('#vote-fields').disabled&&!document.querySelector('#activity-refresh').disabled)
  // A repeated DOM event cannot bypass the viewer's per-round guard.
  await g.page.locator('#vote-submit').dispatchEvent('click')
  assert.equal(g.count('vote'),round==='first'?1:2)
}
try{
  const ticketStage=await stage('tickets'),{tickets}=ticketStage;roomName=ticketStage.roomName
  assert.match(roomName,/^cs-gallery-close-look-339fc640-80d0-472a-9d92-ea2d1bcd8f88-[0-9]{13}$/)
  assert.equal(tickets.length,3);assert.equal(new Set(tickets).size,3)
  // Trust only the ephemeral fixture's public key, not arbitrary certificate
  // failures in Chromium. There is no hosted certificate exception.
  // Chromium's wildcard resolver also maps numeric IP hosts. Explicitly
  // exempt only the fixture's loopback address; all remote names remain held.
  browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',`--ignore-certificate-errors-spki-list=${trustPin}`]})
  const [a,b,m]=await Promise.all([guest(1,tickets[0]),guest(2,tickets[1]),guest(3,tickets[2],'moderator')])
  assert.equal(a.count('audio-ready')+b.count('audio-ready'),0)
  child.stdin.write('join\n')
  const audience=await stage('audience-admitted');assert.equal(audience.guestCount,2);assert.equal(audience.moderatorCount,1)
  console.log('Gallery loopback RTC: independently confirmed three distinct subscribe-only browser participants with no publications.')
  const sealed=(await stage('sealed')).binding
  const rooms=await roomService.listRooms([roomName]);assert.equal(rooms.length,1);assert.equal(rooms[0].name,roomName);providerRoomSid=rooms[0].sid
  const rows=await roomService.listParticipants(roomName),hosts=rows.filter(p=>p.identity==='browser-fixture-host')
  assert.equal(hosts.length,1);const host=hosts[0];assert.equal(host.tracks.length,1)
  providerWorker={identity:host.identity,sid:host.sid,trackSid:host.tracks[0].sid}
  providerRoster=galleryProviderRoster(rows,providerWorker);assert.ok(providerRoster)
  assert.deepEqual([...providerRoster.keys()].sort(),[...identities].sort())
  assert.deepEqual(sealed,{participantSha256:digest(providerWorker.sid),trackSha256:digest(providerWorker.trackSid)})
  const eventId='339fc640-80d0-472a-9d92-ea2d1bcd8f88',startsAtMs=Number(roomName.slice(-13))
  booking={eventId,startsAtMs,approved:true};occurrence=galleryVoiceOccurrence(booking);assert.equal(occurrence.room,roomName)
  approval={approvalRef:'local-fixture-approval',databaseRef:'abcdefghijklmnopqrst',deploymentId:'dpl_fixture',siteCommit:'a'.repeat(40),
    workerVersion:'local-fixture-worker',eventId,providerRoomId:roomName,doorsAtMs:startsAtMs-60000,startsAtMs,closesAtMs:startsAtMs+900000,
    unattendedQuestionPolicy:'canonical-facts-v1',unattendedModeratorSha256:digest([fixtureActors.get(identities[2]).accountRef,fixtureActors.get(identities[2]).sessionRef])}
  const ready=await readReadiness();assert.ok(readyDuringGalleryEvent(approval,occurrence,ready,Date.now()))
  assert.equal(ready.guests.length,2);assert.equal(ready.moderator.accountRef,fixtureActors.get(identities[2]).accountRef)
  for(const mutate of [
    xs=>xs.map((x,i)=>i===1?{...x,sessionRef:xs[0].sessionRef}:x),
    xs=>xs.map((x,i)=>i===1?{...x,providerSid:'PA_unbound'}:x),
    xs=>xs.map((x,i)=>i===2?{...x,authorizedUntilMs:approval.closesAtMs}:x),
    xs=>xs.map((x,i)=>i===2?{...x,authenticated:false}:x),
    xs=>xs.map((x,i)=>i===2?{...x,sessionRef:xs[2].sessionRef+'-changed'}:x),
  ])assert.equal(readyDuringGalleryEvent(approval,occurrence,await readReadiness(mutate),Date.now()),false)
  assert.equal(await readReadiness(undefined,c=>({...c,noAdditionalSpend:false})),null)
  assert.ok(galleryProviderRosterMatches(await roomService.listParticipants(roomName),providerRoster,providerWorker))
  console.log('Gallery loopback RTC: actual provider roster passed production admission readiness; duplicate session, unbound SID, expired or unauthenticated moderator, changed accountable session and unapproved capacity held.')
  openingDb=seedBrowserOpening({approval,occurrence,roomSid:providerRoomSid,roster:providerRoster,actors:fixtureActors,sealed})
  binding=sealed
  console.log('Gallery loopback RTC: independently confirmed the single exact host audio publication.')
  assert.equal(openingDb.opening('read'),false);assert.equal(openingDb.opening('reserve'),null)
  async function waitObservations(count){const end=Date.now()+5000;while(openingDb.observations()!==count&&Date.now()<end)await wait(50);assert.equal(openingDb.observations(),count)}
  await observe(a);await waitObservations(1)
  assert.equal(openingDb.opening('read'),false);assert.equal(openingDb.opening('reserve'),null)
  await observe(b);await waitObservations(2)
  assert.equal(openingDb.opening('read'),true)
  // Verify silence before claiming the fixture cue. This is the same local
  // worker track observed by two different real RTC browser subscribers.
  for(const g of [a,b])assert.ok(await g.page.evaluate(()=>{const a=window.galleryFixtureAnalysis.analyser,x=new Float32Array(a.fftSize);a.getFloatTimeDomainData(x);return Math.max(...x.map(Math.abs))<.012}))
  // The exact native provider roster stays connected while the disposable
  // Auth session expires. A previously valid RTC snapshot must not permit
  // a cue without the accountable human moderator's current authorization.
  openingDb.expireModerator(true)
  assert.ok(galleryProviderRosterMatches(await roomService.listParticipants(roomName),providerRoster,providerWorker))
  assert.equal(openingDb.opening('read'),false);assert.equal(openingDb.opening('reserve'),null)
  openingDb.expireModerator(false)
  const permit=openingDb.opening('reserve');assert.equal(permit.cue,'first-look');assert.equal(openingDb.opening('reserve'),null)
  openingDb.expireModerator(true)
  assert.equal(openingDb.opening('consume',permit.claimRef),null);assert.equal(openingDb.consumed(),0)
  openingDb.expireModerator(false)
  assert.equal(openingDb.opening('consume',permit.claimRef),true);assert.equal(openingDb.opening('consume',permit.claimRef),false);assert.equal(openingDb.consumed(),1)
  console.log('Gallery loopback RTC + disposable PostgreSQL: zero/one viewer observation and expired moderator authorization held despite connected roster; two admitted browsers and current moderator permitted exactly one first-look cue.')
  child.stdin.write('speak\n')
  await Promise.all([a,b].map(g=>g.page.waitForFunction(()=>{const a=window.galleryFixtureAnalysis.analyser,x=new Float32Array(a.fftSize);a.getFloatTimeDomainData(x);return Math.max(...x.map(Math.abs))>.025},{},{timeout:10000})))
  assert.equal((await stage('played')).result,'local-playout')
  for(const g of [a,b,m])assert.equal(g.count('join'),1)
  await refreshPhase(m,'First look')
  assert.equal(await m.page.locator('#vote-fields').isVisible(),false)
  assert.equal(await m.page.locator('#question-fields').isVisible(),false)
  await Promise.all([vote(a,'saxophone','first'),vote(b,'sunset','first')])
  await a.page.locator('#question-text').fill(privateQuestion);await a.page.locator('#question-submit').click()
  await status(a,'Question: accepted');assert.equal(await a.page.locator('#question-text').inputValue(),'')
  assert.equal(await b.page.locator('#handoff-section').isVisible(),false)
  assert.ok(!(await b.page.locator('body').textContent()).includes(privateQuestion))
  const sinks=await Promise.all([a,b].map(g=>g.page.locator('#audio audio').elementHandle()))
  phase='second-look';await Promise.all([a,b,m].map(g=>refreshPhase(g,'Second look')))
  for(const g of [a,b])assert.equal(await g.page.locator('#question-fields').isVisible(),false)
  await Promise.all([vote(a,'sunset','second'),vote(b,'something-else','second')])
  assert.deepEqual(Object.fromEntries(ballots),{'1:first':'saxophone','2:first':'sunset','1:second':'sunset','2:second':'something-else'})
  assert.equal(questions.size,1)
  phase='questions';await Promise.all([a,b,m].map(g=>refreshPhase(g,'Questions')))
  for(const [i,g] of [a,b].entries()){
    assert.equal(await g.page.locator('#vote-fields').isVisible(),false)
    assert.equal(await g.page.locator('#handoff-section').isVisible(),false)
    assert.equal(await sinks[i].evaluate(e=>e.isConnected&&e===document.querySelector('#audio audio')),true)
  }
  await m.page.locator('#handoff-read').click();await status(m,'Private handoffs loaded.')
  assert.equal(await m.page.locator('#handoff-list p').textContent(),privateQuestion)
  await m.page.locator('#handoff-list button').click();await status(m,'Handoff: acknowledged')
  assert.equal(acknowledged,true)
  for(const g of [a,b]){
    assert.equal(g.count('handoff-read')+g.count('handoff-ack'),0)
    assert.ok(!(await g.page.locator('body').textContent()).includes(privateQuestion))
  }
  assert.equal(m.count('audio-ready')+m.count('vote')+m.count('question'),0)
  assert.equal(m.count('handoff-ack'),1)
  // A malicious viewer can bypass hidden DOM controls. The actual server
  // handler must reject these direct same-origin requests before its RPC.
  assert.deepEqual(await a.attempt({action:'handoff-read'}),{status:404,text:''});assert.equal(a.rpcCount('handoff-read'),0)
  assert.deepEqual(await m.attempt({action:'vote',round:'second',choice:'sunset'}),{status:404,text:''});assert.equal(m.rpcCount('vote'),0)
  console.log('Gallery loopback RTC: two independent ballot rounds, private question and moderator-only acknowledgement; real interaction handler rejected direct cross-role requests before RPC; synthetic auth/DB, actual provider readback.')
  // One guest's withdrawal cannot remove the other guest's output.
  await a.page.locator('#mute').check();assert.equal(await a.page.locator('#audio audio').count(),0)
  assert.equal(await b.page.locator('#audio audio').count(),1)
  b.revoke();await b.page.locator('#activity-refresh').click();await b.page.waitForFunction(()=>!document.querySelector('#audio audio'))
  // The ordinary preceding read succeeded; the exact sealed provider roster
  // must still match before this new request. Trigger the actual viewer's
  // departure only after private rows have been fetched, not before RPC.
  assert.ok(galleryProviderRosterMatches(await roomService.listParticipants(roomName),providerRoster,providerWorker))
  const previousReads=m.rpcCount('handoff-read')
  let departureObserved=false
  departOnHandoffRead=async()=>{
    await a.page.evaluate(()=>window.galleryFixtureAnalysis.ctx.close());await a.page.locator('#leave').click();await a.ctx.close()
    const departDeadline=Date.now()+5000
    while((await roomService.listParticipants(roomName)).some(p=>p.identity===identities[0])&&Date.now()<departDeadline)await wait(50)
    const remaining=await roomService.listParticipants(roomName)
    assert.ok(!remaining.some(p=>p.identity===identities[0]))
    // The host and remaining participants stay present: only the exact
    // admitted roster mismatch should cause the post-read response hold.
    assert.deepEqual(remaining.map(p=>p.identity).sort(),[providerWorker.identity,...identities.slice(1)].sort())
    const expectedRemaining=new Map(providerRoster);expectedRemaining.delete(identities[0])
    assert.ok(galleryProviderRosterMatches(remaining,expectedRemaining,providerWorker))
    departureObserved=true
  }
  assert.deepEqual(await m.attempt({action:'handoff-read'}),{status:404,text:''})
  assert.equal(departureObserved,true);assert.equal(departOnHandoffRead,null);assert.equal(m.rpcCount('handoff-read'),previousReads+1)
  console.log('Gallery loopback RTC: actual viewer departure during private handoff read held fetched text with exactly one RPC and empty 404.')
  assert.deepEqual(await m.attempt({action:'handoff-read'}),{status:404,text:''});assert.equal(m.rpcCount('handoff-read'),previousReads+1)
  console.log('Gallery loopback RTC: actual provider participant departure blocked a subsequent private handoff before RPC.')
  await b.page.evaluate(()=>window.galleryFixtureAnalysis.ctx.close());await b.page.locator('#leave').click();await b.ctx.close()
  await m.page.locator('#leave').click();await m.ctx.close()
  child.stdin.write('close\n');child.stdin.end()
  const deadline=Date.now()+5000;while(exitCode===null&&Date.now()<deadline)await wait(50)
  assert.equal(exitCode,0);assert.deepEqual(errors,[])
  console.log('Gallery loopback RTC: two real guest browsers and a separate fixture moderator; Python shared audio passed silent readiness, non-silent PCM, one cue, mute and withdrawn lease; actual request handler, synthetic backend adapters.')
}finally{
  if(browser)await browser.close()
  for(const socket of sockets)socket.destroy()
  await new Promise(resolve=>proxy.close(resolve))
  if(exitCode===null){child.stdin.destroy();child.kill('SIGTERM')}
  lineReader.close()
}
