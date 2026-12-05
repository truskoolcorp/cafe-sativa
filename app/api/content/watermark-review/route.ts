import { NextRequest,NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { inspectVenueBytes, reviewedVenueBytes, acquireVenueResponse, venueByteStream } from '@/lib/content/venue-watermark'
export const dynamic='force-dynamic'
export const maxDuration=30
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})

async function reviewBytes(db:ReturnType<typeof createAdminClient>, job:{id:string;output_url:string}, path:string) {
 if(path===job.output_url)return inspectVenueBytes(db,job)
 // An export is reviewable only for this job's exact, still-reviewed master.
 const prefix=`variants/${job.id}/`
 const parts=path.startsWith(prefix) ? /^([a-f0-9]{64})-(?:feed|landscape)-preserve-frame-v1\/([a-f0-9]{64})\.mp4$/.exec(path.slice(prefix.length)) : null
 if(!parts)throw Error('Invalid export reference')
 const source=await reviewedVenueBytes(db,job)
 if(source.sha256!==parts[1])throw Error('Export source changed')
 const derived=await inspectVenueBytes(db,{id:job.id,output_url:path})
 if(derived.sha256!==parts[2])throw Error('Export changed')
 return derived
}
export async function POST(req:NextRequest){
 if(req.headers.get('origin')!==req.nextUrl.origin)return reply({error:'Invalid origin'},403)
 try{
  const {data:{user},error}=await createClient().auth.getUser()
  if(error||!user||user.app_metadata?.cafe_sativa_admin!==true)return reply({error:'Unauthorized'},401)
  const reader=req.body?.getReader();if(!reader)return reply({error:'Review required'},400)
  const chunks:Uint8Array[]=[];let count=0
  try{while(true){const chunk=await reader.read();if(chunk.done)break;count+=chunk.value.length;if(count>4096){await reader.cancel();return reply({error:'Too large'},413)}chunks.push(chunk.value)}}finally{reader.releaseLock()}
  const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(!/^[0-9a-f-]{36}$/i.test(body.jobId||'')||!['pass','fail','needs_review'].includes(body.result)||typeof body.evidence!=='string'||!body.evidence.trim()||body.evidence.length>1000||!/^[a-f0-9]{64}$/.test(body.sha256||'')||body.fullClipReviewed!==true)return reply({error:'Exact hash, full-clip review and evidence required'},400)
  const db=createAdminClient(),found=await db.from('cs_content_jobs').select('id,output_url,updated_at').eq('id',body.jobId).maybeSingle()
  if(found.error||!found.data)return reply({error:'Job unavailable'},409)
  const path=body.objectPath||found.data.output_url
  if(typeof path!=='string')return reply({error:'Invalid export reference'},400)
  const actual=await reviewBytes(db,found.data,path)
  if(actual.sha256!==body.sha256)return reply({error:'Media changed; review exact current bytes'},409)
  const saved=await db.rpc('cs_record_venue_watermark_review',{p_job_id:found.data.id,p_job_revision:found.data.updated_at,p_object_path:path,p_sha256:actual.sha256,p_result:body.result,p_evidence:body.evidence.trim(),p_actor:user.id,p_expected_review_at:body.expectedReviewAt||null})
  if(saved.error||!saved.data)return reply({error:'Review not saved; refresh before retry'},409)
  return reply({saved:true,sha256:actual.sha256,publicationApproved:false})
 }catch{return reply({error:'Review unavailable; no publication authorized'},503)}
}

// Authenticated exact-byte preview. Does not record a review or sign a mutable URL.
export async function GET(req:NextRequest){
 let release:(()=>void)|null=null, handed=false
 try{
  const {data:{user},error}=await createClient().auth.getUser()
  if(error||!user||user.app_metadata?.cafe_sativa_admin!==true)return reply({error:'Unauthorized'},401)
  const id=req.nextUrl.searchParams.get('jobId')||''
  if(!/^[0-9a-f-]{36}$/i.test(id))return reply({error:'Invalid job'},400)
  release=acquireVenueResponse();if(!release)return reply({error:'Busy'},503)
  const db=createAdminClient(),found=await db.from('cs_content_jobs').select('id,output_url,updated_at').eq('id',id).maybeSingle()
  if(found.error||!found.data)return reply({error:'Job unavailable'},409)
  const path=req.nextUrl.searchParams.get('objectPath')||found.data.output_url
  const actual=await reviewBytes(db,found.data,path)
  const prior=await db.from('cs_venue_media_watermark_reviews').select('reviewed_at,result').eq('job_id',id).eq('object_path',path).eq('sha256',actual.sha256).maybeSingle()
  if(prior.error)return reply({error:'Evidence unavailable'},503)
  handed=true
  return new NextResponse(venueByteStream(actual.bytes,release),{headers:{'Content-Type':'video/mp4','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','X-Media-Sha256':actual.sha256,'X-Media-Path':path,'X-Review-At':prior.data?.reviewed_at||'','X-Review-Result':prior.data?.result||''}})
 }catch{return reply({error:'Preview unavailable'},503)}finally{if(!handed)release?.()}
}
