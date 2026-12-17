import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import { CLOSE_LOOK_DURATION_MS } from './gallery-close-look.ts'

type ProtectedScope = Readonly<{
  environment: string
  enabled: boolean
  databaseUrl: string
  approvedDatabaseRef: string
  deploymentId: string
  siteCommit: string
  workerVersion: string
}>
type Approval = Readonly<{
  // Read from the authorized operator's protected rehearsal record, never
  // from a request body, a listing status, or the public event calendar.
  approvalRef: string
  databaseRef: string
  deploymentId: string
  siteCommit: string
  workerVersion: string
  eventId: string
  slug: string
  venueRoomId: string
  providerRoomId: string
  doorsAtMs: number
  startsAtMs: number
  closesAtMs: number
  artworkSlug: string
  displayPath: string
  displaySha256: string
  approvedVoiceId: string
  unattendedQuestionPolicy?: 'canonical-facts-v1'
  unattendedModeratorSha256?: string
}>
type DisplayReadback = Readonly<{
  slug: string
  path: string
  sha256: string
  siteCommit: string
  approvedForPublicDisplay: boolean
}>
type VoiceReadback = Readonly<{
  host: string
  voiceId: string
  model: string
  workerVersion: string
}>
type Dependencies = Readonly<{
  // The caller must construct this client using the matched isolated URL
  // and its separately authorized server-only credential. No public route.
  db: Pick<SupabaseClient, 'from'>
  readApprovedDisplay: () => Promise<DisplayReadback | null>
  readCanonicalVoice: () => Promise<VoiceReadback | null>
}>
const REF = /^[a-z0-9]{20}$/
const SHA = /^[a-f0-9]{64}$/
const COMMIT = /^[a-f0-9]{40}$/
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const nonempty = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value === value.trim()
const validInstant = (value: number) => Number.isSafeInteger(value) && value > 0

// No scheduled/live production rows can become rehearsal authority. The
// actual read is constrained to the approved draft ID; do not create the row,
// repair it, claim a ticket, open a room or provision credentials here.
export async function resolveProtectedGalleryCloseLookBooking(
  scope: ProtectedScope,
  approval: Approval | null,
  deps: Dependencies,
): Promise<GalleryVoiceBooking | null> {
  try {
    if (!approval || scope.environment !== 'preview' || scope.enabled !== true ||
        typeof scope.approvedDatabaseRef !== 'string' || scope.approvedDatabaseRef.length !== 20 || !REF.test(scope.approvedDatabaseRef) ||
        scope.approvedDatabaseRef === 'nwfxvhqbjtfvoopcadff' ||
        scope.databaseUrl !== `https://${scope.approvedDatabaseRef}.supabase.co` ||
        approval.databaseRef !== scope.approvedDatabaseRef ||
        !nonempty(scope.deploymentId) || approval.deploymentId !== scope.deploymentId ||
        typeof scope.siteCommit !== 'string' || scope.siteCommit.length !== 40 || !COMMIT.test(scope.siteCommit) ||
        approval.siteCommit !== scope.siteCommit ||
        !nonempty(scope.workerVersion) || approval.workerVersion !== scope.workerVersion ||
        !nonempty(approval.approvalRef)) return null

    // Snapshot this immutable binding before awaiting any independent reads.
    const a = { ...approval }
    if ((a.unattendedQuestionPolicy!==undefined || a.unattendedModeratorSha256!==undefined) &&
        (a.unattendedQuestionPolicy!=='canonical-facts-v1' ||
         typeof a.unattendedModeratorSha256!=='string' || !SHA.test(a.unattendedModeratorSha256))) return null
    const booking = { eventId: a.eventId, startsAtMs: a.startsAtMs, approved: true } as const
    const occurrence = galleryVoiceOccurrence(booking)
    if (!occurrence || occurrence.room !== a.providerRoomId ||
        !nonempty(a.venueRoomId) || !nonempty(a.slug) || !SLUG.test(a.slug) ||
        !nonempty(a.artworkSlug) || !SLUG.test(a.artworkSlug) ||
        a.displayPath !== `/gallery/${a.artworkSlug}-display.webp` ||
        typeof a.displaySha256 !== 'string' || a.displaySha256.length !== 64 || !SHA.test(a.displaySha256) ||
        !nonempty(a.approvedVoiceId) ||
        ![a.doorsAtMs, a.startsAtMs, a.closesAtMs].every(validInstant) ||
        a.doorsAtMs > a.startsAtMs || a.closesAtMs - a.startsAtMs !== CLOSE_LOOK_DURATION_MS) return null

    const matchesInstant = (value: unknown, ms: number) =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3}0{0,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      Date.parse(value) === ms
    const matchesEvent = async () => {
      const result = await deps.db.from('events')
        .select('id,slug,category,room_id,presenter_name,starts_at,ends_at,status,ticket_price_cents,zoom_join_url,recording_url')
        .eq('id', a.eventId).maybeSingle()
      const row = result.data
      return !result.error && row && row.id === a.eventId && row.slug === a.slug &&
        row.category === 'gallery' && row.room_id === a.venueRoomId &&
        row.presenter_name === 'Zaria Solenne' && row.status === 'draft' &&
        row.ticket_price_cents === 0 && row.zoom_join_url === null && row.recording_url === null &&
        matchesInstant(row.starts_at, a.startsAtMs) && matchesInstant(row.ends_at, a.closesAtMs)
    }
    if (!await matchesEvent()) return null

    const [display, voice] = await Promise.all([deps.readApprovedDisplay(), deps.readCanonicalVoice()])
    if (!display || display.slug !== a.artworkSlug || display.path !== a.displayPath ||
        display.sha256 !== a.displaySha256 || display.siteCommit !== a.siteCommit ||
        display.approvedForPublicDisplay !== true ||
        !voice || voice.host !== 'zaria' || voice.voiceId !== a.approvedVoiceId ||
        voice.model !== 'eleven_v4' || voice.workerVersion !== a.workerVersion) return null

    // Detect an edit or cancellation during the metadata reads. The actual
    // dispatch still requires its own final gate before a provider call.
    if (!await matchesEvent()) return null

    // This proves only the input binding. The caller must independently check
    // actual audience admission, moderator coverage, provider capacity and
    // signed-in hosted evidence. Never use it as publication authorization.
    return booking
  } catch {
    return null
  }
}
