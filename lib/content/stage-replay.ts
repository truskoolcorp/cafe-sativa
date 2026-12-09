export const STAGE_REPLAY_BUCKET = 'cs-stage-vip-replays'
export const STAGE_REPLAY_COLUMNS = 'id,title,description,storage_bucket,storage_path,status,approved_at,release_at'

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const digest = /^[0-9a-f]{64}$/
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const reference = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,159}$/

export type StageReplayApproval = {
  eventId: string; eventSlug: string; title: string; description: string;
  startsAt: string; endsAt: string; releaseAt: string; approvedAt: string;
  approvalRef: string; rightsRef: string; qaRef: string; sha256: string;
  coverage: { introEndsMs: number; performanceStartsMs: number; performanceEndsMs: number; runtimeMs: number; runOfShowRef: string };
}
type Approval = StageReplayApproval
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
  // A future recorder lock must describe a full master that can actually
  // play within its booking. Playback clock tolerance only applies to receipts.
  if (!matchesExistingAhnikaArchive(row.eventId, row.eventSlug, row.sha256) &&
      (performanceStartsMs === introEndsMs || runtimeMs > Date.parse(row.endsAt) - Date.parse(row.startsAt))) return false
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

// Grandfather only the exact archive Keith asked to leave as published. No
// future event may use an environment approval alone as an as-aired receipt.
const EXISTING_ARCHIVE_EVENT_ID = '5a840b1f-3f80-45c5-a701-815827feb73b'
function matchesExistingAhnikaArchive(eventId: unknown, eventSlug: unknown, sha256: unknown) {
  return eventId === EXISTING_ARCHIVE_EVENT_ID && eventSlug === 'ahnika-already-gone' &&
    sha256 === 'b3966a83bf96e14833821a467681e1e97b644d87b85083f5a297b9c5e596abb8'
}

export function isExistingAhnikaArchive(approval: Approval) {
  return matchesExistingAhnikaArchive(approval.eventId, approval.eventSlug, approval.sha256)
}

export const STAGE_AS_AIRED_PREFIX = 'as-aired-v1'
export const MAX_STAGE_AS_AIRED_BYTES = 16_384

// Browser events can arrive a little after the media clock starts. This
// allowance is only for elapsed observations, not the scheduled boundaries
// or the required continuous, full-length media ranges.
export function stageReplayWallClockNearRuntime(elapsedMs: number, runtimeMs: number) {
  return Number.isFinite(elapsedMs) && Number.isSafeInteger(runtimeMs) && runtimeMs > 0 &&
    elapsedMs >= runtimeMs - Math.min(250, Math.floor(runtimeMs / 20))
}

// Written only by the authorized production playback/review pipeline in
// private storage. This is a gate on its evidence, not a way to create it.
export function readStageAsAiredApproval(raw: string, eventId: string): Approval {
  if (!uuid.test(eventId) || raw.length > MAX_STAGE_AS_AIRED_BYTES) throw Error('Invalid Stage as-aired receipt')
  const parsed: unknown = JSON.parse(raw)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('Invalid Stage as-aired receipt')
  const { approval, production, version } = parsed as Record<string, unknown>
  if (version !== 1 || !valid(approval) || approval.eventId !== eventId || eventId === EXISTING_ARCHIVE_EVENT_ID ||
      !production || typeof production !== 'object' || Array.isArray(production)) throw Error('Invalid Stage as-aired receipt')
  const { environment, mode, state, approvedMasterSha256, servedMasterSha256, sourceReceiptRef, rundownRef, startedAt, endedAt, timeline } = production as Record<string, unknown>
  if (environment !== 'production' || mode !== 'locked_premiere_master' || state !== 'completed' ||
      approvedMasterSha256 !== approval.sha256 || servedMasterSha256 !== approval.sha256 ||
      typeof sourceReceiptRef !== 'string' || !reference.test(sourceReceiptRef) || rundownRef !== approval.coverage.runOfShowRef ||
      !utc(startedAt) || !utc(endedAt) || startedAt < approval.startsAt || endedAt > approval.endsAt ||
      !stageReplayWallClockNearRuntime(Date.parse(endedAt) - Date.parse(startedAt), approval.coverage.runtimeMs) || !Array.isArray(timeline)) throw Error('Invalid Stage as-aired receipt')

  // The trusted playback receipt must account for the entire approved audio-
  // visual timeline, including the handoff and any approved closing segment.
  const { introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs } = approval.coverage
  if (performanceStartsMs <= introEndsMs) throw Error('Missing Stage handoff interval')
  const expected = [
    ['intro', 0, introEndsMs],
    ['handoff', introEndsMs, performanceStartsMs],
    ['performance', performanceStartsMs, performanceEndsMs],
    ...(runtimeMs > performanceEndsMs ? [['closing', performanceEndsMs, runtimeMs]] : []),
  ]
  if (timeline.length !== expected.length || !expected.every(([kind, startMs, endMs], i) => {
    const segment: unknown = timeline[i]
    if (!segment || typeof segment !== 'object' || Array.isArray(segment)) return false
    const actual = segment as Record<string, unknown>
    return actual.kind === kind && actual.startMs === startMs && actual.endMs === endMs && actual.source === 'production_master'
  })) throw Error('Incomplete Stage as-aired timeline')
  return approval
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
    (['completed', 'ended'].includes(event.status) || (event.status === 'scheduled' && isExistingAhnikaArchive(approval))) &&
    Date.parse(event.starts_at) === Date.parse(approval.startsAt) &&
    event.ends_at && Date.parse(event.ends_at) === Date.parse(approval.endsAt))
}

// Only a cancellation of this exact occurrence is terminal. Drift in category,
// slot or program identity is still a reconciliation hold.
export function stageReplayEventCanceled(approval: Approval, event: StageEvent | null) {
  return event?.status === 'canceled' && stageReplayEventMatches(approval, { ...event, status: 'ended' })
}

type ReplayStore = {
  readReplay(id: string): Promise<Partial<ReplayRow> | null>;
  readEvent(id: string): Promise<StageEvent | null>;
  verify(asset: ReturnType<typeof stageReplayAsset>): Promise<unknown>;
  insertMissing(row: ReplayRow): Promise<void>;
}

export async function publishStageReplay(approval: Approval, now: number, store: ReplayStore) {
  if (!stageReplayDue(approval, now)) return 'not_due'
  const event = await store.readEvent(approval.eventId)
  if (stageReplayEventCanceled(approval, event)) return 'event_canceled'
  if (!stageReplayEventMatches(approval, event)) return 'event_held'
  const existing = await store.readReplay(approval.eventId)
  if (existing) return stageReplayMatches(approval, existing) ? 'already_registered' : 'identity_conflict'
  await store.verify(stageReplayAsset(approval))
  const current = await store.readEvent(approval.eventId)
  if (stageReplayEventCanceled(approval, current)) return 'event_canceled'
  if (!stageReplayEventMatches(approval, current)) return 'event_held'
  await store.insertMissing(stageReplayRow(approval))
  return stageReplayMatches(approval, await store.readReplay(approval.eventId)) ? 'registered' : 'identity_conflict'
}
