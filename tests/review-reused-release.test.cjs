const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript')
const load=(file,modules={})=>{
 const ctx={exports:{},require(name){if(Object.hasOwn(modules,name))return modules[name];throw Error(name)}}
 vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,ctx)
 return ctx.exports
}
const queueModule=load('app/admin/content/review-queue.ts',{'@/lib/content/venue-programs':load('lib/content/venue-programs.ts')})
const {samePublishedClip,groupReviewQueue}=queueModule
const old={id:'original',status:'approved',title:'Kitchen tour',room:'kitchen',canonical_asset_id:'master',output_url:'original.mp4'}
const reused={...old,id:'reused'}
const live={id:'page',status:'published',title:old.title,site_category:old.room,source_job_id:old.id,media_url:'/api/content/media/items/page',published_at:'2026-10-20T01:00:00Z'}
const draft={...live,id:'draft',status:'pending_approval',source_job_id:reused.id,media_url:'/api/content/media/items/draft'}
const asset={id:'master',active:true,kind:'venue',subject:'kitchen',approved_at:'2026-10-20',approved_by:'owner',version:'1',sha256:'a'.repeat(64)}
const now=Date.parse('2026-12-05T04:05:00Z')
test('only an exact published same-room, same-master, same-purpose replay clears the duplicate handoff',()=>{
 const map=new Map([[old.id,old]])
 assert.equal(samePublishedClip(reused,map,[live],now),live)
 for (const mismatch of [{...live,title:'Different feature'},{...live,status:'scheduled'},{...live,site_category:'stage'},{...live,scheduled_at:'2099-01-01'},{...live,media_url:null}])assert.equal(samePublishedClip(reused,map,[mismatch],now),undefined)
 assert.equal(samePublishedClip({...reused,output_url:'new.mp4'},map,[live],now),undefined)
 assert.equal(samePublishedClip({...reused,canonical_asset_id:'new'},map,[live],now),undefined)
 const queue=groupReviewQueue({jobs:[reused],publishedSources:[old],assets:[asset],websiteItems:[live,draft]},now)
 assert.equal(queue.action.length,0)
 assert.equal(queue.history.length,1)
 const updated=groupReviewQueue({jobs:[reused],publishedSources:[old],assets:[asset],websiteItems:[live,{...draft,title:'Different feature'}]},now)
 assert.equal(updated.action.length,1)
 const venueSource={...old,room:'courtyard'},venueReuse={...reused,room:'courtyard'}
 assert.equal(samePublishedClip(venueReuse,new Map([[old.id,venueSource]]),[{...live,site_category:'venue'}],now)?.id,live.id)
 assert.equal(samePublishedClip(venueReuse,new Map([[old.id,{...venueSource,room:'main-lounge'}]]),[{...live,site_category:'venue'}],now),undefined)
})

test('a superseded clip remains findable in history without a second approval or website row',()=>{
 const obsolete={...reused,status:'failed',blocker:'Superseded duplicate: reused walkthrough'}
 const result=groupReviewQueue({jobs:[obsolete],publishedSources:[old],assets:[asset],websiteItems:[live,{...draft,status:'archived'}]},now)
 assert.equal(result.action.length,0)
 assert.equal(result.history.length,2)
 assert.equal(result.history.find(row=>row.key==='reused')?.href,'/admin/content?job=reused')
 assert.equal(result.history.find(row=>row.key==='reused')?.status,'Superseded by another release')
})
