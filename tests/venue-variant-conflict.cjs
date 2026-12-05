const fs=require('fs'),vm=require('vm'),ts=require('typescript'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const id='00000000-0000-0000-0000-000000000001',encoded=Buffer.from('0000ftypisomDERIVATIVE000000'),hash=crypto.createHash('sha256').update(encoded).digest('hex');let conflict=null,review=false,matching=true,signs=0,reads=0,uploads=0;
const db={storage:{from:()=>({upload:async(path,bytes,opts)=>{uploads++;assert.equal(opts.upsert,false);assert(path.endsWith('/'+hash+'.mp4'));return {error:conflict}},createSignedUrl:async()=>{signs++;return {data:{signedUrl:'private'}}}})}};
const ctx={exports:{},Buffer,process,require(n){if(n==='node:crypto')return crypto;if(n==='node:child_process')return {execFile(){}};if(n==='node:util')return {promisify:()=>async()=>{}};if(n==='node:fs/promises')return {mkdtemp:async()=>'/tmp/mock',writeFile:async()=>{},readFile:async()=>encoded,rm:async()=>{}};if(n==='node:os')return {tmpdir:()=>'/tmp'};if(n==='node:path')return require(n);if(n.endsWith('/venue-watermark'))return {reviewedVenueBytes:async(_db,job)=>{if(job.output_url.startsWith('variants/')&&!review)throw Error('Review required');return {bytes:encoded,sha256:hash}},inspectVenueBytes:async()=>{reads++;return {bytes:encoded,sha256:matching?hash:'b'.repeat(64)}}};if(n.endsWith('/approved-media'))return {MEDIA_UUID:/^[a-f0-9-]{36}$/};if(n.endsWith('/video-formats'))return {preserveFrameFilter:()=>''};if(n.endsWith('/admin'))return {};throw Error(n)}};
class VenueWatermarkReviewRequired extends Error {}
const originalRequire=ctx.require;
ctx.require=n=>{
 const provided=originalRequire(n);
 if(!n.endsWith('/venue-watermark'))return provided;
 return {...provided,VenueWatermarkReviewRequired,reviewedVenueBytes:async(database,job)=>{
   if(job.output_url.startsWith('variants/')&&!review)throw new VenueWatermarkReviewRequired();
   return provided.reviewedVenueBytes(database,job);
 }};
};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/content/video-variants.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,ctx);
(async()=>{const f=()=>ctx.exports.prepareVideoVariant(db,{id,output_url:id+'.mp4'},'feed');await assert.rejects(f(),error=>error instanceof ctx.exports.VariantReviewRequired&&error.objectPath===`variants/${id}/${hash}-feed-preserve-frame-v1/${hash}.mp4`);assert.equal(signs,0);review=true;conflict={statusCode:'409',message:'The resource already exists'};assert.equal((await f()).url,'private');assert.equal(reads,1);matching=false;await assert.rejects(f(),/mismatch/);assert.equal(signs,1);conflict={statusCode:'503',message:'Unknown'};await assert.rejects(f(),/stored/);assert.equal(reads,2);assert.equal(uploads,4);console.log('PASS initial unreviewed hold, exact conflict reuse, mismatched bytes and unknown-write no retry')})().catch(e=>{console.error(e);process.exitCode=1});
