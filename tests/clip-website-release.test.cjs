const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript')
const code=ts.transpileModule(fs.readFileSync('app/api/content/site/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
const id='11111111-1111-4111-8111-111111111111',job='22222222-2222-4222-8222-222222222222'
const origin='https://www.cafe-sativa.com'

test('one clip release uses the correct draft, only releases that item, and never dispatches socials',async()=>{
 let authorized=true,duplicate=false,mediaApproved=true,receiptFails=false
 const calls=[]
 const row={id,source_job_id:job,site_category:'kitchen',media_url:'/api/content/media/items/'+id,title:'Tour',status:'pending_approval',updated_at:'v1'}
 const db={from(table){
  let write=false
  const q={select(){return q},eq(){return q},not(){return q},in(){return q},limit(){return Promise.resolve({data:[{id}]})},
   single(){return Promise.resolve({data:row})},
   maybeSingle(){return Promise.resolve({data:table==='cs_social_deliveries'?null:table==='cs_content_jobs'?{id:job}:write?{id}:null})},
   update(value){write=true;calls.push(['save',value.status,value.copy_final]);return q},
  };return q
 }}
 const scope={exports:{},console,require(name){
  if(name==='next/server')return {NextResponse:{json:(body,opts)=>({body,status:opts?.status||200})}}
  if(name.endsWith('/auth'))return {isContentAdmin:async()=>authorized}
  if(name.endsWith('/admin'))return {createAdminClient:()=>db}
  if(name.endsWith('/server'))return {createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'owner'}}})}})}
  if(name.endsWith('/site'))return {siteMediaApproved:async()=>mediaApproved,publishDueSiteContent:async(_date,target)=>{calls.push(['publish',target]);if(receiptFails)throw Error('receipt unavailable');return 1}}
  if(name.endsWith('/clip-features'))return {publishedClipDuplicate:async()=>duplicate?'other-site-id':null,planApprovedClipFeatures:async(_date,target)=>calls.push(['prepare',target])}
  if(name.endsWith('/social-delivery'))return {queueSocialFeature(){throw Error('unexpected social dispatch')},processSocialDelivery(){throw Error('unexpected social dispatch')}}
  throw Error(name)
 }}
 vm.runInNewContext(code,scope)
 const body={action:'approve',id,sourceJobId:job,copy:'Edited guest caption',expectedUpdatedAt:'v1',confirmAccuracy:true,publishSocial:false}
 const post=(body,requestOrigin=origin)=>scope.exports.POST({headers:{get:()=>requestOrigin},nextUrl:{origin},json:async()=>body})
 authorized=false; assert.equal((await post(body)).status,401); authorized=true
 assert.equal((await post(body,'https://other.example')).status,403)
 assert.equal((await post({...body,sourceJobId:id})).status,409)
 assert.equal((await post({...body,publishSocial:true})).status,409)
 assert.equal((await post({...body,confirmAccuracy:false})).status,400)
 mediaApproved=false; assert.equal((await post(body)).status,409); mediaApproved=true
 duplicate=true; assert.equal((await post(body)).status,409); duplicate=false
 assert.deepEqual(calls,[])
 assert.equal((await post({action:'prepare_clip',jobId:job})).body.prepared,true)
 const release=await post(body)
 assert.equal(release.body.published,1)
 assert.equal(release.body.socialQueued,false)
 assert.deepEqual(calls,[['prepare',job],['save','approved',body.copy],['publish',id]])
 receiptFails=true
 const warning=await post(body)
 assert.equal(warning.body.saved,true)
 assert.equal(warning.body.published,0)
 assert.match(warning.body.websiteWarning,/approval was saved/)
})
