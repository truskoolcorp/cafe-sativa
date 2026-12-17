// Draft coordinator only. The route adapter must supply an authoritative
// eligible booking, a shared durable reservation and the scoped voice worker.
export type GalleryVoiceBooking = Readonly<{ eventId: string; startsAtMs: number; approved: boolean }>
type Occurrence = Readonly<{ key: string; room: string; startsAtMs: number }>
type Reservation = 'acquired' | 'pending' | 'submitted'
type Ledger = {
  // Atomic insert-if-absent per occurrence, never reclaimed on timeout.
  reserve: (occurrence: Occurrence) => Promise<Reservation>
  recordSubmitted: (occurrence: Occurrence, receiptId: string) => Promise<void>
}
type Worker = { dispatch: (occurrence: Occurrence) => Promise<{ receiptId: string }> }
const OPEN_CUE_MS = 120_000
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i

// Match the isolated worker's intentionally narrower naming policy. A named
// deployment of the existing private concierge is not the Gallery worker.
export const GALLERY_QA_AGENT_NAME='cafe-sativa-zaria-gallery-qa'
export function isGalleryQAWorkerTarget(agent:unknown,deployment:unknown):deployment is string {
  return agent===GALLERY_QA_AGENT_NAME&&typeof deployment==='string'&&deployment!=='production'&&
    /^[a-z0-9](?:[a-z0-9-]{0,20}[a-z0-9])?$/.test(deployment)
}

export function galleryVoiceOccurrence(booking: GalleryVoiceBooking): Occurrence | null {
  if (booking.approved !== true || typeof booking.eventId !== 'string' || booking.eventId.length !== 36 ||
      !UUID.test(booking.eventId) || !Number.isSafeInteger(booking.startsAtMs) || booking.startsAtMs <= 0 ||
      !Number.isSafeInteger(booking.startsAtMs + OPEN_CUE_MS)) return null
  const key = `${booking.eventId.toLowerCase()}-${booking.startsAtMs}`
  return { key, room: `cs-gallery-close-look-${key}`, startsAtMs: booking.startsAtMs }
}

export async function dispatchGalleryCloseLook(
  booking: GalleryVoiceBooking,
  { now, ledger, worker }: { now: () => number; ledger: Ledger; worker: Worker },
) {
  const occurrence = galleryVoiceOccurrence(booking)
  if (!occurrence) return 'held' as const
  const duringOpening = () => {
    const time = now()
    return Number.isSafeInteger(time) && time >= occurrence.startsAtMs && time < occurrence.startsAtMs + OPEN_CUE_MS
  }
  if (!duringOpening()) return 'outside-opening' as const

  // If a provider call or even its receipt write times out, never assume that
  // it failed. Leave the reservation intact for explicit reconciliation.
  try {
    const reserved = await ledger.reserve(occurrence)
    if (reserved === 'submitted') return 'already-submitted' as const
    if (reserved !== 'acquired' || !duringOpening()) return 'reconcile' as const
    const result = await worker.dispatch(occurrence)
    if (typeof result?.receiptId !== 'string' || !result.receiptId.trim()) return 'reconcile' as const
    await ledger.recordSubmitted(occurrence, result.receiptId)
    return 'submitted' as const // Not a joined worker or audible playback receipt.
  } catch {
    return 'reconcile' as const
  }
}
