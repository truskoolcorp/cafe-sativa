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

type StageActivityChatRow = Readonly<{
  messageId: string
  programId: string
  roomId: string
  attendeeId: string
  role: 'signed_in_attendee' | 'staff' | 'guest'
  visible: boolean
  offsetMs: number
  text: string
}>

type StageActivityTallyScope = Readonly<{
  programId: string
  roomId: string
  cueId: string
  offsetMs: number
  confirmedReveals: ReadonlySet<string>
  complete: boolean
}>

// Server-only input: load the complete, moderated chat snapshot for this
// event and room, using the same authoritative clock as the audience view.
// Do not accept attendee IDs, roles, visibility, or completeness from clients.
export function stageActivityTally(
  plan: StageActivityPlan, scope: StageActivityTallyScope, rows: readonly StageActivityChatRow[],
) {
  if (!scope || scope.complete !== true || !safeId(scope.programId) || !safeId(scope.roomId) ||
      !safeId(scope.cueId) || typeof scope.confirmedReveals?.has !== 'function' ||
      !Array.isArray(rows) || rows.length > 5_000) return null
  const cue = stageActivityForAudience(plan, scope.offsetMs, scope.confirmedReveals).find(item => item.id === scope.cueId)
  if (cue?.phase !== 'revealed') return null
  const window = plan.cues.find(item => item.id === cue.id)
  if (!window) return null
  const counts = new Map<string, number>(cue.options.map(option => [option.id, 0]))
  type Ballot = { messageId: string; optionId: string; attendeeId: string; offsetMs: number }
  const receipt = new Map<string, StageActivityChatRow>()
  const first = new Map<string, Ballot>()
  for (const row of rows) {
    if (!row || !safeId(row.messageId) || !safeId(row.programId) || !safeId(row.roomId) ||
        !safeId(row.attendeeId) || !Number.isSafeInteger(row.offsetMs) ||
        typeof row.text !== 'string' || typeof row.visible !== 'boolean' ||
        !['signed_in_attendee', 'staff', 'guest'].includes(row.role)) return null
    // Check message identity before filtering scope. The same source message
    // cannot belong to two rooms or shows in a complete moderated snapshot.
    const seen = receipt.get(row.messageId)
    if (seen && (seen.programId !== row.programId || seen.roomId !== row.roomId ||
        seen.attendeeId !== row.attendeeId || seen.offsetMs !== row.offsetMs ||
        seen.text !== row.text || seen.visible !== row.visible || seen.role !== row.role)) return null
    receipt.set(row.messageId, row)
    if (row.programId !== scope.programId || row.roomId !== scope.roomId ||
        row.role !== 'signed_in_attendee' || row.visible !== true ||
        row.offsetMs < window.opensAtMs || row.offsetMs >= window.closesAtMs ||
        row.text.length > 80) continue
    const optionId = row.text.trim().toLowerCase()
    if (!counts.has(optionId)) continue
    const ballot = { messageId: row.messageId, attendeeId: row.attendeeId, offsetMs: row.offsetMs, optionId }
    const previous = first.get(ballot.attendeeId)
    if (!previous || ballot.offsetMs < previous.offsetMs ||
        (ballot.offsetMs === previous.offsetMs && ballot.messageId < previous.messageId)) first.set(ballot.attendeeId, ballot)
  }
  for (const ballot of first.values()) counts.set(ballot.optionId, (counts.get(ballot.optionId) ?? 0) + 1)
  return { cueId: cue.id, total: first.size, counts: [...counts].map(([optionId, count]) => ({ optionId, count })) }
}

// A leading slash alone is not a same-origin URL: //host and /\\host
// are parsed as network-path references by browsers. Keep program media
// on a canonical root-relative path, including the protected relay query.
function validStageMediaPath(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('/') ||
      value.startsWith('//') || /[\s\\\u0000-\u001f\u007f#]/u.test(value) || /%(?![a-f0-9]{2})/iu.test(value)) return false
  const pathname = value.split('?')[0]
  // Reject encoded separators, controls and encoded traversal in the path.
  // Query parameters remain intact for the protected media relay.
  if (/%(?:2f|5c|25|0[0-9a-f]|1[0-9a-f]|7f)/iu.test(pathname) ||
      pathname.split('/').some(part => /^\.{1,2}$/u.test(part.replace(/%2e/giu, '.')))) return false
  try {
    const base = 'https://stage.invalid'
    const url = new URL(value, base)
    return url.origin === base && url.pathname === pathname && pathname !== '/'
  } catch { return false }
}

export function validStageProgram(program: StageProgram) {
  if (!safeId(program.id) || !safeId(program.slug)) return false
  if (!program.title.trim() || !program.performer.trim() || !program.media.accessibleLabel.trim()) return false
  if (!validStageMediaPath(program.media.video) || !validStageMediaPath(program.media.poster)) return false
  if (program.state === 'live' && program.prerecorded) return false
  if (program.state === 'premiere' && !program.prerecorded) return false
  if (program.interaction.mode === 'moderated_live' && program.state === 'preview') return false
  if (program.interaction.activityPlan !== undefined && !validStageActivityPlan(program.interaction.activityPlan)) return false
  if (!Array.isArray(program.ctas)) return false
  const ctaIds = new Set<string>()
  for (const cta of program.ctas) {
    if (!validStageProgramCta(cta) || ctaIds.has(cta.id)) return false
    ctaIds.add(cta.id)
  }
  return true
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
