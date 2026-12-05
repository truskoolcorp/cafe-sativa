import { ROOM_SITE_CATEGORY } from '@/lib/content/venue-programs'

export type ReviewJob = {
  id: string; title: string; room: string; slot_key: string; status: string
  caption: string; updated_at: string; canonical_asset_id: string | null
  output_url: string | null; blocker: string | null
}
export type ReviewAsset = {
  id: string; kind: string; subject: string; url: string; version: string
  sha256: string; approved_at: string | null; approved_by: string | null; active: boolean
}
export type ReviewSource = Pick<ReviewJob, 'id' | 'room' | 'status' | 'canonical_asset_id' | 'output_url'>
export type WebsiteItem = {
  id: string; source_job_id: string | null; title: string; site_category: string
  status: string; scheduled_at: string | null; published_at: string | null
  copy_draft?: string | null; updated_at?: string
  media_url?: string | null
}
export type ReviewData = {
  jobs: ReviewJob[]; assets: ReviewAsset[]; websiteItems: WebsiteItem[]
  generationEnabled: boolean; monthlyLimitCents: number; monthlyReservedCents: number
  limited?: boolean
  publishedSources?: ReviewSource[]
  relatedWebsiteItems?: WebsiteItem[]
}
export type ReviewGroup = 'action' | 'waiting' | 'history'
export type QueueRow = {
  key: string; title: string; room: string; kind: 'Video' | 'Website'
  group: ReviewGroup; status: string; next: string; href: string; link: string
}

export const clipHref = (id: string) => `/admin/content?job=${encodeURIComponent(id)}`
export const websiteHref = (id?: string) => `/admin/website${id ? '?item=' + encodeURIComponent(id) : ''}`
export const guestWebsiteHref = (item: WebsiteItem) => `${item.site_category === 'venue' ? '/venue' : '/events?category=' + encodeURIComponent(item.site_category)}#feature-${encodeURIComponent(item.id)}`
const releaseClip = (job: ReviewSource) => ['approved','scheduled','published'].includes(job.status)
export const isSupersededClip = (job: ReviewJob) => job.status === 'failed' && Boolean(job.blocker?.startsWith('Superseded duplicate:'))

export function samePublishedClip(job: ReviewJob, jobs: ReadonlyMap<string, ReviewSource>, items: WebsiteItem[], now = Date.now()) {
  if (!job.output_url || !job.canonical_asset_id || !(job.status === 'approved' || isSupersededClip(job))) return undefined
  const matches = items.filter(item => {
    if (!item.source_job_id || item.source_job_id === job.id || item.status !== 'published' || item.site_category !== ROOM_SITE_CATEGORY[job.room] || item.title.trim() !== job.title.trim() ||
      item.media_url !== `/api/content/media/items/${item.id}` || !item.published_at || !(Date.parse(item.published_at) <= now) ||
      (item.scheduled_at && !(Date.parse(item.scheduled_at) <= now))) return false
    const source = jobs.get(item.source_job_id)
    return source?.room === job.room && ['approved','scheduled','published'].includes(source.status) &&
      source.canonical_asset_id === job.canonical_asset_id && source.output_url === job.output_url
  })
  return matches.length === 1 ? matches[0] : undefined
}

export function currentReference(job: ReviewJob, asset?: ReviewAsset): asset is ReviewAsset {
  return Boolean(asset?.id === job.canonical_asset_id && asset?.kind === 'venue' && asset.subject === job.room &&
    asset.active && asset.approved_at && asset.approved_by && asset.version && /^[a-f0-9]{64}$/.test(asset.sha256))
}

export function roomLabel(room: string) {
  return ({
    stage: 'Stage', gallery: 'Gallery', bar: 'Bar', kitchen: 'Kitchen',
    community: 'At the Table', cigar_lounge: 'Cigar Lounge', venue: 'Venue',
  } as Record<string, string>)[room] || room.replace(/[_-]/g, ' ')
}

export function websiteState(item: WebsiteItem, now = Date.now()): Pick<QueueRow, 'group' | 'status' | 'next'> {
  if (item.status === 'pending_approval') return { group: 'action', status: 'Website approval needed', next: 'Review the caption and release time.' }
  if (item.status === 'published') return { group: 'history', status: 'Website release recorded', next: 'See the website publication details.' }
  if (item.status === 'approved' || item.status === 'scheduled') {
    const future = Boolean(item.scheduled_at && Date.parse(item.scheduled_at) > now)
    return future
      ? { group: 'waiting', status: 'Website release scheduled', next: 'Approved; waiting for the release time.' }
      : { group: 'waiting', status: 'Website release not recorded', next: 'Approved; website publication has not been recorded.' }
  }
  if (item.status === 'failed' || item.status === 'archived') return { group: 'history', status: item.status === 'failed' ? 'Website release failed' : 'Website item archived', next: 'Open the record for details.' }
  return { group: 'waiting', status: 'Website draft', next: 'Open the website desk for details.' }
}

export function clipState(job: ReviewJob, asset: ReviewAsset | undefined, item: WebsiteItem | undefined, now = Date.now()): Pick<QueueRow, 'group' | 'status' | 'next' | 'href' | 'link'> {
  const detail = clipHref(job.id)
  if (job.status === 'pending_qa') {
    return job.output_url && currentReference(job, asset)
      ? { group: 'action', status: 'Video review needed', next: 'Watch the clip, check watermarks, and review accuracy.', href: detail, link: 'Review video' }
      : { group: 'waiting', status: 'Video review blocked', next: !job.output_url ? 'The private clip is not available yet.' : 'The clip needs its current approved room reference.', href: detail, link: 'View blocker' }
  }
  if (releaseClip(job) && (item || job.status === 'approved')) {
    if (item) {
      if (item.status === 'pending_approval' && !currentReference(job, asset))
        return { group: 'waiting', status: 'Website approval blocked', next: 'The room reference is no longer current.', href: detail, link: 'View blocker' }
      return { ...websiteState(item, now), href: detail, link: item.status === 'pending_approval' ? 'Review & publish' : 'View website status' }
    }
    if (!currentReference(job, asset))
      return { group: 'waiting', status: 'Clip approved · reference not current', next: 'This approval does not authorize release with a retired room reference.', href: detail, link: 'View clip details' }
    return { group: 'action', status: 'Video approved · not on the website', next: 'Open this clip to see what’s missing and finish website release.', href: detail, link: 'Continue to website' }
  }
  if (job.status === 'published') return { group: 'history', status: 'Clip publication recorded', next: 'See clip details; website and social records are separate.', href: detail, link: 'View clip record' }
  if (job.status === 'scheduled') return { group: 'waiting', status: 'Clip scheduled', next: 'Scheduling is not publication. Check the delivery record.', href: detail, link: 'View schedule' }
  if (job.status === 'failed') return { group: 'history', status: isSupersededClip(job) ? 'Superseded by another release' : 'Clip stopped', next: isSupersededClip(job) ? 'An existing website release replaced this duplicate.' : 'A failure or rejection was recorded. No retry is implied.', href: detail, link: 'View outcome' }
  if (job.status === 'submission_unknown') return { group: 'action', status: 'Submission needs checking', next: 'Check the existing provider task before retrying.', href: detail, link: 'View blocker' }
  if (job.status === 'blocked') return { group: 'waiting', status: 'Clip blocked', next: 'Open the clip to see what is holding it up.', href: detail, link: 'View blocker' }
  if (job.status === 'generating' || job.status === 'submitting')
    return { group: 'waiting', status: 'Video in production', next: 'Waiting for the existing task, not a review.', href: detail, link: 'View progress' }
  return { group: 'waiting', status: job.status === 'planned' ? 'Clip planned' : 'Clip status unavailable', next: 'No review is ready.', href: detail, link: 'View details' }
}

export function groupReviewQueue(data: ReviewData, now = Date.now()): Record<ReviewGroup, QueueRow[]> {
  const result: Record<ReviewGroup, QueueRow[]> = { action: [], waiting: [], history: [] }
  const assets = new Map(data.assets.map(asset => [asset.id, asset]))
  const allJobs = new Map([...(data.publishedSources || []), ...data.jobs].map(job => [job.id, job]))
  const reusedPublished = new Map<string, WebsiteItem>()
  for (const job of data.jobs) {
    if (!currentReference(job, assets.get(job.canonical_asset_id || ''))) continue
    const release = samePublishedClip(job, allJobs, data.websiteItems, now)
    if (release) reusedPublished.set(job.id, release)
  }
  const websites = new Map<string, WebsiteItem[]>()
  const linked = new Set<string>()
  for (const item of data.websiteItems) {
    if (!item.source_job_id) continue
    const entries = websites.get(item.source_job_id) || []
    entries.push(item)
    websites.set(item.source_job_id, entries)
  }
  for (const job of data.jobs) {
    const entries = websites.get(job.id)
    const item = entries?.length === 1 && releaseClip(job) ? entries[0] : undefined
    const release = reusedPublished.get(job.id)
    if (release && (!entries?.length || entries.every(entry => ['pending_approval','archived'].includes(entry.status) &&
      entry.site_category === release.site_category && entry.title.trim() === release.title.trim()))) {
      entries?.forEach(entry=>linked.add(entry.id))
      if (isSupersededClip(job)) result.history.push({
        key:job.id, title:job.title, room:job.room, kind:'Video',
        ...clipState(job, assets.get(job.canonical_asset_id || ''), undefined, now),
      })
      continue
    }
    if (item) linked.add(item.id)
    const view = clipState(job, assets.get(job.canonical_asset_id || ''), item, now)
    result[view.group].push({ key: job.id, title: item?.title || job.title, room: job.room, kind: item ? 'Website' : 'Video', ...view })
  }
  for (const item of data.websiteItems) {
    if (linked.has(item.id)) continue
    const release = item.source_job_id ? reusedPublished.get(item.source_job_id) : undefined
    if (release && item.status === 'pending_approval' && item.site_category === release.site_category && item.title.trim() === release.title.trim()) continue
    const state = websiteState(item, now)
    result[state.group].push({ key: item.id, title: item.title, room: item.site_category, kind: 'Website',
      href: websiteHref(item.id), link: item.status === 'pending_approval' ? 'Review website draft' : 'View website record', ...state })
  }
  return result
}
