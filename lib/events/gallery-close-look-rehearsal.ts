// Evaluate normalized receipts read from protected QA records, never from a
// request body. This is a rehearsal review helper, not a publication grant.
export type GalleryRehearsalBinding = Readonly<{
  runId: string
  roomId: string
  artwork: string
  siteCommit: string
  workerVersion: string
  doorsAtMs: number
  startsAtMs: number
  closesAtMs: number
}>

type Receipt = GalleryRehearsalBinding & Readonly<{ receiptId: string; kind: 'hosted' | 'fixture' }>
type Guest = Receipt & Readonly<{
  accountRef: string
  sessionRef: string
  heardOpening: boolean
  heardGuestReply: boolean
  heardSecondLook: boolean
  heardWrap: boolean
}>

type Evidence = Readonly<{
  voice?: Receipt & { voiceId: string; model: string; guestQuestionAnswered: boolean; usedApprovedArtworkContext: boolean }
  guests?: readonly Guest[]
  moderation?: Receipt & {
    accountRef: string
    sessionRef: string
    roomScopeVerified: boolean
    privateHandoffVerified: boolean
    authorizedFromMs: number
    authorizedUntilMs: number
    presentAtDoors: boolean
    presentAtClose: boolean
  }
  flow?: Receipt & { timedStart: boolean; bothVotes: boolean; lateJoinResumed: boolean; hardClose: boolean; noResponsePath: boolean }
  recovery?: Receipt & { timeoutHeld: boolean; duplicatePrevented: boolean; noVoiceSubstitution: boolean; usageWithinAllowance: boolean }
}>

const REFERENCE_KEYS = ['runId', 'roomId', 'artwork', 'siteCommit', 'workerVersion'] as const
const BINDING_KEYS = [...REFERENCE_KEYS, 'doorsAtMs', 'startsAtMs', 'closesAtMs'] as const
const nonempty = (value?: string) => typeof value === 'string' && value.length > 0 && value === value.trim()
const validInstant = (value: number) => Number.isSafeInteger(value) && value > 0

export function reviewGalleryCloseLookRehearsal(
  target: GalleryRehearsalBinding & { approvedVoiceId: string },
  evidence: Evidence,
) {
  if (!REFERENCE_KEYS.every(key => nonempty(target[key])) || !nonempty(target.approvedVoiceId) ||
      !/^[a-f0-9]{40}$/.test(target.siteCommit) ||
      ![target.doorsAtMs, target.startsAtMs, target.closesAtMs].every(validInstant) ||
      target.doorsAtMs > target.startsAtMs || target.startsAtMs >= target.closesAtMs) {
    return { ready: false, missing: ['target-binding'] }
  }

  const matching = <T extends Receipt>(receipt?: T): receipt is T => Boolean(receipt &&
    receipt.kind === 'hosted' && nonempty(receipt.receiptId) && BINDING_KEYS.every(key => receipt[key] === target[key]))

  const { voice, moderation, flow, recovery } = evidence
  const missing: string[] = []
  const used = new Set<string>()
  const accept = (name: string, receipt: Receipt | undefined, valid: boolean) => {
    if (!valid || !receipt || used.has(receipt.receiptId)) missing.push(name)
    else used.add(receipt.receiptId)
  }

  accept('approved-interactive-voice', voice, matching(voice) && voice.voiceId === target.approvedVoiceId &&
    voice.model === 'eleven_v4' && voice.guestQuestionAnswered === true && voice.usedApprovedArtworkContext === true)
  accept('room-moderation', moderation, matching(moderation) && nonempty(moderation.accountRef) &&
    nonempty(moderation.sessionRef) && moderation.roomScopeVerified === true && moderation.privateHandoffVerified === true &&
    validInstant(moderation.authorizedFromMs) && validInstant(moderation.authorizedUntilMs) &&
    moderation.authorizedFromMs <= target.doorsAtMs && moderation.authorizedUntilMs > target.closesAtMs &&
    moderation.presentAtDoors === true && moderation.presentAtClose === true)
  accept('timed-audience-flow', flow, matching(flow) && flow.timedStart === true && flow.bothVotes === true &&
    flow.lateJoinResumed === true && flow.hardClose === true && flow.noResponsePath === true)
  accept('failure-and-usage-controls', recovery, matching(recovery) && recovery.timeoutHeld === true &&
    recovery.duplicatePrevented === true && recovery.noVoiceSubstitution === true && recovery.usageWithinAllowance === true)

  const guests = (evidence.guests ?? []).filter(guest => matching(guest) && !used.has(guest.receiptId) &&
    nonempty(guest.accountRef) && guest.accountRef !== moderation?.accountRef &&
    nonempty(guest.sessionRef) && guest.sessionRef !== moderation?.sessionRef &&
    guest.heardOpening === true && guest.heardGuestReply === true && guest.heardSecondLook === true && guest.heardWrap === true)
  if (!guests.some(first => guests.some(second => first.accountRef !== second.accountRef &&
    first.sessionRef !== second.sessionRef && first.receiptId !== second.receiptId))) missing.push('two-independent-guests')

  return { ready: missing.length === 0, missing }
}
