import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import { CLOSE_LOOK_VOTE_OPTIONS, closeLookState, closeLookVoteRound } from './gallery-close-look.ts'

type Round = 'first' | 'second'
type Choice = typeof CLOSE_LOOK_VOTE_OPTIONS[number]
type Ballot = Readonly<{ guestRef: string; round: Round; choice: Choice; acceptedAtMs: number }>
type Snapshot = Readonly<{ occurrenceKey: string; sealedAtMs: number; ballots: readonly Ballot[] }>
type Counts = Record<Choice, number>

// Feed only a complete snapshot from the authorized ballot store. This never
// accepts client-supplied identities/times or turns a failed read into silence.
// Export aggregate counts only: Zaria does not need account-level ballots.
export function closeLookHostTally(booking: GalleryVoiceBooking, nowMs: number, snapshot?: Snapshot | null) {
  const occurrence = galleryVoiceOccurrence(booking)
  if (!occurrence) return { status: 'withheld' } as const
  const nowPhase = closeLookState(occurrence.startsAtMs, nowMs).phase
  if (nowPhase !== 'questions' && nowPhase !== 'close') return { status: 'withheld' } as const
  const sealedPhase = snapshot && closeLookState(occurrence.startsAtMs, snapshot.sealedAtMs).phase
  if (!snapshot || snapshot.occurrenceKey !== occurrence.key || snapshot.sealedAtMs > nowMs ||
      (sealedPhase !== 'questions' && sealedPhase !== 'close')) return { status: 'unavailable' } as const

  const empty = (): Counts => ({ saxophone: 0, sunset: 0, 'something-else': 0 })
  const counts = { first: empty(), second: empty() }
  const ballots = { first: new Map<string, Ballot>(), second: new Map<string, Ballot>() }
  for (const ballot of snapshot.ballots) {
    if (typeof ballot.guestRef !== 'string' || !ballot.guestRef.trim() || ballot.guestRef !== ballot.guestRef.trim() ||
        (ballot.round !== 'first' && ballot.round !== 'second') || !CLOSE_LOOK_VOTE_OPTIONS.includes(ballot.choice) ||
        closeLookVoteRound(occurrence.startsAtMs, ballot.acceptedAtMs) !== ballot.round) return { status: 'unavailable' } as const
    const seen = ballots[ballot.round].get(ballot.guestRef)
    if (seen) {
      if (seen.choice !== ballot.choice || seen.acceptedAtMs !== ballot.acceptedAtMs) return { status: 'unavailable' } as const
      continue
    }
    ballots[ballot.round].set(ballot.guestRef, ballot)
    counts[ballot.round][ballot.choice]++
  }
  if (!ballots.first.size || !ballots.second.size) return { status: 'no-comparison' } as const
  return { status: 'ready', counts } as const
}
