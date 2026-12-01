export const STAGE_REPLAY_BUCKET = 'cs-stage-vip-replays'
export const STAGE_REPLAY_COLUMNS = 'id,title,description,storage_bucket,storage_path,status,approved_at,release_at'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const digest = /^[0-9a-f]{64}$/
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const reference = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,159}$/

type Approval = {
  eventId: string; eventSlug: string; title: string; description: string;
  startsAt: string; endsAt: string; releaseAt: string; approvedAt: string;
  approvalRef: string; rightsRef: string; qaRef: string; sha256: string;
  coverage: { introEndsMs: number; performanceStartsMs: number; performanceEndsMs: number; runtimeMs: number; runOfShowRef: string };
}
type StageEvent = { id: string; slug: string; category: string | null; status: string; starts_at: string; ends_at: string | null }

function utc(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString() === value
}

function valid(value: unknown): value is Approval {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  for (const [key, pattern] of Object.entries({ eventId: uuid, eventSlug: slug, approvalRef: reference, rightsRef: reference, qaRef: reference, sha256: digest })) {
    if (typeof row[key] !== 'string' || !pattern.test(row[key])) return false
  }
  if (typeof row.title !== 'string' || !row.title.trim() || row.title.length > 240 || typeof row.description !== 'string' || row.description.length > 2500) return false
  if (!utc(row.startsAt) || !utc(row.endsAt) || !utc(row.releaseAt) || !utc(row.approvedAt)) return false
  const c = row.coverage
  if (!c || typeof c !== 'object' || Array.isArray(c)) return false
  const { introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs, runOfShowRef } = c as Record<string, unknown>
  if (typeof runOfShowRef !== 'string' || !reference.test(runOfShowRef) ||
      typeof introEndsMs !== 'number' || typeof performanceStartsMs !== 'number' ||
      typeof performanceEndsMs !== 'number' || typeof runtimeMs !== 'number' ||
      ![introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs].every(Number.isSafeInteger) ||
      introEndsMs <= 0 || performanceStartsMs < introEndsMs ||
      performanceEndsMs <= performanceStartsMs || runtimeMs < performanceEndsMs) return false
  return row.startsAt < row.endsAt && row.endsAt <= row.releaseAt && row.approvedAt <= row.releaseAt
}

export function readStageReplayApprovals(raw: string | undefined): Approval[] {
  if (!raw) return []
  if (raw.length > 24_000) throw Error('Invalid Stage replay manifest')
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.length > 12 || !parsed.every(valid)) throw Error('Invalid Stage replay manifest')
  if (new Set(parsed.map(row => row.eventId)).size !== parsed.length || new Set(parsed.map(row => row.eventSlug)).size !== parsed.length) throw Error('Duplicate Stage replay approval')
  return parsed
}

export function stageReplayAsset(approval: Approval) {
  return { bucket: STAGE_REPLAY_BUCKET, path: `${approval.eventId}/${approval.sha256}.mp4`, sha256: approval.sha256 }
}

export function stageReplayRow(approval: Approval) {
  const asset = stageReplayAsset(approval)
  return { id: approval.eventId, title: approval.title, description: approval.description, storage_bucket: asset.bucket, storage_path: asset.path, status: 'published', approved_at: approval.approvedAt, release_at: approval.releaseAt }
}

type ReplayRow = ReturnType<typeof stageReplayRow>

export function stageReplayMatches(approval: Approval, row: Partial<ReplayRow> | null) {
  return Boolean(row && Object.entries(stageReplayRow(approval)).every(([key, value]) => {
    const actual = row[key as keyof ReplayRow]
    return key === 'approved_at' || key === 'release_at' ? typeof actual === 'string' && Date.parse(actual) === Date.parse(value) : actual === value
  }))
}

export function stageReplayDue(approval: Approval, now: number) {
  return Number.isFinite(now) && Date.parse(approval.releaseAt) <= now
}

export function stageReplayEventMatches(approval: Approval, event: StageEvent | null) {
  // `scheduled` is retained by legacy timed premieres after the end. Cancelled
  // and still-live rows are intentionally ineligible, even after their end time.
  return Boolean(event && event.id === approval.eventId && event.slug === approval.eventSlug && event.category === 'stage' &&
    ['completed', 'ended', 'scheduled'].includes(event.status) && Date.parse(event.starts_at) === Date.parse(approval.startsAt) &&
    event.ends_at && Date.parse(event.ends_at) === Date.parse(approval.endsAt))
}

type ReplayStore = {
  readReplay(id: string): Promise<Partial<ReplayRow> | null>;
  readEvent(id: string): Promise<StageEvent | null>;
  verify(asset: ReturnType<typeof stageReplayAsset>): Promise<unknown>;
  insertMissing(row: ReplayRow): Promise<void>;
}

export async function publishStageReplay(approval: Approval, now: number, store: ReplayStore) {
  if (!stageReplayDue(approval, now)) return 'not_due'
  if (!stageReplayEventMatches(approval, await store.readEvent(approval.eventId))) return 'event_held'
  const existing = await store.readReplay(approval.eventId)
  if (existing) return stageReplayMatches(approval, existing) ? 'already_registered' : 'identity_conflict'
  await store.verify(stageReplayAsset(approval))
  if (!stageReplayEventMatches(approval, await store.readEvent(approval.eventId))) return 'event_held'
  await store.insertMissing(stageReplayRow(approval))
  return stageReplayMatches(approval, await store.readReplay(approval.eventId)) ? 'registered' : 'identity_conflict'
}
