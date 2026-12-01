export type Clip = { id: string; status: string; canonical_asset_id?: string; previewUrl?: string | null; blocker?: string | null }
type RoomReference = { id: string; active?: boolean; approved_by?: unknown; approved_at?: unknown; version?: unknown; sha256?: string }
export const groups = [
  { key: 'ready', title: 'Ready for your review' },
  { key: 'planned', title: 'Room ideas & planned clips' },
  { key: 'waiting', title: 'In progress or on hold' },
  { key: 'history', title: 'Approved, scheduled & published' },
] as const
export type Group = typeof groups[number]['key']

export function hasApprovedReference(asset?: RoomReference) {
  return Boolean(asset?.active && asset.approved_by && asset.approved_at && asset.version && /^[a-f0-9]{64}$/.test(asset.sha256 || ''))
}

export function clipGroup(job: Clip, reference?: RoomReference): Group {
  if (job.status === 'pending_qa' && job.previewUrl && hasApprovedReference(reference)) return 'ready'
  if (job.status === 'planned') return 'planned'
  if (['approved', 'scheduled', 'published'].includes(job.status)) return 'history'
  return 'waiting'
}

export function clipStatus(job: Clip, group: Group) {
  if (group === 'ready') return 'Ready to review'
  if (job.status === 'pending_qa') return 'Waiting for preview or reference'
  return job.status.replaceAll('_', ' ')
}
