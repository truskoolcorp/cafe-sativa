import { createHash } from 'node:crypto'
import { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'
import { dispatchGalleryCloseLook, galleryVoiceOccurrence } from './gallery-close-look-dispatch.ts'
import { galleryVoiceLedger } from './gallery-close-look-ledger.ts'
import { closeLookState } from './gallery-close-look.ts'

type Scope = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[0]
type Approval = NonNullable<Parameters<typeof resolveProtectedGalleryCloseLookBooking>[1]>
type BookingReaders = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[2]
type Occurrence = NonNullable<ReturnType<typeof galleryVoiceOccurrence>>
type Participant = Readonly<{
  accountRef: string
  sessionRef: string
  occurrenceKey: string
  roomId: string
  role: 'guest' | 'moderator'
  authenticated: boolean
  joined: boolean
  authorizedFromMs: number
  authorizedUntilMs: number
}>
export type GalleryOpeningReadiness = Readonly<{
  approvalRef: string
  occurrenceKey: string
  roomId: string
  databaseRef: string
  deploymentId: string
  siteCommit: string
  workerVersion: string
  observedAtMs: number
  // Independent authorized, signed-in room readbacks, not invitations or
  // guessed accounts. Use opaque references and never return them to guests.
  moderator: Participant
  guests: readonly Participant[]
  capacity: {
    reservationRef: string
    occurrenceKey: string
    workerVersion: string
    reservedUntilMs: number
    withinExistingAllowance: boolean
    noAdditionalSpend: boolean
  }
}>
type Dependencies = BookingReaders & Readonly<{
  // Implement these readers using the approved protected operator record,
  // exact signed-in room/roster and already-authorized usage reservation.
  // The draft intentionally has no public endpoint or provider client.
  readApproval: () => Promise<Approval | null>
  readReadiness: (occurrence: Occurrence) => Promise<GalleryOpeningReadiness | null>
  worker: Parameters<typeof dispatchGalleryCloseLook>[1]['worker']
  now: () => number
}>

const reference = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value
const instant = (value: number) => Number.isSafeInteger(value) && value > 0
const APPROVAL_KEYS = [
  'approvalRef', 'databaseRef', 'deploymentId', 'siteCommit', 'workerVersion',
  'eventId', 'slug', 'venueRoomId', 'providerRoomId', 'doorsAtMs', 'startsAtMs', 'closesAtMs',
  'artworkSlug', 'displayPath', 'displaySha256', 'approvedVoiceId',
  'unattendedQuestionPolicy', 'unattendedModeratorSha256',
] as const

export function readyDuringGalleryEvent(approval: Approval, occurrence: Occurrence, evidence: GalleryOpeningReadiness | null, now: number) {
  if (!evidence || !instant(now) || !instant(evidence.observedAtMs) ||
      evidence.observedAtMs > now || now - evidence.observedAtMs > 30_000 ||
      evidence.observedAtMs < approval.doorsAtMs ||
      evidence.approvalRef !== approval.approvalRef || evidence.occurrenceKey !== occurrence.key ||
      evidence.roomId !== occurrence.room || evidence.databaseRef !== approval.databaseRef ||
      evidence.deploymentId !== approval.deploymentId || evidence.siteCommit !== approval.siteCommit ||
      evidence.workerVersion !== approval.workerVersion || now < occurrence.startsAtMs || now >= approval.closesAtMs) return false

  const capacity = evidence.capacity
  if (!capacity || !reference(capacity.reservationRef) || capacity.occurrenceKey !== occurrence.key ||
      capacity.workerVersion !== approval.workerVersion ||
      !instant(capacity.reservedUntilMs) || capacity.reservedUntilMs <= approval.closesAtMs ||
      capacity.withinExistingAllowance !== true || capacity.noAdditionalSpend !== true) return false

  const present = (p: Participant | undefined, role: Participant['role']) =>
    p && p.role === role && p.authenticated === true && p.joined === true &&
    reference(p.accountRef) && reference(p.sessionRef) &&
    p.occurrenceKey === occurrence.key && p.roomId === occurrence.room &&
    instant(p.authorizedFromMs) && instant(p.authorizedUntilMs) &&
    p.authorizedFromMs <= evidence.observedAtMs && p.authorizedUntilMs > approval.closesAtMs
  const moderator = evidence.moderator
  if (!present(moderator, 'moderator') || moderator.authorizedFromMs > approval.doorsAtMs ||
      !Array.isArray(evidence.guests)) return false
  if ((approval.unattendedQuestionPolicy!==undefined || approval.unattendedModeratorSha256!==undefined) &&
      (approval.unattendedQuestionPolicy!=='canonical-facts-v1' ||
      createHash('sha256').update(JSON.stringify([moderator.accountRef,moderator.sessionRef]),'utf8').digest('hex')!==approval.unattendedModeratorSha256)) return false
  const guests = evidence.guests.filter(p => present(p, 'guest') &&
    p.accountRef !== moderator.accountRef && p.sessionRef !== moderator.sessionRef)
  return guests.some(first => guests.some(second =>
    first.accountRef !== second.accountRef && first.sessionRef !== second.sessionRef))
}

export function readyToOpen(approval: Approval, occurrence: Occurrence, evidence: GalleryOpeningReadiness | null, now: number) {
  return closeLookState(occurrence.startsAtMs, now).phase === 'first-look' && readyDuringGalleryEvent(approval,occurrence,evidence,now)
}

// Compose the existing read-only booking, opening-window and durable
// dispatch adapters. Only a protected operator/cron entrypoint may call this
// function with actual trusted readers and a separately scoped DB client.
// This is not a live authorization mechanism until those readers are wired.
export async function runProtectedGalleryOpening(scope: Scope, deps: Dependencies) {
  try {
    const pinnedScope = { ...scope }
    // Refuse even a read of operator evidence if this is not the protected
    // lane. The booking resolver independently rejects the production DB.
    if (pinnedScope.environment !== 'preview' || pinnedScope.enabled !== true) return 'held' as const
    const read = await deps.readApproval()
    if (!read) return 'held' as const
    const approval = { ...read }
    const booking = await resolveProtectedGalleryCloseLookBooking(pinnedScope, approval, deps)
    const occurrence = booking && galleryVoiceOccurrence(booking)
    if (!booking || !occurrence) return 'held' as const
    const before = deps.now()
    if (closeLookState(occurrence.startsAtMs, before).phase !== 'first-look') return 'outside-opening' as const
    const evidence = await deps.readReadiness(occurrence)
    if (!readyToOpen(approval, occurrence, evidence, deps.now())) return 'held' as const

    // Snapshot the reservation before another asynchronous reader can mutate its object.
    const reservationRef = evidence!.capacity.reservationRef
    return await dispatchGalleryCloseLook(booking, {
      now: deps.now,
      ledger: galleryVoiceLedger(deps.db),
      worker: {
        async dispatch(target) {
          // Only the unique durable reservation winner reaches this final
          // gate. Check revocation/edits, roster departure and capacity again.
          const current = await deps.readApproval()
          if (!current || !APPROVAL_KEYS.every(key => current[key] === approval[key])) {
            throw Error('Gallery protected approval changed')
          }
          const currentBooking = await resolveProtectedGalleryCloseLookBooking(pinnedScope, { ...current }, deps)
          const currentOccurrence = currentBooking && galleryVoiceOccurrence(currentBooking)
          if (!currentOccurrence || currentOccurrence.key !== target.key || currentOccurrence.room !== target.room) {
            throw Error('Gallery protected booking changed')
          }
          const final = await deps.readReadiness(target)
          if (!readyToOpen(approval, target, final, deps.now()) ||
              final?.capacity.reservationRef !== reservationRef) {
            throw Error('Gallery protected opening no longer ready')
          }
          // No retry or alternative provider. The dispatch adapter owns the
          // receipt write and holds ambiguity for explicit reconciliation.
          return deps.worker.dispatch(target)
        },
      },
    })
  } catch {
    return 'held' as const
  }
}
