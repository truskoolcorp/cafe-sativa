// Pure event controller. Call with the persisted booking start and a server
// clock. This module creates no room, sends no media, and admits no guests.
const MINUTE = 60_000

export const CLOSE_LOOK_PHASES = [
  { phase: 'first-look', minute: 0, vote: 'first', cue: 'Ask what caught your eye first: the saxophone, the sunset, or something else.' },
  { phase: 'guided-look', minute: 2, vote: null, cue: 'Follow the light from the brass toward the water. Ask for one detail others might have missed.' },
  { phase: 'second-look', minute: 6, vote: 'second', cue: 'Show the full artwork again and repeat the vote. Compare selected observations without inventing responses.' },
  { phase: 'questions', minute: 10, vote: null, cue: 'Compare the vote totals if both rounds have responses. Take up to two questions; otherwise share one verified observation.' },
  { phase: 'close', minute: 14, vote: null, cue: 'Share the verified artwork and optional episode links. End on time; do not open a new question.' },
] as const

export const CLOSE_LOOK_DURATION_MS = 15 * MINUTE
export const CLOSE_LOOK_VOTE_OPTIONS = ['saxophone', 'sunset', 'something-else'] as const

export function closeLookState(startsAtMs: number, nowMs: number) {
  if (!Number.isSafeInteger(startsAtMs) || !Number.isSafeInteger(nowMs) ||
      !Number.isSafeInteger(startsAtMs + CLOSE_LOOK_DURATION_MS)) return { phase: 'unavailable' } as const
  const elapsed = nowMs - startsAtMs
  if (elapsed < 0) return { phase: 'waiting' } as const
  if (elapsed >= CLOSE_LOOK_DURATION_MS) return { phase: 'ended' } as const

  for (let index = CLOSE_LOOK_PHASES.length - 1; index >= 0; index--) {
    const cue = CLOSE_LOOK_PHASES[index]
    if (cue && elapsed >= cue.minute * MINUTE) return cue
  }
  return { phase: 'unavailable' } as const
}

export function closeLookVoteRound(startsAtMs: number, nowMs: number) {
  const state = closeLookState(startsAtMs, nowMs)
  return 'vote' in state ? state.vote : null
}
