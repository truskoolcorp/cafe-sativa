import { ROOM_SITE_CATEGORY } from '@/lib/content/venue-programs'
import { randomUUID } from 'crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { approvedMediaJob, itemMediaUrl } from '@/lib/content/approved-media'
import { SITE_CATEGORIES } from '@/lib/content/site'

// A repeat job is not a new website tour when the actual room, current reference,
// title, and stored video are unchanged. Don't hide unrelated copy or a new take.
export async function publishedClipDuplicate(job: {id:string;room:string;canonical_asset_id:string;output_url:string}, title:string, category:string) {
  const db=createAdminClient()
  const jobs=await db.from('cs_content_jobs').select('id').eq('room',job.room)
    .eq('canonical_asset_id',job.canonical_asset_id).eq('output_url',job.output_url).neq('id',job.id)
    .in('status',['approved','scheduled','published']).limit(100)
  if(jobs.error)throw jobs.error
  if(!jobs.data?.length)return null
  const now=new Date().toISOString()
  const found=await db.from('content_items').select('id,site_category,media_url,source_job_id').eq('site_category',category)
    .eq('title',title).eq('status','published').lte('published_at',now).lte('scheduled_at',now)
    .not('approved_at','is',null).not('approved_by','is',null).in('source_job_id',jobs.data.map(row=>row.id)).limit(10)
  if(found.error)throw found.error
  for(const candidate of found.data || []) if(await approvedMediaJob(candidate))return candidate.id
  return null
}

export async function planApprovedClipFeatures(now=new Date(), onlyJobId?:string) {
  const db=createAdminClient()
  let query=db.from('cs_content_jobs').select('*').in('status',['approved','scheduled','published'])
  if(onlyJobId)query=query.eq('id',onlyJobId)
  const jobs=await query.order('created_at',{ascending:false}).limit(onlyJobId?1:100)
  if(jobs.error)throw jobs.error
  let planned=0
  for(const job of jobs.data || []) {
    if(!SITE_CATEGORIES.some(category=>category===ROOM_SITE_CATEGORY[job.room]) || !job.title?.trim() || !job.caption?.trim())continue
    // The original pilot already has a feature. Never duplicate it or replace owner edits.
    const existing=await db.from('content_items').select('id').eq('source_job_id',job.id).limit(1)
    if(existing.error)throw existing.error
    if(existing.data?.length)continue
    const id=randomUUID()
    const draft={id,site_category:ROOM_SITE_CATEGORY[job.room],source_job_id:job.id,media_url:itemMediaUrl(id)}
    const approved=await approvedMediaJob(draft)
    if(!approved || await publishedClipDuplicate(approved,job.title, draft.site_category))continue
    const result=await db.from('content_items').insert({...draft,site_key:`approved-clip:${job.id}`,title:job.title,copy_draft:job.caption,copy_final:null,channel:'lounge_announcement',agent:'commander',status:'pending_approval',scheduled_at:now.toISOString(),approved_by:null,approved_at:null,approval_notes:'Clip accuracy review passed. Review this website caption and choose its release time; website approval is required before the overview or video becomes public.'})
    if(result.error && result.error.code!=='23505')throw result.error
    if(!result.error)planned++
  }
  return planned
}
