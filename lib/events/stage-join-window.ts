export const STALE_STAGE_WITHOUT_END_MS = 24 * 60 * 60_000

type StageJoinEvent = {
  category: string | null
  status: string
  starts_at: string
  ends_at: string | null
}

/** A closed join window is not proof that the event happened or has a replay. */
export function stageJoinClosed(event: StageJoinEvent, now = Date.now()): boolean {
  if (event.category !== 'stage') return false
  if (event.status === 'ended' || event.status === 'canceled') return true
  if (event.status !== 'scheduled' && event.status !== 'live') return false
  const start = Date.parse(event.starts_at)
  if (!Number.isFinite(start) || !Number.isFinite(now)) return true
  if (event.ends_at === null) return now - start >= STALE_STAGE_WITHOUT_END_MS
  const end = Date.parse(event.ends_at)
  return !Number.isFinite(end) || end <= start || now >= end
}
