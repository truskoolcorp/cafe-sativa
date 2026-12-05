const fs=require('fs'),vm=require('vm'),ts=require('typescript'),assert=require('node:assert/strict');
const id='00000000-0000-0000-0000-000000000001',hash='a'.repeat(64);let admin=true,actual=hash,saved=0,last;
const db={from(){const q={select:()=>q,eq:()=>q,maybeSingle:async()=>({data:{id,output_url:id+'.mp4',updated_at:'2026-01-01'}})};return q},rpc:async(_n,args)=>{saved++;last=args;return {data:{saved:true}}}};
const ctx={exports:{},Buffer,require(n){if(n==='next/server')return {NextResponse:Response};if(n.endsWith('/server'))return {createClient:()=>({auth:{getUser:async()=>({data:{user:admin?{id,app_metadata:{cafe_sativa_admin:true}}:null}})}})};if(n.endsWith('/admin'))return {createAdminClient:()=>db};if(n.endsWith('/venue-watermark'))return {inspectVenueBytes:async()=>({sha256:actual,bytes:Buffer.from('video')}),acquireVenueResponse:()=>()=>{},venueByteStream:bytes=>bytes};throw Error(n)}};
let sourceApproved=true;
const originalRequire=ctx.require;
ctx.require=n=>n.endsWith('/venue-watermark')?{...originalRequire(n),reviewedVenueBytes:async()=>{if(!sourceApproved)throw Error('not approved');return {sha256:hash}}}:originalRequire(n);
vm.runInNewContext(ts.transpileModule(fs.readFileSync('app/api/content/watermark-review/route.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,ctx);
const valid={jobId:id,sha256:hash,result:'pass',evidence:'Full clip reviewed, authorized ecosystem marks only',fullClipReviewed:true};
async function call(body=valid,origin='https://site.test'){const r=new Request('https://site.test/api/content/watermark-review',{method:'POST',headers:{origin},body:JSON.stringify(body)});r.nextUrl=new URL(r.url);return ctx.exports.POST(r)}
async function getVariant(path){const r=new Request('https://site.test/api/content/watermark-review?jobId='+id+'&objectPath='+encodeURIComponent(path));r.nextUrl=new URL(r.url);return ctx.exports.GET(r)}
(async()=>{assert.equal((await call(valid,'https://evil.test')).status,403);admin=false;assert.equal((await call()).status,401);admin=true;assert.equal((await call({...valid,fullClipReviewed:false})).status,400);assert.equal((await call({...valid,evidence:'x'.repeat(5000)})).status,413);actual='b'.repeat(64);assert.equal((await call()).status,409);assert.equal(saved,0);actual=hash;assert.equal((await call({...valid,reviewer_id:'forged'})).status,200);assert.equal(last.p_actor,id);assert.equal(saved,1);const get=new Request('https://site.test/api/content/watermark-review?jobId='+id);get.nextUrl=new URL(get.url);admin=false;assert.equal((await ctx.exports.GET(get)).status,401);admin=true;const preview=await ctx.exports.GET(get);assert.equal(preview.status,200);assert.equal(preview.headers.get('X-Media-Sha256'),hash);assert.equal(await preview.text(),'video');assert.equal(saved,1);
 const encoded='d'.repeat(64),path=`variants/${id}/${hash}-landscape-preserve-frame-v1/${encoded}.mp4`;
 actual=encoded;
 assert.equal((await getVariant(path.replace(hash,'c'.repeat(64)))).status,503);
 assert.equal((await getVariant(path.replace(encoded,'c'.repeat(64)))).status,503);
 assert.equal((await getVariant(path.replace(id,'00000000-0000-0000-0000-000000000002'))).status,503);
 sourceApproved=false;assert.equal((await getVariant(path)).status,503);sourceApproved=true;
 assert.equal((await getVariant(path)).headers.get('X-Media-Path'),path);
 assert.equal((await call({...valid,objectPath:path,sha256:encoded})).status,200);assert.equal(last.p_object_path,path);
 assert.equal(saved,2);
 console.log('PASS master and derivative review gates: admin, origin, actor, exact source and exact derived bytes')
})().catch(e=>{console.error(e);process.exitCode=1});
