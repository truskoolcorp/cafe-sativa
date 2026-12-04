export const STAGE_INTRO_LEAD_MS = 30_000
export const STAGE_DOORS_LEAD_MS = 15 * 60_000
export const STAGE_AFTER_SHOW_MS = 15 * 60_000

// Stage clocks must mean the same instant on the server and in every viewer's browser.
const zonedTimestamp = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,3}0{0,3})?(?:Z|[+-]\d{2}:\d{2})$/

function readStageStart(value: string) {
  const match = zonedTimestamp.exec(value)
  if (!match || match[0] !== value) return NaN
  const wallClock = Date.parse(`${match[1]}Z`)
  // Some Date.parse implementations normalize impossible dates, such as February 30.
  if (!Number.isFinite(wallClock) || new Date(wallClock).toISOString().slice(0, 19) !== match[1]) return NaN
  return Date.parse(value)
}

export function stageAudienceSchedule(startsAt: string, durationMs: number) {
  const kickoff = readStageStart(startsAt)
  if (!Number.isFinite(kickoff) || !Number.isSafeInteger(durationMs) || durationMs <= 0) return null
  const closes = kickoff + durationMs + STAGE_AFTER_SHOW_MS
  if (!Number.isFinite(new Date(closes).getTime())) return null
  const intro = kickoff - STAGE_INTRO_LEAD_MS
  // Anchor guest-facing doors to the advertised showtime, not the internal cue.
  return { doors: kickoff - STAGE_DOORS_LEAD_MS, intro, kickoff, closes }
}

export function stageAudiencePhase(schedule: ReturnType<typeof stageAudienceSchedule>, now: number) {
  if (!schedule || !Number.isFinite(now)) return 'closed'
  if (now < schedule.doors) return 'waiting'
  if (now < schedule.intro) return 'mingling'
  if (now < schedule.closes) return 'hosted'
  return 'closed'
}

export function stageLobbyPhase(startsAt: string, now: number) {
  const start = readStageStart(startsAt)
  if (!Number.isFinite(start) || !Number.isFinite(now)) return 'unavailable'
  const remaining = start - now
  if (remaining <= 0) return 'kickoff'
  return remaining <= STAGE_INTRO_LEAD_MS ? 'intro' : 'lobby'
}
