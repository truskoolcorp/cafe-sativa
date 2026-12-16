import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import { CLOSE_LOOK_VOTE_OPTIONS, closeLookVoteRound } from './gallery-close-look.ts'

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const uuid = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 36 && UUID.test(value)
type Occurrence = NonNullable<ReturnType<typeof galleryVoiceOccurrence>>
type GuestAdmission = Readonly<{
  accountId: string
  occurrenceKey: string
  roomId: string
  role: 'guest'
  active: boolean
  admittedFromMs: number
  expiresAtMs: number
}>
type Dependencies = Readonly<{
  // Trusted server readers, never values from the audience request.
  // Verify the signed-in session, resolve the current approved booking, and
  // read current authorized, joined room participation independently.
  authenticate: () => Promise<{ accountId: string } | null>
  resolveBooking: () => Promise<GalleryVoiceBooking | null>
  readAdmission: (accountId: string, occurrence: Occurrence) => Promise<GuestAdmission | null>
  db: Pick<SupabaseClient, 'rpc'>
  now: () => number
}>
function validVote(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const fields = input as Record<string, unknown>
  if (Object.keys(fields).length !== 2 ||
      (fields.round !== 'first' && fields.round !== 'second') ||
      !CLOSE_LOOK_VOTE_OPTIONS.some(choice => choice === fields.choice)) return null
  return { round: fields.round, choice: fields.choice as typeof CLOSE_LOOK_VOTE_OPTIONS[number] }
}

// Caller provides only the two UI fields. Never accept an audience-provided
// account, event, room, timestamp, or approval bit.
export async function submitGalleryCloseLookGuestVote(input: unknown, deps: Dependencies) {
  const vote = validVote(input)
  if (!vote) return { status: 'invalid' } as const
  try {
    const session = await deps.authenticate()
    if (!session || !uuid(session.accountId)) return { status: 'denied' } as const
    const accountId = session.accountId.toLowerCase()
    const booking = await deps.resolveBooking()
    const occurrence = booking && galleryVoiceOccurrence(booking)
    if (!occurrence) return { status: 'unavailable' } as const
    if (closeLookVoteRound(occurrence.startsAtMs, deps.now()) !== vote.round) return { status: 'closed' } as const

    const admission = await deps.readAdmission(accountId, occurrence)
    const observedAt = deps.now()
    if (!admission || !uuid(admission.accountId) || admission.accountId.toLowerCase() !== accountId ||
        admission.occurrenceKey !== occurrence.key || admission.roomId !== occurrence.room ||
        admission.role !== 'guest' || admission.active !== true ||
        !Number.isSafeInteger(observedAt) || !Number.isSafeInteger(admission.admittedFromMs) ||
        !Number.isSafeInteger(admission.expiresAtMs) || observedAt < admission.admittedFromMs ||
        observedAt >= admission.expiresAtMs) return { status: 'denied' } as const
    if (closeLookVoteRound(occurrence.startsAtMs, observedAt) !== vote.round) return { status: 'closed' } as const

    // RPC applies its own clock/round gate after the occurrence lock. Timeout
    // is ambiguous: do not silently retry or invent acceptance.
    const { data, error } = await deps.db.rpc('cs_record_gallery_close_look_ballot', {
      p_occurrence_key: occurrence.key, p_guest_ref: accountId,
      p_expected_round: vote.round, p_choice: vote.choice,
    })
    if (error) return { status: 'unavailable' } as const
    if (data === 'accepted' || data === 'already-recorded' || data === 'conflict' ||
        data === 'closed' || data === 'invalid') return { status: data } as const
    return { status: 'unavailable' } as const
  } catch {
    return { status: 'unavailable' } as const
  }
}
