import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import { CLOSE_LOOK_VOTE_OPTIONS, closeLookState } from './gallery-close-look.ts'

type Choice = typeof CLOSE_LOOK_VOTE_OPTIONS[number]
type Counts = Record<Choice, number>
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const tallyPhase = (start: number, now: number) => {
  const phase = closeLookState(start, now).phase
  return phase === 'questions' || phase === 'close'
}
function checkedCounts(value: unknown): Counts | null {
  if (!isRecord(value) || Object.keys(value).length !== CLOSE_LOOK_VOTE_OPTIONS.length) return null
  const result: Counts = { saxophone: 0, sunset: 0, 'something-else': 0 }
  for (const choice of CLOSE_LOOK_VOTE_OPTIONS) {
    const n = value[choice]
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null
    result[choice] = n
  }
  return result
}

// Private server adapter only. Caller must verify current host/room scope and
// authoritative approved booking. No client RPC or raw ballot data in context.
export async function readGalleryCloseLookHostTally(
  db: Pick<SupabaseClient, 'rpc'>,
  booking: GalleryVoiceBooking,
  now: () => number,
) {
  const occurrence = galleryVoiceOccurrence(booking)
  if (!occurrence || !tallyPhase(occurrence.startsAtMs, now())) return { status: 'withheld' } as const
  try {
    const { data, error } = await db.rpc('cs_seal_gallery_close_look_ballots', { p_occurrence_key: occurrence.key })
    const receivedAt = now()
    if (!tallyPhase(occurrence.startsAtMs, receivedAt)) return { status: 'withheld' } as const
    if (error || !isRecord(data) || data.occurrenceKey !== occurrence.key ||
        typeof data.sealedAtMs !== 'number' || !tallyPhase(occurrence.startsAtMs, data.sealedAtMs) ||
        data.sealedAtMs > receivedAt || !isRecord(data.counts) || Object.keys(data.counts).length !== 2) {
      return { status: 'unavailable' } as const
    }
    const first = checkedCounts(data.counts.first)
    const second = checkedCounts(data.counts.second)
    if (!first || !second) return { status: 'unavailable' } as const
    if (!Object.values(first).some(n => n > 0) || !Object.values(second).some(n => n > 0)) {
      return { status: 'no-comparison' } as const
    }
    // Reconstruct only the vetted six counts. Never pass through RPC metadata.
    return { status: 'ready', counts: { first, second } } as const
  } catch {
    return { status: 'unavailable' } as const
  }
}
