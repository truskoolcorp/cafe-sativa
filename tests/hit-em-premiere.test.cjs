const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const ts=require('typescript')
const React=require('react')
const {renderToStaticMarkup}=require('react-dom/server')

function load(file,mocks={},globals={}) {
  const exports={}
  const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText
  vm.runInNewContext(code,{exports,URL,Date,Object,Response,...globals,require(name){if(name in mocks)return mocks[name];return require(name)}} ,{filename:file})
  return exports
}
const policy=load('lib/events/hit-em-premiere.ts')
const config=policy.HIT_EM_PREMIERE
const valid=()=>({id:config.eventId,slug:config.slug,title:config.title,description:'Approved public event description.',status:'scheduled',starts_at:config.startsAt,ticket_price_cents:0})
const policyMock={'@/lib/events/hit-em-premiere':policy}
const partyShare=load('components/events/PartyShare.tsx').default
const component=load('components/events/HitEmPremiere.tsx',{
  './PartyShare':{default:partyShare,__esModule:true},
  ...policyMock,'next/link':({children,...props})=>React.createElement('a',props,children),
}).default
const html=event=>renderToStaticMarkup(React.createElement(component,{event}))

test('approved exact free event is accepted regardless of viewer identity',()=>{
  const event=policy.publicHitEmPremiere(valid())
  assert.equal(event.state,'ready');assert.equal(event.startsAt,'2026-11-11T06:00:00.000Z')
  assert.equal(new Date('2026-11-11T00:00:00-06:00').toISOString(),event.startsAt)
})
test('draft, missing, malformed and unknown statuses fail closed',()=>{
  for(const row of [null,undefined,[],{},true,{...valid(),status:'draft'},{...valid(),status:'unrecognized'}])assert.equal(policy.publicHitEmPremiere(row),null)
})
for(const [name,patch] of Object.entries({
  'different event identity':{id:'another-event'},'different slug':{slug:'another-party'},
  'paid event':{ticket_price_cents:1},'string price':{ticket_price_cents:'0'},
  'negative price':{ticket_price_cents:-1},'missing price':{ticket_price_cents:undefined},
  'rescheduled event':{starts_at:'2026-11-11T18:00:00Z'},'invalid start':{starts_at:'not-a-date'},
  'different title':{title:'Another party'},'unexpected description':{description:{html:'x'}},
  'oversized description':{description:'x'.repeat(10001)},
}))test(`${name} cannot expose the public premiere page`,()=>assert.equal(policy.publicHitEmPremiere({...valid(),...patch}),null))

test('cancellation removes the player, chat links, and calendar',()=>{
  const event=policy.publicHitEmPremiere({...valid(),status:'canceled'})
  assert.equal(event.state,'canceled')
  const output=html(event)
  assert.match(output,/canceled/);assert.doesNotMatch(output,/<iframe|youtube|calendar|Zoom|\/ask|host-conversation/)
})
test('public page has verified player and fallback, with no account or ticket gate',()=>{
  const output=html(policy.publicHitEmPremiere(valid()))
  assert.match(output,/youtube-nocookie\.com\/embed\/ZYA0r9JM6eA/)
  assert.match(output,/youtube\.com\/watch\?v=ZYA0r9JM6eA/)
  assert.match(output,/No Café Sativa account, membership, ticket, or payment is required/)
  assert.match(output,/Posting in chat requires a YouTube sign-in/)
  assert.match(output,/YouTube controls when playback begins/)
  assert.doesNotMatch(output,/href="\/auth|create-ticket-checkout|zoom\.us|camera;|microphone|autoplay=1/)
  assert.doesNotMatch(output,/We are live|Ticket confirmed|Keith will let you in|recording will be available/)
})
test('ended gathering offers on-demand viewing without showing stale invitations or premiere instructions',()=>{
  const output=html(policy.publicHitEmPremiere({...valid(),status:'ended',description:'Join the Hit Em premiere gathering.'}))
  assert.match(output,/This gathering has ended/);assert.match(output,/Open the video on YouTube/)
  assert.match(output,/Press play to watch the music video/)
  assert.doesNotMatch(output,/join live chat|Add to my calendar|recording will|Join the Hit Em premiere gathering|Before the premiere, it shows/)
})
test('event text is escaped and cannot add script or redirect the player',()=>{
  const output=html(policy.publicHitEmPremiere({...valid(),description:'<script>bad()</script><a href="https://bad.test">x</a>'}))
  assert.doesNotMatch(output,/<script>|href="https:\/\/bad/)
  assert.match(output,/&lt;script&gt;/)
  assert.match(output,/youtube-nocookie\.com\/embed\/ZYA0r9JM6eA/)
})
test('mobile and failed-embed fallback opens the exact premiere with safe target attributes',()=>{
  const output=html(policy.publicHitEmPremiere(valid()))
  assert.match(output,/href="https:\/\/www\.youtube\.com\/watch\?v=ZYA0r9JM6eA" target="_blank" rel="noopener noreferrer"/)
  assert.match(output,/on mobile or if the embedded player does not load/)
})
test('ASK host conversation is distinct from YouTube chat and preserves the premiere tab',()=>{
  for(const status of ['scheduled','live','ended']) {
    const output=html(policy.publicHitEmPremiere({...valid(),status}))
    assert.match(output,/A separate conversation with Café hosts/)
    assert.match(output,/Laviche, Ginger, and Ahnika/)
    assert.match(output,/Talk to one of the hosts/)
    assert.match(output,/ASK is separate from the YouTube premiere chat/)
    assert.match(output,/href="\/ask\?host=laviche" target="_blank" rel="noopener noreferrer" aria-describedby="host-conversation-help"/)
    assert.match(output,/Talk with Laviche on ASK \(new tab\)/)
    assert.match(output,/id="host-conversation-help"/)
    assert.match(output,/youtube-nocookie\.com\/embed\/ZYA0r9JM6eA/)
    assert.doesNotMatch(output,/autoplay|microphone|live audio|listening to the premiere|hosts are watching/)
  }
})
test('ASK link uses mobile-safe wrapping and a touch-sized target without embedding another session',()=>{
  const output=html(policy.publicHitEmPremiere(valid()))
  const link=output.match(/<a href="\/ask\?host=laviche"[^>]*>/)?.[0]
  assert.ok(link)
  assert.match(link,/min-h-11 max-w-full/)
  assert.doesNotMatch(link,/whitespace-nowrap|w-\[|onclick=/)
  assert.equal((output.match(/<iframe/g)||[]).length,1)
})

function loaderFixture(data,error=null) {
  const calls=[]
  const query={select(fields){calls.push(['select',fields]);return query},eq(k,v){calls.push(['eq',k,v]);return query},in(k,v){calls.push(['in',k,[...v]]);return query},maybeSingle(){return Promise.resolve({data,error})}}
  const loader=load('lib/events/load-hit-em-premiere.ts',{
    ...policyMock,'server-only':{},'@/lib/supabase/server':{createClient:()=>({from(table){calls.push(['from',table]);return query}})},
  })
  return {calls,run:loader.loadHitEmPremiere}
}
test('loader only reads exact public event fields and published statuses',async()=>{
  const f=loaderFixture(valid());assert.equal((await f.run()).state,'ready')
  assert.deepEqual(f.calls,[['from','my_events_v'],['select','id,slug,title,description,status,starts_at,ticket_price_cents'],['eq','id',config.eventId],['eq','slug',config.slug],['in','status',['scheduled','live']]])
  assert.doesNotMatch(JSON.stringify(f.calls),/zoom|recording|tickets|memberships|user_id|storage|insert|update/)
})
test('loader independently rejects a draft even if an incorrect mock/query returns one',async()=>assert.equal(await loaderFixture({...valid(),status:'draft'}).run(),null))
test('public loader rejects ended/canceled rows even if the public view unexpectedly returns them',async()=>{
  for(const status of ['ended','canceled'])assert.equal(await loaderFixture({...valid(),status}).run(),null)
})
test('public loader uses the existing visitor client, not admin credentials or an auth gate',()=>{
  const source=fs.readFileSync('lib/events/load-hit-em-premiere.ts','utf8')
  assert.match(source,/from '@\/lib\/supabase\/server'/)
  assert.doesNotMatch(source,/createAdminClient|SUPABASE_SERVICE_ROLE_KEY|\.auth\.|getUser\(|getSession\(/)
})
test('database error is sanitized and is not mistaken for event publication',async()=>{
  await assert.rejects(loaderFixture(null,{message:'private-database-detail'}).run(),e=>e.message==='The event listing is temporarily unavailable.')
})

function pageFixture(event, past = false) {
  const notFound=()=>{throw Error('NOT_FOUND')}
  return load('app/events/hit-em-release-party/page.tsx',{'@/lib/events/past-stage-shows':{hitEmIsPast:()=>past},'next/navigation':{notFound},'@/components/events/HitEmPremiere':component,'@/lib/events/load-hit-em-premiere':{loadHitEmPremiere:async()=>event}})
}
test('draft/unavailable record returns not found and no announcement metadata',async()=>{
  const page=pageFixture(null)
  await assert.rejects(page.default(),/NOT_FOUND/)
  const metadata=await page.generateMetadata()
  assert.equal(metadata.robots.index,false);assert.doesNotMatch(JSON.stringify(metadata),/Hit Em|youtube|November/)
})
test('ready page renders exact event without authentication or ticket checkout',async()=>{
  const event=policy.publicHitEmPremiere(valid()),page=pageFixture(event)
  const element=await page.default();assert.equal(element.type,component);assert.equal(element.props.event,event)
  assert.equal((await page.generateMetadata()).alternates.canonical,'https://www.cafe-sativa.com/events/hit-em-release-party')
  assert.equal((await page.generateMetadata()).title,'Hit Em Release Party')
  assert.equal((await page.generateMetadata()).openGraph.url,'https://www.cafe-sativa.com/events/hit-em-release-party')
  assert.equal(page.dynamic,'force-dynamic');assert.equal(page.revalidate,0)
})
test('archived release detail keeps the public video without advertising chat or calendar',async()=>{
  const page=pageFixture(policy.publicHitEmPremiere(valid()),true)
  const element=await page.default()
  assert.equal(element.props.event.status,'ended')
  const output=html(element.props.event)
  assert.match(output,/This gathering has ended/)
  assert.match(output,/Open the video on YouTube/)
  assert.doesNotMatch(output,/Add to my calendar|Join the conversation/)
  assert.doesNotMatch((await page.generateMetadata()).description,/join its chat/)
})
test('legacy watch route redirects to the same public gathering without a session',()=>{
  const paths=[]
  const page=load('app/events/hit-em-release-party/watch/page.tsx',{...policyMock,'next/navigation':{redirect:path=>paths.push(path)}})
  page.default();assert.deepEqual(paths,['/events/hit-em-release-party'])
})

function calendarFixture(event,error=false,now='2026-11-10T06:00:00Z') {
  const archivePolicy=load('lib/events/past-stage-shows.ts',{
    './ahnika-premiere-window':{AHNIKA_QA_END:'2026-12-01T06:16:39.700Z',AHNIKA_PREMIERE_START:'2026-12-01T06:00:00.000Z'},
    './hit-em-premiere':policy,
  },{Date:class extends Date {static now(){return Date.parse(now)}}})
  return load('app/events/hit-em-release-party/calendar/route.ts',{...policyMock,'next/server':{NextResponse:Response},'@/lib/events/past-stage-shows':archivePolicy,'@/lib/events/load-hit-em-premiere':{loadHitEmPremiere:async()=>{if(error)throw Error('private-error');return event}}})
}
test('calendar is stable, correctly zoned and has no invented duration, attendee or automatic reminder',async()=>{
  const body=policy.hitEmCalendarEvent()
  assert.equal(body,policy.hitEmCalendarEvent())
  assert.match(body,/DTSTART:20261111T060000Z\r\n/)
  assert.match(body,new RegExp(`UID:${config.eventId}@cafe-sativa.com`))
  assert.doesNotMatch(body,/DTEND|DURATION|VALARM|ATTENDEE|ORGANIZER|METHOD:REQUEST/)
  assert.match(body.replace(/\r\n[ \t]/g,''),/YouTube sign-in is required to post in live chat\./)
  for(const line of body.split('\r\n'))assert.ok(Buffer.byteLength(line)<=75,`RFC5545 line too long: ${line}`)
  const response=await calendarFixture(policy.publicHitEmPremiere(valid())).GET()
  assert.equal(response.status,200);assert.equal(await response.text(),body)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.match(response.headers.get('content-disposition'),/attachment;/)
  assert.equal(response.headers.get('content-type'),'text/calendar; charset=utf-8')
})
test('private, canceled and ended events do not offer new calendar invitations',async()=>{
  for(const event of [null,{state:'canceled'},policy.publicHitEmPremiere({...valid(),status:'ended'})])assert.equal((await calendarFixture(event).GET()).status,404)
})
test('a stale scheduled row cannot issue a public calendar file after the page switches to the archive',async()=>{
  const event=policy.publicHitEmPremiere(valid())
  assert.equal((await calendarFixture(event,false,'2026-12-03T03:39:59.999Z').GET()).status,200)
  for(const loaderUnavailable of [false,true]){
    const response=await calendarFixture(event,loaderUnavailable,'2026-12-03T03:40:00.000Z').GET()
    assert.equal(response.status,404)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.equal(response.headers.get('content-disposition'),null)
    assert.doesNotMatch(await response.text(),/VCALENDAR|private-error/)
  }
})
test('calendar failure is uncached 503 without leaking diagnostics',async()=>{
  const response=await calendarFixture(null,true).GET()
  assert.equal(response.status,503);assert.equal(response.headers.get('cache-control'),'no-store');assert.doesNotMatch(await response.text(),/private-error/)
})
test('temporary page error offers retry without triggering checkout',()=>{
  const ErrorPage=load('app/events/hit-em-release-party/error.tsx').default
  let resets=0;const tree=ErrorPage({reset:()=>resets++})
  const walk=node=>{if(!node||typeof node!=='object')return; if(node.type==='button')node.props.onClick();React.Children.forEach(node.props?.children,walk)}
  walk(tree);assert.equal(resets,1)
  const output=renderToStaticMarkup(tree);assert.match(output,/Try again/);assert.doesNotMatch(output,/form|checkout|password/)
})

function listingFixture(rows,{upcomingError=false,premiereError=false,now='2026-11-11T06:01:00Z'}={}) {
  const calls=[]
  const fixedNow=new Date(now).getTime()
  class FixedDate extends Date { constructor(...args){super(...(args.length?args:[fixedNow]))} static now(){return fixedNow} }
  const source=fs.readFileSync('lib/events.ts','utf8')
  const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
  const exports={},supabase={from(table){assert.equal(table,'my_events_v');let filters=[],maximum=1000,premiere=false;const q={select(){return q},gte(k,v){filters.push(r=>r[k]>=v);return q},order(){return q},eq(k,v){if(k==='id')premiere=true;filters.push(r=>r[k]===v);return q},in(k,v){filters.push(r=>v.includes(r[k]));return q},limit(n){maximum=n;return q},then(resolve,reject){calls.push(premiere?'premiere':'upcoming');const error=premiere?premiereError:upcomingError;return Promise.resolve({data:error?null:rows.filter(r=>filters.every(f=>f(r))).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at)).slice(0,maximum),error:error?{}:null}).then(resolve,reject)}};return q}}
  vm.runInNewContext(code,{exports,Date:FixedDate,Map,console:{error(){}},require(name){if(name==='@/lib/supabase/server')return{createClient:()=>supabase};if(name==='@/lib/events/hit-em-premiere')return policy;throw Error(name)}})
  return {...exports,calls}
}
const listedPremiere=()=>({...valid(),category:'stage',is_featured:false})
const laterEvent=()=>({...valid(),id:'another-event',slug:'another-event',title:'Another confirmed event',starts_at:'2026-11-12T06:00:00Z',category:'stage',is_featured:false})
test('a started premiere is no longer an upcoming event',async()=>{
  const f=listingFixture([listedPremiere(),laterEvent()]),events=await f.getUpcomingEvents()
  assert.equal(events.length,1);assert.equal(events[0].slug,'another-event')
  assert.equal((await f.getFeaturedEvent()).slug,'another-event')
})
test('past featured Hit Em cannot displace Ahnika from Next Show',async()=>{
  const ahnika={...laterEvent(),id:'ahnika',slug:'ahnika-already-gone',starts_at:'2026-12-01T06:00:00Z'}
  const old={...listedPremiere(),is_featured:true}
  const f=listingFixture([old,ahnika],{now:'2026-11-20T12:00:00Z'})
  assert.equal((await f.getFeaturedEvent()).slug,ahnika.slug)
  assert.equal(await listingFixture([old],{now:'2026-11-20T12:00:00Z'}).getFeaturedEvent(),null)
})
test('future premiere is listed once',async()=>{
  const f=listingFixture([listedPremiere(),laterEvent()],{now:'2026-11-11T05:59:00Z'})
  assert.equal((await f.getUpcomingEvents()).filter(e=>e.slug===config.slug).length,1)
})
test('ordinary past events are not revived and explicit featured choice is preserved',async()=>{
  const f=listingFixture([listedPremiere(),{...laterEvent(),is_featured:true},{...laterEvent(),id:'old',slug:'old',starts_at:'2026-01-01T00:00:00Z'}])
  assert.equal((await f.getUpcomingEvents()).length,1);assert.equal((await f.getFeaturedEvent()).slug,'another-event')
})
test('category and result limit still apply to public premiere discovery',async()=>{
  const f=listingFixture([listedPremiere(),laterEvent(),{...laterEvent(),id:'kitchen',slug:'kitchen',category:'kitchen'}])
  assert.equal((await f.getUpcomingEvents({category:'stage',limit:1})).length,1)
  const kitchen=await f.getUpcomingEvents({category:'kitchen'});assert.equal(kitchen.length,1);assert.equal(kitchen[0].slug,'kitchen')
})
test('draft, canceled, ended, paid, or replaced premiere is not rediscovered',async()=>{
  for(const patch of [{status:'draft'},{status:'canceled'},{status:'ended'},{ticket_price_cents:1},{id:'replacement'}]) {
    const f=listingFixture([{...listedPremiere(),...patch},laterEvent()],{now:'2026-11-11T05:59:00Z'});const events=await f.getUpcomingEvents()
    assert.equal(events.length,1);assert.equal(events[0].slug,'another-event')
  }
})
test('a failed upcoming query does not fall back to a past premiere',async()=>{
  const f=listingFixture([listedPremiere(),laterEvent()],{upcomingError:true})
  assert.equal((await f.getUpcomingEvents()).length,0)
})
test('invalid future premiere does not starve a limited normal event result',async()=>{
  const f=listingFixture([{...listedPremiere(),ticket_price_cents:10},laterEvent()],{now:'2026-11-11T05:59:00Z'})
  const rows=await f.getUpcomingEvents({limit:1});assert.equal(rows.length,1);assert.equal(rows[0].slug,'another-event')
})
test('ordinary per-viewer access and price are preserved from the safe view',async()=>{
  const f=listingFixture([{...laterEvent(),access:'purchase_required',ticket_price_cents:1500}])
  const row=(await f.getUpcomingEvents())[0];assert.equal(row.access,'purchase_required');assert.equal(row.ticket_price_cents,1500)
})

// A later featured item must be found without loading unbounded inventory.
test('featured selection remains database-filtered beyond a 1000-row inventory cap',async()=>{
  const rows=Array.from({length:1001},(_,i)=>({...laterEvent(),id:`event-${i}`,slug:`event-${i}`,starts_at:new Date(Date.UTC(2026,10,12,0,i)).toISOString(),is_featured:i===1000}))
  const f=listingFixture(rows);assert.equal((await f.getFeaturedEvent()).id,'event-1000')
})
test('invalid featured premiere does not hide a later valid featured event',async()=>{
  const f=listingFixture([{...listedPremiere(),is_featured:true,ticket_price_cents:5},{...laterEvent(),is_featured:true}],{now:'2026-11-11T05:59:00Z'})
  assert.equal((await f.getFeaturedEvent()).slug,'another-event')
})

const previewPolicy=load('lib/events/hit-em-preview.ts',policyMock)
const previewEnv={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'feat/hit-em-public-premiere-20261108'}
const previewMocks={'@/lib/events/hit-em-preview':previewPolicy,'@/components/events/HitEmPremiere':component,'next/navigation':{notFound(){throw Error('NOT_FOUND')}},...policyMock}
function previewPage(env){return load('app/preview/hit-em-release-party/page.tsx',previewMocks,{process:{env}})}
function previewCalendar(env){return load('app/preview/hit-em-release-party/calendar/route.ts',previewMocks,{process:{env}})}
test('private visual fixture is restricted to exact PR preview environment',()=>{
  assert.equal(previewPolicy.canPreviewHitEm(previewEnv),true)
  for(const env of [{},{VERCEL_ENV:'preview'},{...previewEnv,VERCEL_ENV:'production'},{...previewEnv,VERCEL_ENV:'development'},{...previewEnv,VERCEL_GIT_COMMIT_REF:'main'},{...previewEnv,VERCEL_GIT_COMMIT_REF:'other-branch'}])assert.equal(previewPolicy.canPreviewHitEm(env),false)
})
test('production and unrelated previews cannot render fixture or download its calendar',async()=>{
  for(const env of [{},{...previewEnv,VERCEL_ENV:'production'},{...previewEnv,VERCEL_GIT_COMMIT_REF:'other-branch'}]){
    assert.throws(()=>previewPage(env).default(),/NOT_FOUND/)
    assert.doesNotMatch(JSON.stringify(previewPage(env).generateMetadata()),/Hit Em|youtube|November/)
    const response=previewCalendar(env).GET();assert.equal(response.status,404);assert.doesNotMatch(await response.text(),/Hit Em|VCALENDAR|ZYA0r9JM6eA/)
  }
})
test('authorized private fixture renders same component with explicit nonpublication notice',()=>{
  const page=previewPage(previewEnv),output=renderToStaticMarkup(page.default())
  assert.match(output,/Private preview. This page does not publish the event/)
  assert.match(output,/not the live listing/)
  assert.match(output,/youtube-nocookie\.com\/embed\/ZYA0r9JM6eA/)
  assert.match(output,/href="\/preview\/hit-em-release-party\/calendar"/)
  assert.equal(page.generateMetadata().robots.index,false);assert.equal(page.generateMetadata().robots.follow,false)
  assert.equal(page.dynamic,'force-dynamic');assert.equal(page.revalidate,0)
})
test('preview calendar matches real calendar exactly and is private and uncached',async()=>{
  const response=previewCalendar(previewEnv).GET()
  assert.equal(response.status,200);assert.equal(await response.text(),policy.hitEmCalendarEvent())
  assert.equal(response.headers.get('cache-control'),'private, no-store')
  assert.equal(response.headers.get('x-robots-tag'),'noindex, nofollow')
  assert.equal(response.headers.get('x-content-type-options'),'nosniff')
})
test('private fixture reads no database or identity and does not weaken public loader',async()=>{
  for(const file of ['lib/events/hit-em-preview.ts','app/preview/hit-em-release-party/page.tsx','app/preview/hit-em-release-party/calendar/route.ts'])assert.doesNotMatch(fs.readFileSync(file,'utf8'),/createAdminClient|supabase|\.from\(|\.update\(|\.insert\(|cookies\(|headers\(/)
  assert.equal(await loaderFixture({...valid(),status:'draft'}).run(),null)
  assert.equal(previewPolicy.hitEmPreviewFixture().startsAt,config.startsAt)
})

function eventIndexFixture(events){
  const calls=[]
  const page=load('app/events/page.tsx',{
    '@/components/events/PastStageShows':{PastStageShows:()=>React.createElement('section',{id:'past-shows'},'PAST_SHOWS')},
    '@/lib/content/public-rooms':load('lib/content/public-rooms.ts'),
    '@/components/events/KitchenBarSeries':{KitchenBarSeries:()=>React.createElement('span',null,'KITCHEN_BAR_SERIES')},
    'next/link':({children,...props})=>React.createElement('a',props,children),
    'lucide-react':{Calendar:()=>React.createElement('span',null,'Calendar')},
    '@/components/events/EventCard':{EventCard:({event})=>React.createElement('a',{href:'/events/'+event.slug},event.title)},
    '@/components/events/SiteFeatures':{SiteFeatures:({category})=>React.createElement('div',{'data-category':category},'CONCEPT_PREVIEWS')},
    '@/components/ui/button':{Button:({children})=>React.createElement('span',null,children)},
    '@/lib/events':{getUpcomingEvents:async options=>{calls.push(options);return events}},
    '@/lib/utils':{cn:(...classes)=>classes.filter(Boolean).join(' ')},
  })
  return {calls,render:async category=>renderToStaticMarkup(await page.default({searchParams:{category}}))}
}
test('confirmed event results are discoverable before concept previews',async()=>{
  const f=eventIndexFixture([{id:config.eventId,slug:config.slug,title:config.title}]),output=await f.render()
  assert.ok(output.indexOf('href="/events/hit-em-release-party"')<output.indexOf('CONCEPT_PREVIEWS'))
  assert.match(output,/Showing 1 event/);assert.match(output,/Upcoming Events/)
})
test('event index keeps category filtering and empty-state privacy',async()=>{
  const f=eventIndexFixture([]),output=await f.render('stage')
  assert.equal(f.calls[0].category,'stage');assert.match(output,/data-category="stage"/)
  assert.match(output,/No other dates on the calendar yet/)
  assert.doesNotMatch(output,/Hit Em|hit-em-release-party/);assert.match(output,/PAST_SHOWS/)
  assert.doesNotMatch(await f.render('bar'),/PAST_SHOWS/)
  await f.render('unknown');assert.equal(f.calls[2].category,undefined)
})

function shareHarness(clipboard) {
  const state=[], refs=[]
  let si=0,ri=0
  const calls=[]
  const input={focus(){calls.push('focus')},select(){calls.push('select')}}
  const Share=load('components/events/PartyShare.tsx',{
    react:{useState(initial){const i=si++;if(!(i in state))state[i]=initial;return [state[i],value=>{state[i]=value}]},useRef(initial){const i=ri++;return refs[i]??(refs[i]={current:initial})}},
  },{navigator:{clipboard},location:{href:'https://private-preview.test/preview?token=do-not-share#secret'}}).default
  function render(){si=ri=0;const tree=Share();refs[0].current=input;return tree}
  function children(){return render().props.children}
  return {copy(){return children().find(x=>x.type==='button').props.onClick()},status(){return children().find(x=>x.props.role==='status').props.children},button(){return children().find(x=>x.type==='button')},calls}
}
test('party share exposes an accessible selectable canonical link with no JavaScript required',()=>{
  const output=renderToStaticMarkup(React.createElement(partyShare))
  assert.match(output,/<button type="button"[^>]*>Copy party link<\/button>/)
  assert.match(output,/<label for="party-share-link"/)
  assert.match(output,/<input[^>]*id="party-share-link"[^>]*readonly=""[^>]*aria-describedby="party-share-help"/)
  assert.match(output,/value="https:\/\/www.cafe-sativa.com\/events\/hit-em-release-party"/)
  assert.match(output,/role="status" aria-live="polite" aria-atomic="true"/)
  assert.doesNotMatch(output,/Party link copied/)
})
test('clipboard unavailable and rejection show manual fallback without false success',async()=>{
  for(const clipboard of [undefined,{}, {writeText(){return Promise.reject(new Error('permission denied'))}}]) {
    const h=shareHarness(clipboard)
    await h.copy()
    assert.match(h.status(),/Could not copy automatically/)
    assert.doesNotMatch(h.status(),/Party link copied/)
    assert.deepEqual(h.calls,['focus','select'])
    assert.equal(h.button().props['aria-disabled'],false)
  }
})
test('copy uses only canonical URL and waits for success; overlapping clicks are ignored and retry works',async()=>{
  const urls=[];let resolve,reject
  const h=shareHarness({writeText(url){urls.push(url);return new Promise((ok,no)=>{resolve=ok;reject=no})}})
  const first=h.copy()
  assert.equal(h.status(),'Copying party link…')
  assert.equal(h.button().props['aria-disabled'],true)
  await h.copy();assert.equal(urls.length,1)
  resolve();await first
  assert.equal(h.status(),'Party link copied.')
  const second=h.copy()
  assert.equal(h.status(),'Copying party link…')
  reject(new Error('denied'));await second
  assert.match(h.status(),/Could not copy automatically/)
  const third=h.copy();resolve();await third
  assert.equal(h.status(),'Party link copied.')
  assert.deepEqual(urls,Array(3).fill('https://www.cafe-sativa.com/events/hit-em-release-party'))
})
test('canceled event has no party sharing; scheduled and ended render the same public sharing control',()=>{
  assert.doesNotMatch(html({state:'canceled'}),/Copy party link|party-share-link/)
  for(const status of ['scheduled','ended'])assert.match(html(policy.publicHitEmPremiere({...valid(),status})),/Copy party link/)
})

test('Past Shows holds the two exact editions after their publication cutoffs',()=>{
  const policyFile=load('lib/events/past-stage-shows.ts',{
    './ahnika-premiere-window':{
      AHNIKA_QA_END:'2026-12-01T06:21:40.000Z',
      AHNIKA_PREMIERE_START:'2026-12-01T06:00:00.000Z',
    },
    './hit-em-premiere':policy,
  })
  assert.equal(policyFile.pastStageShows(Date.parse('2026-11-10T00:00:00Z')).length,0)
  assert.equal(policyFile.pastStageShows(Date.parse('2026-12-03T03:39:59Z')).length,1)
  const now=Date.parse('2026-12-03T03:40:00Z')
  const rows=policyFile.pastStageShows(now)
  assert.equal(rows[0].href,'/events/ahnika-already-gone')
  assert.equal(rows[1].href,config.path)
  assert.equal(rows[0].vip,true)
  const {PastStageShows}=load('components/events/PastStageShows.tsx',{
    'next/link':({children,...props})=>React.createElement('a',props,children),
    'next/image':()=>null,
    '@/lib/events':{formatEventDate:()=>({date:'2026 premiere'})},
    '@/lib/events/past-stage-shows':{pastStageShows:()=>rows},
  })
  const output=renderToStaticMarkup(React.createElement(PastStageShows))
  assert.match(output,/id="past-shows"/)
  assert.match(output,/Ahnika Merlot/)
  assert.match(output,/Hit Em Release Party/)
  assert.equal((output.match(/href="\/vip\/recordings"/g)||[]).length,1)
  assert.doesNotMatch(output,/youtube|embed|\.mp4|recording_url|<video|<iframe/)
})
