// The pinned browser LiveKit SDK and real Python Gallery audio transport
// meet in a loopback-only local room. Auth, booking, and permits are fixtures.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {createServer} from 'node:https'
import {request as httpRequest} from 'node:http'
import {connect as tcpConnect} from 'node:net'
import {galleryAudienceDocument,galleryViewerHeaders} from '../../../lib/events/gallery-close-look-viewer.ts'
import {GALLERY_VIEWER_CLIENT} from '../../../lib/events/gallery-close-look-viewer-client.ts'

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
const endpoints=[];const sockets=new Set()
const isRTC=path=>path==='/rtc'||path.startsWith('/rtc/')
const acceptedRTC=url=>url.origin===rtcOrigin&&isRTC(url.pathname)
const proxy=createServer({key:await readFile(process.env.GALLERY_FIXTURE_TLS_KEY),cert:await readFile(process.env.GALLERY_FIXTURE_TLS_CERT)},(req,res)=>{
  const path=new URL(req.url,origin).pathname
  if(!isRTC(path)){res.writeHead(404).end();return}
  const entry={kind:'http',path,status:null};endpoints.push(entry)
  const upstream=httpRequest({hostname:'127.0.0.1',port:7880,path:req.url,method:req.method,headers:req.headers},answer=>{
    entry.status=answer.statusCode;res.writeHead(answer.statusCode,answer.headers);answer.pipe(res)
  });upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()});req.pipe(upstream)
})
proxy.on('connection',socket=>{sockets.add(socket);socket.once('close',()=>sockets.delete(socket))})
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
const messages=[];let exitCode=null,browser=null,binding=null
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
async function guest(index,ticket){
  // The one-use self-signed fixture cert is accepted only in these contexts;
  // never proxy or intercept the permitted signaling socket itself.
  const ctx=await browser.newContext({serviceWorkers:'block',ignoreHTTPSErrors:true})
  await ctx.routeWebSocket(url=>!acceptedRTC(url),ws=>{errors.push('unexpected websocket');ws.close()})
  const page=await ctx.newPage()
  const access='e30.'+Buffer.from(JSON.stringify({iss:config.databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',
    sub:`339fc640-80d0-472a-9d92-ea2d1bcd8f5${index}`,session_id:`339fc640-80d0-472a-9d92-ea2d1bcd8f6${index}`,exp:Math.floor(Date.now()/1000)+600})).toString('base64url')+'.sig'
  const calls=[];let revoked=false
  page.on('pageerror',()=>errors.push('viewer page error'))
  await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url())
    if(url.origin===origin&&isRTC(url.pathname))return route.continue()
    if(url.origin!==origin){errors.push('unexpected HTTP origin');return route.abort()}
    const json=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)})
    if(url.pathname==='/fixture')return route.fulfill({status:200,headers,body:galleryAudienceDocument(nonce,config,GALLERY_VIEWER_CLIENT)})
    if(url.pathname==='/favicon.ico')return route.fulfill({status:204,body:''})
    if(url.pathname==='/internal/gallery/audience/sdk')return route.fulfill({status:200,contentType:'application/javascript',body:sdk})
    if(url.pathname===artwork.path)return route.fulfill({status:200,contentType:'image/webp',body:artworkBytes})
    if(url.pathname==='/fixture-db/auth/v1/token')return json({access_token:access,refresh_token:'fixture-refresh'})
    if(url.pathname==='/fixture-db/auth/v1/logout')return json({})
    if(url.pathname==='/api/internal/gallery/audience-admission'||url.pathname==='/api/internal/gallery/audience-interaction'){
      assert.equal(request.headers().authorization,'Bearer '+access)
      const body=request.postDataJSON();calls.push(body)
      if(body.action==='join')return json({token:ticket})
      if(body.action==='confirm')return json({confirmed:true})
      if(body.action==='state')return binding&&!revoked?json({role:'guest',round:'first',questionOpen:true,handoffOpen:false,phase:'first-look',validForMs:25000,audioValidForMs:25000,artwork,audioBinding:binding}):json({},423)
      if(body.action==='audio-ready'){assert.deepEqual(body,{action:'audio-ready',...binding});return json({status:'accepted'})}
    }
    errors.push('unexpected fixture request '+url.pathname);return route.abort()
  })
  await page.goto(origin+'/fixture')
  await page.locator('#email').fill(`guest${index}@example.invalid`);await page.locator('#password').fill('synthetic-only')
  await page.locator('#signin').click();await page.locator('#join').click()
  try{await page.waitForFunction(()=>!document.querySelector('#enable-audio').disabled,{},{timeout:30000})}
  catch{throw Error('guest '+index+' admission: '+JSON.stringify({status:await page.locator('#status').textContent(),actions:calls.map(c=>c.action),endpoints,errors}))}
  assert.equal(await page.locator('#audio audio').count(),0)
  return {ctx,page,revoke:()=>{revoked=true},count:action=>calls.filter(c=>c.action===action).length}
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
try{
  const {tickets}=await stage('tickets');assert.equal(tickets.length,2);assert.notEqual(tickets[0],tickets[1])
  browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost']})
  const [a,b]=await Promise.all([guest(1,tickets[0]),guest(2,tickets[1])])
  assert.equal(a.count('audio-ready')+b.count('audio-ready'),0)
  child.stdin.write('join\n');binding=(await stage('sealed')).binding
  assert.ok(/^[0-9a-f]{64}$/.test(binding.participantSha256)&&/^[0-9a-f]{64}$/.test(binding.trackSha256))
  await Promise.all([observe(a),observe(b)])
  // Verify silence before claiming the fixture cue. This is the same local
  // worker track observed by two different real RTC browser subscribers.
  for(const g of [a,b])assert.ok(await g.page.evaluate(()=>{const a=window.galleryFixtureAnalysis.analyser,x=new Float32Array(a.fftSize);a.getFloatTimeDomainData(x);return Math.max(...x.map(Math.abs))<.012}))
  child.stdin.write('speak\n')
  await Promise.all([a,b].map(g=>g.page.waitForFunction(()=>{const a=window.galleryFixtureAnalysis.analyser,x=new Float32Array(a.fftSize);a.getFloatTimeDomainData(x);return Math.max(...x.map(Math.abs))>.025},{},{timeout:10000})))
  assert.equal((await stage('played')).result,'local-playout')
  for(const g of [a,b])assert.equal(g.count('join'),1)
  // One guest's withdrawal cannot remove the other guest's output.
  await a.page.locator('#mute').check();assert.equal(await a.page.locator('#audio audio').count(),0)
  assert.equal(await b.page.locator('#audio audio').count(),1)
  b.revoke();await b.page.locator('#activity-refresh').click();await b.page.waitForFunction(()=>!document.querySelector('#audio audio'))
  for(const g of [a,b]){await g.page.evaluate(()=>window.galleryFixtureAnalysis.ctx.close());await g.page.locator('#leave').click();await g.ctx.close()}
  child.stdin.write('close\n');child.stdin.end()
  const deadline=Date.now()+5000;while(exitCode===null&&Date.now()<deadline)await wait(50)
  assert.equal(exitCode,0);assert.deepEqual(errors,[])
  console.log('Gallery loopback RTC: real pinned browser SDK ×2 and Python shared audio track passed silent readiness, non-silent PCM, one cue, mute and withdrawn lease; synthetic auth only.')
}finally{
  if(browser)await browser.close()
  for(const socket of sockets)socket.destroy()
  await new Promise(resolve=>proxy.close(resolve))
  if(exitCode===null){child.stdin.destroy();child.kill('SIGTERM')}
  lineReader.close()
}
