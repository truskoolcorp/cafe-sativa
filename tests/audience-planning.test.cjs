const {test}=require('node:test')
const assert=require('node:assert/strict')
const {audienceWindows,verifiedAudienceBrand,readAudienceWindow,chooseAudienceDraft,completeAudienceInventory}=require('../lib/content/audience-planning.ts')
const now=new Date('2026-12-19T09:00:00Z')
const {recent,previous}=audienceWindows(now)
const brand={id:7605217,userId:4174093,networksData:{webData:'https://www.cafe-sativa.com'}}
function fixture(window,paths=[['/stage',14],['/events/kitchen-and-bar',14]]) {
  const sum=paths.reduce((s,x)=>s+x[1],0)
  return {headers:[{columns:['WTEV01','WTEV02','evdate'],rowCount:7},{columns:['WTPA01','WTPA02'],rowCount:paths.length}],
    rows:[...Array.from({length:7},(_,i)=>[String(i===0?sum:0),String(i===0?1:0),new Date(Date.parse(window.from)+i*86400000).toISOString().slice(0,10).replaceAll('-','')]),...paths]}
}
test('requires exact owned canonical domain and rejects duplicate or preview brand',()=>{
  assert.equal(verifiedAudienceBrand([brand]),true)
  assert.equal(verifiedAudienceBrand([brand,brand]),false)
  assert.equal(verifiedAudienceBrand([{...brand,networksData:{webData:'https://preview.vercel.app'}}]),false)
  assert.equal(verifiedAudienceBrand([{...brand,userId:1}]),false)
})
test('uses complete non-overlapping UTC weeks, independent totals, counts series once',()=>{
  assert.equal(recent.from,'2026-12-12T00:00:00.000Z')
  assert.equal(previous.to,'2026-12-11T23:59:59.999Z')
  const data=readAudienceWindow(fixture(recent,[['/stage',14],['/events/kitchen-and-bar',10],['/admin',5],['/gallery',3]]),recent)
  assert.equal(data.pageViews,32);assert.equal(data.rooms.stage,14);assert.equal(data.rooms.gallery,3)
  assert.equal(data.rooms.kitchen,0);assert.equal(data.rooms.bar,0);assert.equal(data.kitchenBar,10)
  assert.equal(JSON.stringify(data).includes('/admin'),false)
})
test('only exact public room and series paths count; private, transactional and unknown descendants never qualify',()=>{
  const paths=[['/stage/rehearsal',80],['/gallery/thanks',40],['/kitchen/five-tables-one-kitchen/order',60],['/gallery/work',4],['/stage?test=1',30],['/events/kitchen-and-bar/checkout',10],['/admin',20],['/toString',2]]
  const result=readAudienceWindow(fixture(recent,paths),recent)
  assert.equal(result.pageViews,246)
  assert.equal(result.kitchenBar,0)
  assert.ok(Object.values(result.rooms).every(n=>n===0))
  const pathsWithPublic=[...paths,['/gallery',3],['/events/kitchen-and-bar',2]]
  const mixed=readAudienceWindow(fixture(recent,pathsWithPublic),recent)
  assert.equal(mixed.rooms.gallery,3)
  assert.equal(mixed.kitchenBar,2)
})
test('complete inventory needs an exact returned count, not a response-row limit',()=>{
  const full=Array(1000).fill({})
  assert.equal(completeAudienceInventory(full,1000),true)
  assert.equal(completeAudienceInventory(full,1001),false)
  assert.equal(completeAudienceInventory(full,null),false)
  assert.equal(completeAudienceInventory([],0),true)
  assert.equal(completeAudienceInventory([],1),false)
  assert.equal(completeAudienceInventory(null,0),false)
  assert.equal(completeAudienceInventory([{}],null),false)
  assert.equal(completeAudienceInventory(Array(1001).fill({}),1001),false)
})
test('truncation, mismatched totals, duplicate days and nonnumeric views fail closed',()=>{
  for(const mutate of [x=>x.rows.pop(),x=>x.rows[0][0]='999',x=>x.rows[1][2]=x.rows[0][2],x=>x.rows[7][1]='NaN',x=>x.headers.reverse()]){
    const data=fixture(recent);mutate(data);assert.equal(readAudienceWindow(data,recent),null)
  }
})
test('low sample selects safe gap exploration not popularity; only private review draft',()=>{
  const a=readAudienceWindow(fixture(recent),recent),b=readAudienceWindow(fixture(previous),previous)
  const draft=chooseAudienceDraft(a,b,[{site_category:'stage',title:'old',site_key:'old',status:'published',published_at:now.toISOString()}],now)
  assert.equal(draft.site_category,'kitchen');assert.equal(draft.status,'pending_approval')
  assert.match(draft.decision_notes,/insufficient room traffic/)
  assert.equal(draft.approval_notes,undefined)
  assert.equal(draft.approved_by,undefined);assert.equal(draft.copy_final,undefined)
  assert.equal(chooseAudienceDraft(a,b,[{...draft,published_at:null}],now),null)
  assert.equal(chooseAudienceDraft(a,b,[{...draft,status:'archived',published_at:null}],now),null)
})
test('never reuses a room’s previously authored title even when it was archived',()=>{
  const a=readAudienceWindow(fixture(recent),recent)
  const first=chooseAudienceDraft(a,a,[],now)
  const next=chooseAudienceDraft(a,a,[{...first,site_key:'older',status:'archived',published_at:null}],now)
  assert.notEqual(next.title,first.title)
})
