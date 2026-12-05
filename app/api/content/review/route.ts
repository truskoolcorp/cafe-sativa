import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { isContentAdmin } from '@/lib/content/auth'
import { approvedAsset, CONTENT_POLICY, WEEKLY_SLOTS,localDate } from '@/lib/content/policy'
import { planApprovedClipFeatures } from '@/lib/content/clip-features'
import { samePublishedClip, type ReviewSource, type WebsiteItem } from '@/app/admin/content/review-queue'

export const dynamic = 'force-dynamic'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const checks = ['geometry', 'furniture', 'lighting', 'noPeople', 'noInventedText', 'captionAccuracy'] as const
const response = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(req: NextRequest) {
  if (!await isContentAdmin()) return response({ error: 'Sign in with an authorized content administrator account.' }, 401)
  try {
    const db = createAdminClient()
    const mode = req.nextUrl.searchParams.get('mode')
    const lightweight = mode === 'inbox'
    const jobId = lightweight ? req.nextUrl.searchParams.get('job') : null
    if (jobId && !uuid.test(jobId)) return response({ error: 'Invalid clip link.' }, 400)
    const websiteColumns = 'id,title,site_category,status,copy_draft,updated_at,scheduled_at,published_at,source_job_id,media_url'
    const [jobs, assets, budget, social, website, reviewJobs, pendingWebsite] = await Promise.all([
      jobId ? db.from('cs_content_jobs').select('*').eq('id', jobId) :
        db.from('cs_content_jobs').select('*').order('created_at', { ascending: false }).limit(50),
      db.from('cs_canonical_assets').select('*').order('subject').limit(100),
      db.from('cs_content_budget').select('*').order('month', { ascending: false }).limit(12),
      db.from('cs_social_connections').select('status,dispatch_enabled,capabilities_verified,last_error').eq('provider','metricool').maybeSingle(),
      jobId ? db.from('content_items').select(websiteColumns).eq('source_job_id', jobId).not('site_category', 'is', null).limit(100) :
        db.from('content_items').select(websiteColumns).not('site_category','is',null).order('created_at',{ascending:false}).limit(100),
      lightweight && !jobId ? db.from('cs_content_jobs').select('*').in('status',['pending_qa','approved','submission_unknown']).order('updated_at',{ascending:false}).limit(100) : null,
      lightweight && !jobId ? db.from('content_items').select(websiteColumns).not('site_category','is',null).eq('status','pending_approval').order('updated_at',{ascending:false}).limit(100) : null,
    ])
    if (jobs.error || assets.error || budget.error || social.error || website.error || reviewJobs?.error || pendingWebsite?.error) throw new Error('Unavailable')
    const merged = <T extends {id: string}>(priority: T[], recent: T[]) => [...new Map([...priority, ...recent].map(row => [row.id, row])).values()]
    const shownJobs = merged(reviewJobs?.data || [], jobs.data || [])
    let shownWebsite = merged(pendingWebsite?.data || [], website.data || [])
    let publishedSources: ReviewSource[] = []
    let relatedWebsiteItems: WebsiteItem[] = []
    if (lightweight && !jobId) {
      const releaseJobs = shownJobs.filter(row=>['approved','scheduled','published'].includes(row.status)).map(row=>row.id)
      if (releaseJobs.length) {
        const linked = await db.from('content_items').select(websiteColumns).not('site_category','is',null).in('source_job_id',releaseJobs)
        if (linked.error) throw linked.error
        shownWebsite = merged(shownWebsite,linked.data || [])
      }
      const loaded = new Set(shownJobs.map(row=>row.id))
      const ids = [...new Set(shownWebsite.filter(row=>row.status==='published' && row.source_job_id && !loaded.has(row.source_job_id)).map(row=>row.source_job_id))]
      if (ids.length) {
        const found = await db.from('cs_content_jobs').select('id,room,status,canonical_asset_id,output_url').in('id',ids)
        if (found.error) throw found.error
        publishedSources = found.data || []
      }
    } else if (jobId && shownJobs[0]?.output_url && shownJobs[0].canonical_asset_id) {
      const job = shownJobs[0]
      const sources = await db.from('cs_content_jobs').select('id,room,status,canonical_asset_id,output_url')
        .eq('room',job.room).eq('canonical_asset_id',job.canonical_asset_id).eq('output_url',job.output_url)
        .in('status',['approved','scheduled','published']).neq('id',job.id).limit(100)
      if (sources.error) throw sources.error
      if (sources.data?.length) {
        const published = await db.from('content_items').select(websiteColumns).eq('status','published')
          .eq('title',job.title).in('source_job_id',sources.data.map(row=>row.id)).limit(100)
        if (published.error) throw published.error
        const match = samePublishedClip(job, new Map(sources.data.map(row=>[row.id,row])), published.data || [])
        if(match)relatedWebsiteItems=[match]
      }
    }
    const previews = lightweight ? shownJobs : await Promise.all(shownJobs.map(async job => {
      let previewUrl: string | null = null
      if (/^[0-9a-f-]{36}\.mp4$/i.test(job.output_url || '')) {
        const signed = await db.storage.from('cafe-sativa-content').createSignedUrl(job.output_url, 600)
        previewUrl = signed.data?.signedUrl || null
      }
      return { ...job, previewUrl }
    }))
    const approvedRooms = (assets.data || []).filter(asset => asset.kind === 'venue' && approvedAsset(asset)).map(asset => asset.subject)
    const missingRooms = WEEKLY_SLOTS.map(slot => slot.room).filter(room => !approvedRooms.includes(room))
    const operational = {
      missingRooms,
      approvedRoomCount: approvedRooms.length,
      characterSource: 'GLYPH Master References holds the current approved portraits and voices. Character episode production remains unfinished.',
      socialDispatchConfigured: Boolean(social.data?.status==='verified' && social.data.dispatch_enabled && social.data.capabilities_verified && !social.data.last_error),
      voiceVerification: 'Owner reported all three Ask voices working on October 9, 2026. Visual identity approval is separate.',
    }
    return response({ operational, jobs: previews, websiteItems:shownWebsite, publishedSources, relatedWebsiteItems, assets: assets.data, budget: budget.data, limited: lightweight && !jobId && ((jobs.data?.length ?? 0) >= 50 || [website.data, reviewJobs?.data, pendingWebsite?.data].some(rows => (rows?.length ?? 0) >= 100)), generationEnabled: process.env.CS_CONTENT_GENERATION_ENABLED === 'true', monthlyLimitCents: CONTENT_POLICY.monthlyBudgetCents,monthlyReservedCents:budget.data?.find(row=>row.month===`${localDate(new Date()).slice(0,7)}-01`)?.reserved_cents || 0 })
  } catch { return response({ error: 'Review data unavailable.' }, 503) }
}

export async function POST(req: NextRequest) {
  if (!await isContentAdmin()) return response({ error: 'Unauthorized' }, 401)
  if (req.headers.get('origin') !== req.nextUrl.origin) return response({ error: 'Invalid origin' }, 403)
  if (Number(req.headers.get('content-length')) > 4096) return response({ error: 'Request too large' }, 413)
  try {
    const body = await req.json()
    if (!uuid.test(body.id || '') || !['approve', 'reject', 'override'].includes(body.action)) return response({ error: 'Invalid review' }, 400)
    if (body.action === 'override' && (typeof body.reason !== 'string' || body.reason.trim().length < 10 || body.reason.length > 500)) return response({ error: 'Provide an owner override reason (10–500 characters).' }, 400)
    if (body.action === 'approve' && !checks.every(key => body.checks?.[key] === true)) return response({ error: 'Complete every accuracy check before approval.' }, 400)
    const { data: { user } } = await createClient().auth.getUser()
    if (!user || user.app_metadata?.cafe_sativa_admin !== true) return response({ error: 'Unauthorized' }, 401)
    const db = createAdminClient()
    const found = await db.from('cs_content_jobs').select('*').eq('id', body.id).maybeSingle()
    if (found.error) throw found.error
    const job = found.data
    if (!job || (body.action === 'override' ? !['pending_qa','failed'].includes(job.status) : job.status !== 'pending_qa')) return response({ error: 'This job is no longer eligible for this review.' }, 409)
    if (body.action === 'override' && !job.blocker?.includes('canonical accuracy review') && job.status === 'failed') return response({ error: 'Only visual-QA rejections are eligible for owner override.' }, 409)
    if (body.action === 'approve' || body.action === 'override') {
      if (!/^[0-9a-f-]{36}\.mp4$/i.test(job.output_url || '') || (body.action === 'approve' && job.policy_version !== CONTENT_POLICY.version)) return response({ error: 'Current policy and stored video required.' }, 409)
      const asset = await db.from('cs_canonical_assets').select('*').eq('id', job.canonical_asset_id).eq('active', true).eq('kind', 'venue').eq('subject', job.room).not('approved_by', 'is', null).not('approved_at', 'is', null).maybeSingle()
      if (asset.error) throw asset.error
      if (!approvedAsset(asset.data)) return response({ error: 'The venue reference is no longer approved.' }, 409)
      const snapshot=body.canonicalSnapshot
      if (!snapshot || snapshot.id!==asset.data.id || snapshot.sha256!==asset.data.sha256 || snapshot.version!==asset.data.version) return response({error:'The room reference changed or the review is outdated. Refresh and compare the clip against the current master.'},409)
      const media = await db.storage.from('cafe-sativa-content').createSignedUrl(job.output_url, 60)
      if (media.error || !media.data) return response({ error: 'Stored video unavailable.' }, 409)
    }
    const changed = await db.from('cs_content_jobs').update({
      status: body.action !== 'reject' ? 'approved' : 'failed',
      qa_approved_by: body.action !== 'reject' ? user.id : null,
      qa_approved_at: body.action !== 'reject' ? new Date().toISOString() : null,
      blocker: body.action === 'override' ? `Owner visual override by ${user.id}: ${body.reason.trim()}` : body.action === 'approve' ? null : 'Rejected in accuracy review; no automatic paid retry',
      updated_at: new Date().toISOString(),
    }).eq('id', job.id).eq('status', job.status).select('id,status').maybeSingle()
    if (changed.error) throw changed.error
    if(!changed.data)return response({ error: 'Another review changed this job. Refresh.' }, 409)
    if(body.action==='approve' || body.action==='override') {
      try { return response({...changed.data,websiteDraftsPrepared:await planApprovedClipFeatures(new Date(), job.id)}) }
      catch { return response({...changed.data,websiteDraftWarning:'Clip approval saved. Use Prepare website draft below when the watermark check has passed.'}) }
    }
    return response(changed.data)
  } catch { return response({ error: 'Review could not be saved.' }, 503) }
}
