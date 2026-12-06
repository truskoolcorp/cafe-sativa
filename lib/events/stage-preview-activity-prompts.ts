import { stageActivityForAudience, validStageActivityPlan, type StageActivityPlan } from './stage-program.ts'

type PreviewScope = {
  roomId: string
  startsAt: string
  start: number
  opens: number
  closes: number
  now: number
}

// Call only after the server has verified the signed-in invitation and staff
// preview window. The JSON is deployment config, never client input.
export function stagePreviewActivityPrompts(
  env: Record<string, string | undefined>,
  scope: PreviewScope,
) {
  const raw = env.STAGE_STAFF_PREVIEW_ACTIVITY_PLAN
  if (env.VERCEL_ENV !== 'preview' || env.STAGE_STAFF_PREVIEW_ACTIVITIES_ENABLED !== 'true' ||
      !raw || raw.length > 16_384 || ![scope.now, scope.start, scope.opens, scope.closes].every(Number.isSafeInteger) ||
      scope.now < scope.opens || scope.now >= scope.closes) return null
  try {
    const { roomId, startsAt, plan } = JSON.parse(raw) as { roomId: unknown; startsAt: unknown; plan: StageActivityPlan }
    if (roomId !== scope.roomId || startsAt !== scope.startsAt || Date.parse(scope.startsAt) !== scope.start ||
        !validStageActivityPlan(plan) || plan.doorsAtMs !== scope.opens - scope.start ||
        plan.roomClosesAtMs !== scope.closes - scope.start) return null
    const offset = scope.now - scope.start
    // No reveal receipt is passed. The host still does the tally and reveal
    // in chat. Never return the reviewed configuration or its trivia answer.
    const open = stageActivityForAudience(plan, offset).find(cue => cue.phase === 'open')
    const prompt = open ? { id: open.id, kind: open.kind, prompt: open.prompt, options: open.options } : null
    const next = Math.min(...plan.cues.flatMap(cue => [cue.opensAtMs, cue.closesAtMs]).filter(at => at > offset))
    return { prompt, next: Number.isFinite(next) ? scope.start + next : null }
  } catch {
    return null
  }
}
