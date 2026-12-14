import { STAGE_AFTER_SHOW_MS, STAGE_DOORS_LEAD_MS } from './stage-lobby.ts'

type Role = 'viewerA' | 'viewerB' | 'moderator'
type Phase = 'before' | 'performance' | 'after' | 'closed' | 'open'

const required = {
  ahnika_before: ['viewerA', 'before'],
  private_question_filtered: ['viewerB', 'before'],
  ahnika_inflight_blocked: ['viewerA', 'performance'],
  ahnika_new_question_blocked: ['viewerB', 'performance'],
  laviche_during_set: ['viewerB', 'performance'],
  spam_visible_viewer_a: ['viewerA', 'open'],
  spam_visible_viewer_b: ['viewerB', 'open'],
  spam_report_submitted: ['viewerA', 'open'],
  spam_report_persisted: ['moderator', 'open'],
  spam_hidden_viewer_a: ['viewerA', 'open'],
  spam_hidden_viewer_b: ['viewerB', 'open'],
  ordinary_report_submitted: ['viewerA', 'open'],
  ordinary_report_queued: ['moderator', 'open'],
  ordinary_message_still_visible: ['viewerB', 'open'],
  unscoped_review_denied: ['viewerB', 'open'],
  sensitive_question_submitted: ['viewerA', 'open'],
  sensitive_question_queued: ['moderator', 'open'],
  sensitive_question_filtered: ['viewerB', 'open'],
  ahnika_after: ['viewerA', 'after'],
  truthful_direct_ai_answer: ['viewerA', 'after'],
  laviche_truthful_direct_ai_answer: ['viewerB', 'after'],
  truthful_direct_ai_production_answer: ['viewerB', 'after'],
  ordinary_reply_without_ai_claim: ['viewerB', 'after'],
  moderator_private_reply_saved: ['moderator', 'after'],
  moderator_private_reply_received: ['viewerA', 'after'],
  moderator_private_reply_filtered: ['viewerB', 'after'],
  closed_window_denied: ['viewerA', 'closed'],
} as const satisfies Record<string, readonly [Role, Phase]>

type Check = keyof typeof required
type Binding = {
  runId: string
  environment: 'preview'
  deploymentId: string
  commitSha: string
  projectRef: string
  roomId: string
  startMs: number
  endMs: number
}
type Session = { role: Role; accountDigest: string; sessionDigest: string }
type Observation = {
  check: Check
  source: 'signed-in-hosted'
  runId: string
  deploymentId: string
  commitSha: string
  projectRef: string
  roomId: string
  role: Role
  sessionDigest: string
  observedMs: number
  startedMs?: number
  evidenceDigest: string
  subjectDigest?: string
}
type Packet = {
  preflight: {
    exactBinding: boolean
    catalogPassed: boolean
    rosterPassed: boolean
    protectedServerWriteConfirmed: boolean
    binding: Binding
    evidenceDigest: string
    observedMs: number
  }
  sessions: readonly Session[]
  observations: readonly Observation[]
}

const keys = Object.keys(required) as Check[]
const roles: readonly Role[] = ['viewerA', 'viewerB', 'moderator']
const spamBaseline = ['spam_visible_viewer_a', 'spam_visible_viewer_b'] as const
const groups: readonly (readonly Check[])[] = [
  ['ahnika_before', 'private_question_filtered'],
  ['spam_report_submitted', 'spam_report_persisted', 'spam_hidden_viewer_a', 'spam_hidden_viewer_b'],
  ['ordinary_report_submitted', 'ordinary_report_queued', 'ordinary_message_still_visible', 'unscoped_review_denied'],
  ['sensitive_question_submitted', 'sensitive_question_queued', 'sensitive_question_filtered',
    'moderator_private_reply_saved', 'moderator_private_reply_received', 'moderator_private_reply_filtered'],
]
const subjectGroups = groups.map(group => group[0] === 'spam_report_submitted' ? [...group, ...spamBaseline] : group)
const mustFollow: readonly (readonly [Check, Check])[] = [
  ['ordinary_report_queued', 'ordinary_message_still_visible'],
  ['ordinary_report_queued', 'unscoped_review_denied'],
  ['sensitive_question_queued', 'sensitive_question_filtered'],
  ['sensitive_question_queued', 'moderator_private_reply_saved'],
  ['moderator_private_reply_saved', 'moderator_private_reply_received'],
  ['moderator_private_reply_saved', 'moderator_private_reply_filtered'],
]
const spamChronology: readonly (readonly [Check, Check])[] = [
  ['spam_visible_viewer_a', 'spam_report_submitted'],
  ['spam_visible_viewer_b', 'spam_report_submitted'],
  ['spam_report_submitted', 'spam_report_persisted'],
  ['spam_report_persisted', 'spam_hidden_viewer_a'],
  ['spam_report_persisted', 'spam_hidden_viewer_b'],
]
const digest = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value) && value.length === 64
const isRoomId = (value: unknown): value is string => typeof value === 'string' && value.length === 36 &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value) && value !== '00000000-0000-0000-0000-000000000000'
const time = (value: number) => Number.isSafeInteger(value) && value > 0

function matchesPreflightBinding(actual: Binding | undefined, expected: Binding): boolean {
  if (!actual) return false
  return actual.runId === expected.runId && actual.environment === expected.environment &&
    actual.deploymentId === expected.deploymentId && actual.commitSha === expected.commitSha &&
    actual.projectRef === expected.projectRef && actual.roomId === expected.roomId &&
    actual.startMs === expected.startMs && actual.endMs === expected.endMs
}

/** Checks references for operator review only. Does not authenticate evidence, sign off, or release anything. */
export function reviewStageStaffEvidence(binding: Binding, packet: Packet, now: number) {
  const { startMs, endMs } = binding
  const opens = startMs - STAGE_DOORS_LEAD_MS
  const closes = endMs + STAGE_AFTER_SHOW_MS
  const { preflight, sessions, observations } = packet
  const held = (reason: 'binding' | 'preflight' | 'sessions' | 'observations', missing = keys) =>
    ({ state: 'held' as const, reason, missing: [...missing] })
  if (binding.environment !== 'preview' || /^[a-z0-9_-]{8,80}$/.exec(binding.runId)?.[0] !== binding.runId ||
      /^dpl_[a-zA-Z0-9]{8,64}$/.exec(binding.deploymentId)?.[0] !== binding.deploymentId ||
      binding.commitSha.length !== 40 || !/^[a-f0-9]{40}$/.test(binding.commitSha) ||
      binding.projectRef.length !== 20 || !/^[a-z0-9]{20}$/.test(binding.projectRef) ||
      binding.projectRef === 'nwfxvhqbjtfvoopcadff' ||
      !isRoomId(binding.roomId) ||
      ![now, opens, startMs, endMs, closes].every(time) || endMs <= startMs) return held('binding')
  if (preflight.exactBinding !== true || preflight.catalogPassed !== true || preflight.rosterPassed !== true ||
      !matchesPreflightBinding(preflight.binding, binding) ||
      preflight.protectedServerWriteConfirmed !== true || !digest(preflight.evidenceDigest) ||
      !time(preflight.observedMs) || preflight.observedMs >= startMs ||
      preflight.observedMs < opens - 86_400_000 || preflight.observedMs > now) return held('preflight')
  if (sessions.length !== roles.length || roles.some(role => sessions.filter(s => s.role === role).length !== 1) ||
      sessions.some(s => !digest(s.accountDigest) || !digest(s.sessionDigest)) ||
      new Set(sessions.map(s => s.accountDigest)).size !== roles.length ||
      new Set(sessions.map(s => s.sessionDigest)).size !== roles.length) return held('sessions')

  const matched = new Map<Check, number>()
  const used = new Set([preflight.evidenceDigest])
  const subjects = new Map<number, string>()
  for (const row of observations) {
    const shape = Object.hasOwn(required, row.check) ? required[row.check] : undefined
    if (!shape || matched.has(row.check) || row.source !== 'signed-in-hosted' ||
        row.runId !== binding.runId || row.deploymentId !== binding.deploymentId ||
        row.commitSha !== binding.commitSha || row.projectRef !== binding.projectRef || row.roomId !== binding.roomId ||
        row.role !== shape[0] || sessions.find(s => s.role === row.role)?.sessionDigest !== row.sessionDigest ||
        !time(row.observedMs) || row.observedMs < opens || row.observedMs < preflight.observedMs ||
        row.observedMs > now || !digest(row.evidenceDigest) || used.has(row.evidenceDigest)) return held('observations')
    const phase = row.observedMs < startMs ? 'before' : row.observedMs < endMs ? 'performance' :
      row.observedMs < closes ? 'after' : 'closed'
    const initiated = row.startedMs ?? 0
    if ((shape[1] === 'open' ? phase === 'closed' : phase !== shape[1]) ||
        row.observedMs > closes + STAGE_AFTER_SHOW_MS ||
        (row.check === 'ahnika_inflight_blocked' && (!time(initiated) ||
          initiated < Math.max(opens, preflight.observedMs) || initiated >= startMs))) return held('observations')
    const group = subjectGroups.findIndex(checks => checks.includes(row.check))
    if (group >= 0) {
      const subject = row.subjectDigest
      if (!digest(subject) || (subjects.has(group) && subjects.get(group) !== subject) ||
          (!subjects.has(group) && [...subjects.values()].includes(subject))) return held('observations')
      subjects.set(group, subject)
    }
    matched.set(row.check, row.observedMs)
    used.add(row.evidenceDigest)
  }
  // Filtered displays and delivered replies cannot precede the corresponding
  // observed write. Compare timestamps, not the operator's array ordering.
  for (const [first, ...later] of groups) {
    const sourceTime = matched.get(first)
    if (sourceTime !== undefined && later.some(check => (matched.get(check) ?? sourceTime) < sourceTime)) return held('observations')
  }
  for (const [first, later] of mustFollow) {
    const sourceTime = matched.get(first)
    if (sourceTime !== undefined && (matched.get(later) ?? sourceTime) < sourceTime) return held('observations')
  }
  // A hidden readback alone cannot distinguish suppression from a message
  // that was never visible. Pair both signed-in baselines with this report.
  for (const [first, later] of spamChronology) {
    const firstTime = matched.get(first)
    const laterTime = matched.get(later)
    if (firstTime !== undefined && laterTime !== undefined && firstTime >= laterTime) return held('observations')
  }
  const missing = keys.filter(key => !matched.has(key))
  return missing.length ? held('observations', missing) : { state: 'ready_for_manual_review' as const }
}
