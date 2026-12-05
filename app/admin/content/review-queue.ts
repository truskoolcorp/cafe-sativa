export type ReviewJob = {
  id: string; title: string; room: string; slot_key: string; status: string
  caption: string; updated_at: string; canonical_asset_id: string | null
  output_url: string | null; blocker: string | null
}
export type ReviewAsset = {
  id: string; kind: string; subject: string; url: string; version: string
  sha256: string; approved_at: string | null; approved_by: string | null; active: boolean
}
export type WebsiteItem = {
  id: string; source_job_id: string | null; title: string; site_category: string
  status: string; scheduled_at: string | null; published_at: string | null
}
export type ReviewData = {
  jobs: ReviewJob[]; assets: ReviewAsset[]; websiteItems: WebsiteItem[]
  generationEnabled: boolean; monthlyLimitCents: number; monthlyReservedCents: number
  limited?: boolean
}
export type ReviewGroup = 'action' | 'waiting' | 'history'
export type QueueRow = {
  key: string; title: string; room: string; kind: 'Video' | 'Website'
  group: ReviewGroup; status: string; next: string; href: string; link: string
}

export const clipHref = (id: string) => `/admin/content?job=${encodeURIComponent(id)}`
export const websiteHref = (id?: string) => `/admin/website${id ? '?item=' + encodeURIComponent(id) : ''}`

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
  if (job.status === 'approved') {
    if (item) {
      if (item.status === 'pending_approval' && !currentReference(job, asset))
        return { group: 'waiting', status: 'Website approval blocked', next: 'The room reference is no longer current.', href: detail, link: 'View blocker' }
      return { ...websiteState(item, now), href: websiteHref(item.id), link: item.status === 'pending_approval' ? 'Review website draft' : 'View website record' }
    }
    if (!currentReference(job, asset))
      return { group: 'waiting', status: 'Clip approved · reference not current', next: 'This approval does not authorize release with a retired room reference.', href: detail, link: 'View clip details' }
    return { group: 'action', status: 'Clip approved · website handoff', next: 'Confirm the watermark check and look for the linked website draft.', href: detail, link: 'Finish handoff' }
  }
  if (job.status === 'published') return { group: 'history', status: 'Clip publication recorded', next: 'See clip details; website and social records are separate.', href: detail, link: 'View clip record' }
  if (job.status === 'scheduled') return { group: 'waiting', status: 'Clip scheduled', next: 'Scheduling is not publication. Check the delivery record.', href: detail, link: 'View schedule' }
  if (job.status === 'failed') return { group: 'history', status: 'Clip stopped', next: 'A failure or rejection was recorded. No retry is implied.', href: detail, link: 'View outcome' }
  if (job.status === 'submission_unknown') return { group: 'action', status: 'Submission needs checking', next: 'Check the existing provider task before retrying.', href: detail, link: 'View blocker' }
  if (job.status === 'blocked') return { group: 'waiting', status: 'Clip blocked', next: 'Open the clip to see what is holding it up.', href: detail, link: 'View blocker' }
  if (job.status === 'generating' || job.status === 'submitting')
    return { group: 'waiting', status: 'Video in production', next: 'Waiting for the existing task, not a review.', href: detail, link: 'View progress' }
  return { group: 'waiting', status: job.status === 'planned' ? 'Clip planned' : 'Clip status unavailable', next: 'No review is ready.', href: detail, link: 'View details' }
}

export function groupReviewQueue(data: ReviewData, now = Date.now()): Record<ReviewGroup, QueueRow[]> {
  const result: Record<ReviewGroup, QueueRow[]> = { action: [], waiting: [], history: [] }
  const assets = new Map(data.assets.map(asset => [asset.id, asset]))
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
    const item = entries?.length === 1 && job.status === 'approved' ? entries[0] : undefined
    if (item) linked.add(item.id)
    const view = clipState(job, assets.get(job.canonical_asset_id || ''), item, now)
    result[view.group].push({ key: job.id, title: item?.title || job.title, room: job.room, kind: item ? 'Website' : 'Video', ...view })
  }
  for (const item of data.websiteItems) {
    if (linked.has(item.id)) continue
    const state = websiteState(item, now)
    result[state.group].push({ key: item.id, title: item.title, room: item.site_category, kind: 'Website',
      href: websiteHref(item.id), link: item.status === 'pending_approval' ? 'Review website draft' : 'View website record', ...state })
  }
  return result
}
