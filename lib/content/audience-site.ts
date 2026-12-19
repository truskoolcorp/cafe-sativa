import { createAdminClient } from '@/lib/supabase/admin'
import { metricoolSession } from '@/lib/content/metricool-mcp'
import { CAFÉ_BRAND, audienceWindows, verifiedAudienceBrand, readAudienceWindow, chooseAudienceDraft, completeAudienceInventory } from '@/lib/content/audience-planning'

// Separate, explicitly provisioned read-only analytics lane. Never read or
// refresh the unrelated publishing worker's credential. Default disabled.
export async function planAudienceSiteContent(now = new Date()) {
  if(process.env.CS_AUDIENCE_PLANNER_ENABLED!=='true')return {state:'disabled'}
  const token=process.env.CS_AUDIENCE_METRICOOL_ACCESS_TOKEN
  if(!token)return {state:'held',reason:'separate_analytics_credential_required'}
  try {
    const session=await metricoolSession(token)
    if(!verifiedAudienceBrand(await session.call('getBrandSettings',{})))return {state:'held',reason:'canonical_website_scope_unverified'}
    const windows=audienceWindows(now)
    const metrics=['WTEV01','WTEV02','WTPA01','WTPA02']
    const recent=readAudienceWindow(await session.call('getAnalyticsDataByMetrics',{brandId:CAFÉ_BRAND,...windows.recent,metrics}),windows.recent)
    const previous=readAudienceWindow(await session.call('getAnalyticsDataByMetrics',{brandId:CAFÉ_BRAND,...windows.previous,metrics}),windows.previous)
    if(!recent||!previous)return {state:'held',reason:'incomplete_comparable_analytics'}
    const db=createAdminClient()
    // Include all existing editorial states (even rejected/archived titles).
    // A clipped inventory is not evidence that a room needs more content.
    const records=await db.from('content_items').select('site_category,site_key,status,published_at,title',{count:'exact'}).not('site_category','is',null).limit(1000)
    if(records.error||!completeAudienceInventory(records.data,records.count))return {state:'held',reason:'editorial_inventory_unavailable'}
    const draft=chooseAudienceDraft(recent,previous,records.data,now)
    if(!draft)return {state:'idle',reason:'review_queue_or_novelty_gate'}
    const result=await db.from('content_items').insert({...draft,approval_notes:draft.approval_notes+` Source: Metricool brand ${CAFÉ_BRAND}; UTC windows ${windows.previous.from.slice(0,10)}–${windows.previous.to.slice(0,10)} and ${windows.recent.from.slice(0,10)}–${windows.recent.to.slice(0,10)}.`})
    if(result.error?.code==='23505')return {state:'idle',reason:'already_planned'}
    if(result.error)return {state:'held',reason:'private_draft_write_failed'}
    return {state:'planned',room:draft.site_category}
  }catch{return {state:'held',reason:'analytics_read_unavailable'}}
}
