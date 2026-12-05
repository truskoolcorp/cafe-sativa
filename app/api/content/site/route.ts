import { NextRequest, NextResponse } from 'next/server'
import { isContentAdmin } from '@/lib/content/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { planSiteContent, publishDueSiteContent, siteMediaApproved, siteCover } from '@/lib/content/site'
import { planApprovedClipFeatures, publishedClipDuplicate } from '@/lib/content/clip-features'
import { processSocialDelivery, queueSocialFeature } from '@/lib/content/social-delivery'
export const dynamic='force-dynamic'
export const maxDuration=60
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function GET(req: NextRequest) {
  if (!await isContentAdmin()) return NextResponse.json({error:'Unauthorized'},{status:401})
  const id = req.nextUrl.searchParams.get('item')
  if (id && !uuid.test(id)) return NextResponse.json({error:'Invalid website item link'},{status:400})
  const query = createAdminClient().from('content_items').select('*').not('site_category','is',null)
  const {data,error}=await (id ? query.eq('id', id) : query.order('created_at',{ascending:false}).limit(100))
  return error ? NextResponse.json({error:'Website content unavailable'},{status:503}) : NextResponse.json({items:await Promise.all((data || []).map(async item=>({...item,cover_url:await siteCover(item)})))},{headers:{'Cache-Control':'private, no-store'}})
}
export async function POST(req:NextRequest) {
  if (!await isContentAdmin()) return NextResponse.json({error:'Unauthorized'},{status:401})
  if(req.headers.get('origin')!==req.nextUrl.origin) return NextResponse.json({error:'Invalid origin'},{status:403})
  try {
    const body=await req.json()
    if(body.action==='plan') return NextResponse.json({planned:await planSiteContent()})
    if(body.action==='prepare_clips') return NextResponse.json({planned:await planApprovedClipFeatures()})
    if(body.action==='prepare_clip'){
      if(!uuid.test(body.jobId || ''))return NextResponse.json({error:'Invalid clip reference.'},{status:400})
      await planApprovedClipFeatures(new Date(),body.jobId)
      const linked=await createAdminClient().from('content_items').select('id').eq('source_job_id',body.jobId).not('site_category','is',null).limit(1)
      if(linked.error)throw linked.error
      if(!linked.data?.length)return NextResponse.json({error:'No draft was prepared. This video needs a saved watermark pass, an approved clip with a current room reference, and a title and caption.'},{status:409})
      return NextResponse.json({prepared:true})
    }
    if(body.action==='publish_due') return NextResponse.json({published:await publishDueSiteContent()})
    if(!/^[0-9a-f-]{36}$/i.test(body.id || '') || !['save','approve','return'].includes(body.action) || typeof body.copy!=='string' || !body.copy.trim() || body.copy.length>15000) return NextResponse.json({error:'Invalid content update'},{status:400})
    if(body.action==='approve' && body.confirmAccuracy!==true) return NextResponse.json({error:'Confirm accuracy before approval'},{status:400})
    const db=createAdminClient()
    const found=await db.from('content_items').select('*').eq('id',body.id).not('site_category','is',null).single()
    if(found.error) throw found.error
    if(body.sourceJobId!==undefined && (!uuid.test(body.sourceJobId) || found.data.source_job_id!==body.sourceJobId || !found.data.media_url || found.data.status!=='pending_approval' || body.action!=='approve' || body.publishSocial===true))
      return NextResponse.json({error:'This draft is no longer ready for this clip. Refresh before approving.'},{status:409})
    const delivery=await db.from('cs_social_deliveries').select('state').eq('content_item_id',body.id).in('state',['queued','submitting','scheduled','submission_unknown']).maybeSingle()
    if(delivery.error)throw delivery.error
    if(delivery.data)return NextResponse.json({error:'This item has an active social delivery. Review its Metricool receipt before changing the approved copy or schedule.'},{status:409})
    if(['published','archived','failed'].includes(found.data.status)) return NextResponse.json({error:'Already published; this draft cannot be edited here.'},{status:409})
    if(found.data.media_url && !await siteMediaApproved(found.data)) return NextResponse.json({error:'Clip QA or its canonical room approval is no longer valid. Review references before publication.'},{status:409})
    if(found.data.updated_at!==body.expectedUpdatedAt) return NextResponse.json({error:'Content changed; reopen it before saving.'},{status:409})
    if(body.action==='approve' && found.data.source_job_id && found.data.media_url) {
      const source=await db.from('cs_content_jobs').select('id,room,canonical_asset_id,output_url').eq('id',found.data.source_job_id).maybeSingle()
      if(source.error)throw source.error
      if(source.data && await publishedClipDuplicate(source.data,found.data.title,found.data.site_category))
        return NextResponse.json({error:'This room already has this walkthrough on the website. Nothing new was published.'},{status:409})
    }
    const scheduled=body.scheduledAt ? new Date(body.scheduledAt) : new Date()
    if(!Number.isFinite(scheduled.getTime())) return NextResponse.json({error:'Invalid schedule'},{status:400})
    if(body.publishSocial===true && (body.action!=='approve' || !found.data.media_url || Array.from(body.copy.trim()).length>500 || scheduled.getTime()<Date.now()+1800000))return NextResponse.json({error:'Social delivery needs an approved clip, caption of at most 500 characters, and a release time at least 30 minutes ahead.'},{status:400})
    const {data:{user}}=await createClient().auth.getUser()
    const approved=body.action==='approve'
    const result=await db.from('content_items').update({copy_draft:body.copy.trim(),copy_final:approved?body.copy.trim():null,status:approved?'approved':'pending_approval',approved_at:approved?new Date().toISOString():null,approved_by:approved?user!.id:null,scheduled_at:scheduled.toISOString(),updated_at:new Date().toISOString()}).eq('id',body.id).eq('updated_at',body.expectedUpdatedAt).select('id').maybeSingle()
    if(result.error) throw result.error
    if(!result.data) return NextResponse.json({error:'Content changed; refresh.'},{status:409})
    let socialQueued=false,socialWarning:string|undefined,socialDeliveryStatus:string|undefined
    if(approved && body.publishSocial===true) {
      try {const fresh=await db.from('content_items').select('*').eq('id',body.id).single();if(fresh.error)throw fresh.error;await queueSocialFeature(fresh.data,user!.id);socialQueued=true}
      catch {socialWarning='Website approval saved, but social delivery was not queued. Refresh status before trying again.'}
      if(socialQueued)try{socialDeliveryStatus=(await processSocialDelivery()).status}catch{socialWarning='Social approval saved. Connection check failed; inspect the delivery status before retrying.'}
    }
    let published=0, websiteWarning:string|undefined
    if(approved)try{published=await publishDueSiteContent(new Date(), body.id)}
    catch{websiteWarning='Website approval was saved, but the release could not be confirmed. Refresh this item to check its status.'}
    return NextResponse.json({saved:true,published,websiteWarning,socialQueued,socialWarning,socialDeliveryStatus})
  }catch(error){console.error('[site-approval]',error instanceof Error?error.message:'Unknown error');return NextResponse.json({error:'Website approval could not be saved. The server rejected the request; no publication was recorded. Check the server logs for [site-approval].'},{status:503})}
}
