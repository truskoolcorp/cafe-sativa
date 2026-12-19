import { validStageProgramCta, type StageProgramCta } from './stage-program.ts'
import { stageTimedCueAt } from './stage-link-cue.ts'

type DestinationKind = 'artist' | 'music' | 'product'
type Window = Readonly<{ occurrenceId: string; kickoffMs: number; endMs: number }>
type TimedCard = Readonly<{
  id: string
  kind: DestinationKind
  label: string
  destination: string
  // The exact catalog artist, track or product/variant ID, not a display name.
  catalogId: string
  offsetMs: number
}>
type DestinationReceipt = Readonly<{
  occurrenceId: string
  cardId: string
  kind: DestinationKind
  catalogId: string
  destination: string
  state: 'verified' | 'held'
  checkedMs: number
  validUntilMs: number
  evidenceId: string
}>

const identifier = (value: string) => typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/.exec(value)?.[0] === value
const time = (ms: number) => Number.isSafeInteger(ms) && ms > 0

/**
 * Server-only projection from event configuration and trusted destination readback.
 * Never send the receipt list or unprojected cards to the guest. The caller still
 * owns media, room and occurrence authorization and a complete readback snapshot.
 * This does not perform URL fetches or authorize any replay cards.
 */
export function stageTimedDestinationForAudience(
  event: Window, card: TimedCard, receipts: readonly DestinationReceipt[], now: number,
) {
  if (!event || !card || !Array.isArray(receipts) || !time(now) ||
      !identifier(event.occurrenceId) || !identifier(card.id) || !identifier(card.catalogId) ||
      !['artist', 'music', 'product'].includes(card.kind)) return null
  const showAt = stageTimedCueAt(event.kickoffMs, event.endMs, card.offsetMs)
  // A fresh destination proof cannot extend the live performance window.
  // Replay and post-show commerce require their own authorization and timing.
  if (showAt === null || now < showAt || now >= event.endMs) return null

  // Select the latest observation for this exact card and occurrence before
  // testing the URL/status. An explicit hold or a changed destination must not
  // fall back to an older approval.
  let receipt: DestinationReceipt | undefined
  let tied = false
  for (const row of receipts) {
    // A malformed row has no trustworthy scope; do not silently discard a
    // potentially newer hold and continue with an older verified receipt.
    if (!row || !identifier(row.occurrenceId) || !identifier(row.cardId)) return null
    if (row.occurrenceId !== event.occurrenceId || row.cardId !== card.id) continue
    if (!time(row.checkedMs) || row.checkedMs > now) return null
    if (!receipt || row.checkedMs > receipt.checkedMs) {
      receipt = row
      tied = false
    } else if (row.checkedMs === receipt.checkedMs) tied = true
  }
  if (!receipt || tied || receipt.state !== 'verified' || receipt.kind !== card.kind || receipt.catalogId !== card.catalogId ||
      receipt.destination !== card.destination || !identifier(receipt.evidenceId) ||
      !time(receipt.validUntilMs) || receipt.validUntilMs <= now) return null
  const cta: StageProgramCta = { id: card.id, label: card.label, kind: card.kind,
    destination: card.destination, verification: 'verified', verificationEvidence: receipt.evidenceId }
  if (!validStageProgramCta(cta)) return null
  return { id: card.id, kind: card.kind, label: card.label, href: card.destination, showAt }
}
