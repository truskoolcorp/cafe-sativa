// Milliseconds until the cue on the broadcast clock, not the viewer's device clock.
// A negative client elapsed time is invalid. The cue remains available afterward.
export function stageLinkCueDelay(showAt: number, serverNow: number, elapsed: number) {
  if (![showAt, serverNow, elapsed].every(Number.isFinite) || elapsed < 0) return null
  const remaining = showAt - serverNow - elapsed
  return Number.isFinite(remaining) ? Math.max(0, remaining) : null
}

/** Resolve a cue against the exact performance window. */
export function stageTimedCueAt(kickoffMs: number, endMs: number, offsetMs: number) {
  if (![kickoffMs, endMs].every(ms => Number.isSafeInteger(ms) && ms > 0) ||
      !Number.isSafeInteger(offsetMs) || offsetMs < 0) return null
  const at = kickoffMs + offsetMs
  return Number.isSafeInteger(at) && at < endMs ? at : null
}
