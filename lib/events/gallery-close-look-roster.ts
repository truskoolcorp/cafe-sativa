import type { RoomServiceClient } from 'livekit-server-sdk'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import type { GalleryOpeningReadiness } from './gallery-close-look-opening.ts'
import type { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'

type Approval = NonNullable<Parameters<typeof resolveProtectedGalleryCloseLookBooking>[1]>
type Admission = Readonly<{
  approvalRef: string
  occurrenceKey: string
  roomId: string
  providerIdentity: string
  providerSid: string
  accountRef: string
  sessionRef: string
  role: 'guest' | 'moderator'
  // Revalidate the existing signed-in session and room grant in the isolated
  // server store. A token, client attribute or historical admission is not proof.
  authenticated: boolean
  verifiedAtMs: number
  authorizedFromMs: number
  authorizedUntilMs: number
}>
type Capacity = GalleryOpeningReadiness['capacity']
// Supplied only by the protected worker-startup adapter after independent
// dispatch/job readback. A client-supplied tag or identity cannot exclude a participant.
export type GalleryJoiningWorker = Readonly<{ identity: string; sid: string; trackSid?: string }>
type Dependencies = Readonly<{
  // Construct with the separately authorized, exact isolated LiveKit project.
  // Only listParticipants is used: never create a room, mint a token or dispatch.
  roomService: Pick<RoomServiceClient, 'listParticipants'>
  readAdmissions: (room: string) => Promise<readonly Admission[] | null>
  readCapacity: (key: string) => Promise<Capacity | null>
  now: () => number
}>

const ref = (v: unknown): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v
const time = (v: number) => Number.isSafeInteger(v) && v > 0
const MAX_READ_MS = 30_000

// SDK room service ListParticipants returns a unique participant identity,
// server-assigned SID and state. ACTIVE = 2. See:
// https://docs.livekit.io/reference/other/roomservice-api/#participantinfo-state
// Role and sign-in never come from participant metadata or attributes.
export async function readProtectedGalleryRoomReadiness(
  booking: GalleryVoiceBooking, approval: Approval, deps: Dependencies, worker?: GalleryJoiningWorker,
): Promise<GalleryOpeningReadiness | null> {
  try {
    const a = { ...approval }
    const joinedWorker = worker && {...worker}
    if (joinedWorker && (!ref(joinedWorker.identity) || !ref(joinedWorker.sid) ||
        (joinedWorker.trackSid !== undefined && !ref(joinedWorker.trackSid)))) return null
    const run = galleryVoiceOccurrence(booking)
    if (!run || run.room !== a.providerRoomId || booking.eventId !== a.eventId ||
        run.startsAtMs !== a.startsAtMs || !ref(a.approvalRef)) return null
    const start = deps.now()
    if (!time(start) || start < a.doorsAtMs || start >= a.closesAtMs) return null

    const roster = async () => {
      const rows = await deps.roomService.listParticipants(run.room)
      if (!Array.isArray(rows) || rows.length < 3 || rows.length > 500) return null
      const ids = new Map<string, string>(), sids = new Set<string>()
      let seenWorker = false
      for (const p of rows) {
        // Unknown, connecting or unsubscribable participants do not authorize
        // a shared opening. Fail closed until a fresh complete roster exists.
        if (!p || p.state !== 2 || !ref(p.identity) || !ref(p.sid) || ids.has(p.identity) || sids.has(p.sid)) return null
        if (joinedWorker && p.identity === joinedWorker.identity) {
          // A provider-bound, newly joined host is not an audience member.
          // It must not already publish tracks, subscribe or send room data.
          if (seenWorker || p.sid !== joinedWorker.sid || p.permission?.canPublish !== true ||
              p.permission.canSubscribe !== false || p.permission.canPublishData !== false ||
              !Array.isArray(p.tracks)) return null
          if (joinedWorker.trackSid === undefined) {
            if (p.tracks.length !== 0) return null
          } else {
            // Provider-owned TrackInfo, not a worker-supplied label. Only the
            // exact unmuted shared microphone audio track can authorize speech.
            // See https://docs.livekit.io/reference/other/roomservice-api/#trackinfo
            const t = p.tracks[0]
            if (p.tracks.length !== 1 || !t || t.sid !== joinedWorker.trackSid || t.type !== 0 ||
                t.source !== 2 || t.name !== 'cafe-sativa-zaria-gallery-event' || t.muted !== false) return null
          }
          seenWorker = true; sids.add(p.sid); continue
        }
        if (p.permission?.canSubscribe !== true || p.permission.canPublish !== false ||
            p.permission.canPublishData !== false || !Array.isArray(p.tracks) || p.tracks.length !== 0) return null
        ids.set(p.identity, p.sid)
        sids.add(p.sid)
      }
      return joinedWorker && !seenWorker ? null : ids
    }
    const first = await roster()
    if (!first) return null
    const [admissions, allowance] = await Promise.all([
      deps.readAdmissions(run.room), deps.readCapacity(run.key),
    ])
    if (!Array.isArray(admissions) || !allowance || admissions.length > 500) return null
    // Snapshot all admission fields before another await or callback.
    const records = admissions.map(p => ({ ...p }))
    if (joinedWorker && records.some(p => p.providerIdentity === joinedWorker.identity || p.providerSid === joinedWorker.sid)) return null
    const capacity = { ...allowance }
    const final = await roster()
    const observed = deps.now()
    if (!final || !time(observed) || observed < start || observed - start > MAX_READ_MS ||
        observed >= a.closesAtMs || first.size !== final.size ||
        [...first].some(([id, sid]) => final.get(id) !== sid)) return null

    const accounts = new Set<string>(), sessions = new Set<string>(), consumed = new Set<string>()
    const admitted: GalleryOpeningReadiness['guests'][number][] = []
    for (const [identity, sid] of final) {
      const candidates = records.filter(p => p.providerIdentity === identity)
      if (candidates.length !== 1) return null
      const p = candidates[0]
      if (p.providerSid !== sid || p.approvalRef !== a.approvalRef || p.occurrenceKey !== run.key ||
          p.roomId !== run.room || p.authenticated !== true ||
          (p.role !== 'guest' && p.role !== 'moderator') ||
          !ref(p.accountRef) || !ref(p.sessionRef) || accounts.has(p.accountRef) ||
          sessions.has(p.sessionRef) || consumed.has(p.providerIdentity) ||
          !time(p.verifiedAtMs) || p.verifiedAtMs < start || p.verifiedAtMs > observed ||
          !time(p.authorizedFromMs) || !time(p.authorizedUntilMs) ||
          p.authorizedFromMs > start || p.authorizedUntilMs <= a.closesAtMs) return null
      accounts.add(p.accountRef)
      sessions.add(p.sessionRef)
      consumed.add(identity)
      admitted.push({ accountRef: p.accountRef, sessionRef: p.sessionRef,
        occurrenceKey: run.key, roomId: run.room, role: p.role,
        authenticated: true, joined: true, authorizedFromMs: p.authorizedFromMs,
        authorizedUntilMs: p.authorizedUntilMs })
    }
    const moderators = admitted.filter(p => p.role === 'moderator' && p.authorizedFromMs <= a.doorsAtMs)
    const guests = admitted.filter(p => p.role === 'guest')
    if (moderators.length !== 1 || admitted.filter(p => p.role === 'moderator').length !== 1 ||
        guests.length < 2 || !ref(capacity.reservationRef) ||
        capacity.occurrenceKey !== run.key || capacity.workerVersion !== a.workerVersion ||
        !time(capacity.reservedUntilMs) || capacity.reservedUntilMs <= a.closesAtMs ||
        capacity.withinExistingAllowance !== true || capacity.noAdditionalSpend !== true) return null
    // Oldest observation, not a refreshed timestamp after the reads completed.
    return { approvalRef: a.approvalRef, occurrenceKey: run.key, roomId: run.room,
      databaseRef: a.databaseRef, deploymentId: a.deploymentId, siteCommit: a.siteCommit,
      workerVersion: a.workerVersion, observedAtMs: start, moderator: moderators[0], guests, capacity }
  } catch {
    // Provider error/timeout or unavailable isolated store is not attendance.
    return null
  }
}
