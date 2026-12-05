const fs=require('fs'),ts=require('typescript'),vm=require('vm'),assert=require('node:assert/strict');
const programs={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/content/venue-programs.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,programs);
const job={id:'22222222-2222-4222-8222-222222222222',room:'gallery',title:'Gallery preview',caption:'Virtual venue preview',status:'approved'};
let rows=[],jobs=[job],valid=true,duplicateRace=false;
const db={from(table){let filters=[];const q={select(){return q},eq(k,v){filters.push(r=>r[k]===v);return q},neq(k,v){filters.push(r=>r[k]!==v);return q},in(k,values){filters.push(r=>values.includes(r[k]));return q},lte(){return q},not(){return q},order(){return q},limit(){return q},then(resolve){return Promise.resolve({data:(table==='cs_content_jobs'?jobs:rows).filter(r=>filters.every(f=>f(r))),error:null}).then(resolve)},insert(row){if(duplicateRace)return Promise.resolve({error:{code:'23505'}});rows.push(row);return Promise.resolve({error:null})}};return q}};
const c={exports:{},Date,require(n){if(n.endsWith('/venue-programs'))return programs.exports;if(n==='crypto')return {randomUUID:()=> '11111111-1111-4111-8111-111111111111'};if(n.endsWith('/admin'))return {createAdminClient:()=>db};if(n.endsWith('/site'))return {SITE_CATEGORIES:['bar','gallery','venue']};if(n.endsWith('/approved-media'))return {itemMediaUrl:id=>`/api/content/media/items/${id}`,approvedMediaJob:async()=>valid?job:null};throw Error(n)}};
vm.runInNewContext(ts.transpileModule(fs.readFileSync('lib/content/clip-features.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText,c);
(async()=>{valid=false;assert.equal(await c.exports.planApprovedClipFeatures(),0);valid=true;assert.equal(await c.exports.planApprovedClipFeatures(),1);assert.equal(rows[0].status,'pending_approval');assert.equal(rows[0].approved_at,null);assert.equal(rows[0].copy_final,null);rows[0].copy_draft='Owner edits';rows[0].scheduled_at='2099-01-01';assert.equal(await c.exports.planApprovedClipFeatures(),0);assert.equal(rows[0].copy_draft,'Owner edits');assert.equal(rows[0].scheduled_at,'2099-01-01');rows=[];duplicateRace=true;assert.equal(await c.exports.planApprovedClipFeatures(),0);duplicateRace=false;job.room='main-lounge';assert.equal(await c.exports.planApprovedClipFeatures(),1);assert.equal(rows[0].site_category,'venue');
const other={...job,id:'33333333-3333-4333-8333-333333333333'};jobs=[job,other]
rows=[{...rows[0],source_job_id:other.id,status:'published'}]
assert.equal(await c.exports.publishedClipDuplicate(job,job.title,'venue'),rows[0].id)
assert.equal(await c.exports.planApprovedClipFeatures(new Date(),job.id),0)
assert.equal(await c.exports.publishedClipDuplicate(job,'Different tour','venue'),null)
assert.equal(await c.exports.planApprovedClipFeatures(new Date(),'no-such-job'),0)
assert.equal(rows.length,1)
console.log('PASS: scoped planner, exact published duplicate, existing edits, schedules and duplicate races')})().catch(e=>{console.error(e);process.exitCode=1});
