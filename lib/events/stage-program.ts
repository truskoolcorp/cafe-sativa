export type StageProgramState =
  | 'preview'
  | 'scheduled'
  | 'premiere'
  | 'live'
  | 'interrupted'
  | 'ended'
  | 'replay_processing'
  | 'replay'

export type StageProgramCta = Readonly<{
  id: string
  kind: 'artist' | 'music' | 'product' | 'event' | 'membership'
  label: string
  destination?: string
  verification: 'verified' | 'held'
  verificationEvidence?: string
  heldReason?: string
}>

type StageActivityOption = Readonly<{ id: string; label: string }>
type StageActivityBase = Readonly<{
  id: string
  prompt: string
  opensAtMs: number
  closesAtMs: number
  revealsAtMs: number
  options: readonly StageActivityOption[]
}>

export type StageActivityCue = StageActivityBase & (
  | Readonly<{ kind: 'poll'; correctOptionId?: never }>
  | Readonly<{ kind: 'trivia'; correctOptionId: string }>
)

export type StageActivityPlan = Readonly<{
  // All offsets are relative to the verified performance cue at zero.
  doorsAtMs: number
  roomClosesAtMs: number
  cues: readonly StageActivityCue[]
}>

export type StageProgram = Readonly<{
  id: string
  slug: string
  title: string
  subtitle: string
  performer: string
  format: 'concert' | 'comedy' | 'fashion' | 'spoken_word' | 'interview' | 'live_event'
  state: StageProgramState
  prerecorded: boolean
  media: Readonly<{
    video: string
    poster: string
    accessibleLabel: string
  }>
  lobby: Readonly<{
    startsAt?: string
    accessibility: string
    chatRules: readonly string[]
  }>
  interaction: Readonly<{
    mode: 'local_rehearsal' | 'moderated_live' | 'unavailable'
    reactions: readonly string[]
    activityPlan?: StageActivityPlan
  }>
  ctas: readonly StageProgramCta[]
  replay: Readonly<{
    status: 'not_started' | 'processing' | 'ready' | 'held'
    href?: string
  }>
  disclosure: string
}>

const idPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const safeId = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 64 && idPattern.exec(value)?.[0] === value
const cleanCopy = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max && value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value)

function validActivityCue(cue: StageActivityCue) {
  if (!cue || !safeId(cue.id) || !cleanCopy(cue.prompt, 200) ||
      ![cue.opensAtMs, cue.closesAtMs, cue.revealsAtMs].every(Number.isSafeInteger) ||
      cue.closesAtMs <= cue.opensAtMs || cue.revealsAtMs < cue.closesAtMs ||
      !Array.isArray(cue.options) || cue.options.length < 2 || cue.options.length > 6) return false
  const ids = new Set<string>()
  const labels = new Set<string>()
  // for...of also rejects a missing array entry from internal callers.
  for (const option of cue.options) {
    if (!option || !safeId(option.id) || !cleanCopy(option.label, 80)) return false
    const label = option.label.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()
    if (ids.has(option.id) || labels.has(label)) return false
    ids.add(option.id)
    labels.add(label)
  }
  return cue.kind === 'poll' ? cue.correctOptionId === undefined :
    cue.kind === 'trivia' && typeof cue.correctOptionId === 'string' && ids.has(cue.correctOptionId)
}

export function validStageActivityPlan(plan: StageActivityPlan) {
  if (!plan || !Number.isSafeInteger(plan.doorsAtMs) || !Number.isSafeInteger(plan.roomClosesAtMs) ||
      plan.doorsAtMs > 0 || plan.roomClosesAtMs <= 0 || !Array.isArray(plan.cues) || plan.cues.length > 20) return false
  const ids = new Set<string>()
  let priorClose = plan.doorsAtMs
  // Only one cue can accept a chat response at any time. An ordered rundown
  // that overlaps or opens outside the approved audience window is rejected.
  for (const cue of plan.cues) {
    if (!validActivityCue(cue) || ids.has(cue.id) ||
        cue.opensAtMs < priorClose || cue.revealsAtMs >= plan.roomClosesAtMs) return false
    ids.add(cue.id)
    priorClose = cue.closesAtMs
  }
  return true
}

// Use only on the server after confirming room access and exact timing.
// Never send the raw rundown to the browser; trivia answers live in it.
export function stageActivityForAudience(plan: StageActivityPlan, offsetMs: number, confirmedReveals: ReadonlySet<string> = new Set()) {
  if (!validStageActivityPlan(plan) || !Number.isSafeInteger(offsetMs) ||
      offsetMs < plan.doorsAtMs || offsetMs >= plan.roomClosesAtMs) return []
  return plan.cues.filter(cue => cue.opensAtMs <= offsetMs).map(cue => {
    const revealed = offsetMs >= cue.revealsAtMs && confirmedReveals.has(cue.id)
    const phase = revealed ? 'revealed' : offsetMs < cue.closesAtMs ? 'open' : 'closed'
    return {
      id: cue.id, kind: cue.kind, prompt: cue.prompt, phase,
      options: cue.options.map(({ id, label }) => ({ id, label })),
      ...(revealed && cue.kind === 'trivia' ? { correctOptionId: cue.correctOptionId } : {}),
    }
  })
}

export function validStageProgram(program: StageProgram) {
  if (!idPattern.test(program.id) || !idPattern.test(program.slug)) return false
  if (!program.title.trim() || !program.performer.trim() || !program.media.accessibleLabel.trim()) return false
  if (!program.media.video.startsWith('/') || !program.media.poster.startsWith('/')) return false
  if (program.state === 'live' && program.prerecorded) return false
  if (program.state === 'premiere' && !program.prerecorded) return false
  if (program.interaction.mode === 'moderated_live' && program.state === 'preview') return false
  if (program.interaction.activityPlan !== undefined && !validStageActivityPlan(program.interaction.activityPlan)) return false
  return program.ctas.every(validStageProgramCta)
}

export function validStageProgramCta(cta: StageProgramCta) {
  if (!cta || typeof cta.id !== 'string' || idPattern.exec(cta.id)?.[0] !== cta.id ||
      typeof cta.label !== 'string' || !cta.label.trim() ||
      !['artist', 'music', 'product', 'event', 'membership'].includes(cta.kind)) return false
  if (cta.verification === 'held') {
    return cta.destination === undefined && typeof cta.heldReason === 'string' && Boolean(cta.heldReason.trim())
  }
  if (cta.verification !== 'verified' || typeof cta.verificationEvidence !== 'string' || !cta.verificationEvidence.trim() ||
      typeof cta.destination !== 'string' || !/^https:\/\/[^/]/.test(cta.destination) ||
      /[\s\\\u0000-\u001f\u007f]/u.test(cta.destination)) return false
  try {
    const url = new URL(cta.destination)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port
  } catch {
    return false
  }
}

export function stageProgramStatusLabel(program: StageProgram) {
  if (program.state === 'preview') return 'Private canary preview'
  if (program.state === 'scheduled') return 'Scheduled'
  if (program.state === 'premiere') return 'Premiere now'
  if (program.state === 'live') return 'Live now'
  if (program.state === 'interrupted') return 'Temporarily interrupted'
  if (program.state === 'ended') return 'Ended'
  if (program.state === 'replay_processing') return 'Replay processing'
  return 'Replay available'
}
