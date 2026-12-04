import { createHash } from 'node:crypto'
import { readStageAsAiredApproval, readStageReplayApprovals, stageReplayDue, stageReplayWallClockNearRuntime } from './stage-replay'

export const STAGE_LOCKED_APPROVAL_PREFIX = 'locked-stage-approvals-v1'
export const STAGE_PRODUCTION_PLAYBACK_PREFIX = 'production-playback-v1'
export const MAX_STAGE_PLAYBACK_EVIDENCE_BYTES = 16_384

const opaque = /^[a-zA-Z0-9_-]{8,128}$/
const iso = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return NaN
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN
}
const record = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

function verifiedOrigin(origin: Record<string, unknown> | null, mediaBytes: number, from: number, to: number) {
  const at = iso(origin?.observedAt)
  if (!origin || origin.contentType !== 'video/mp4' || !(from <= at && at < to)) return false
  if (origin.status === 200) return origin.bytes === mediaBytes && origin.contentRange === undefined
  const match = typeof origin.contentRange === 'string' ? /^bytes (\d+)-(\d+)\/(\d+)$/.exec(origin.contentRange) : null
  if (origin.status !== 206 || !match) return false
  const [first, last, total] = match.slice(1).map(Number)
  return [first, last, total].every(Number.isSafeInteger) && first <= last && last < total && total === mediaBytes && origin.bytes === last - first + 1
}

// Both inputs are read from the private, server-only operator/recorder lanes.
// This reconciles actual observations; it cannot produce an observation from a schedule.
export function readStageProductionPlayback(rawApproval: string, rawEvidence: string, eventId: string, now: number) {
  if (Buffer.byteLength(rawApproval) > MAX_STAGE_PLAYBACK_EVIDENCE_BYTES || Buffer.byteLength(rawEvidence) > MAX_STAGE_PLAYBACK_EVIDENCE_BYTES) throw Error('Stage evidence too large')
  const [approval, extra] = readStageReplayApprovals(`[${rawApproval}]`)
  if (!approval || extra || approval.eventId !== eventId || approval.approvedAt > approval.startsAt) throw Error('Stage approval not locked')
  if (!Number.isFinite(now) || !(iso(approval.endsAt) <= now)) throw Error('Stage event window has not ended')
  const evidence = record(JSON.parse(rawEvidence))
  if (!evidence || evidence.version !== 1 || evidence.environment !== 'production' || evidence.state !== 'completed' || evidence.mode !== 'locked_premiere_master' ||
      evidence.eventId !== eventId || evidence.eventSlug !== approval.eventSlug || evidence.servedMasterSha256 !== approval.sha256 ||
      typeof evidence.deploymentId !== 'string' || !/^dpl_[A-Za-z0-9]+$/.test(evidence.deploymentId) || evidence.rundownRef !== approval.coverage.runOfShowRef ||
      typeof evidence.mediaBytes !== 'number' || !Number.isSafeInteger(evidence.mediaBytes) || evidence.mediaBytes < 1 || evidence.mediaBytes > 50 * 1024 * 1024 ||
      !Array.isArray(evidence.sessions) || evidence.sessions.length < 2 || evidence.sessions.length > 32) throw Error('Invalid production Stage evidence')

  const started = iso(evidence.startedAt), ended = iso(evidence.endedAt)
  const runtime = approval.coverage.runtimeMs
  if (!(iso(approval.startsAt) <= started && ended <= iso(approval.endsAt) && ended <= now && stageReplayWallClockNearRuntime(ended - started, runtime)) ||
      !verifiedOrigin(record(evidence.origin), evidence.mediaBytes, started, ended)) throw Error('Incomplete Stage delivery')

  const seenSessions = new Set<string>()
  const completeViewers = new Set<string>()
  for (const raw of evidence.sessions) {
    const s = record(raw)
    if (!s || typeof s.sessionRef !== 'string' || !opaque.test(s.sessionRef) || seenSessions.has(s.sessionRef) ||
        s.deploymentId !== evidence.deploymentId || s.mediaSha256 !== approval.sha256) throw Error('Conflicting Stage viewer evidence')
    seenSessions.add(s.sessionRef)
    if (s.outcome !== 'completed') continue
    const first = iso(s.firstFrameAt), last = iso(s.endedAt), observed = iso(s.observedAt)
    if (s.signedIn !== true || typeof s.viewerRef !== 'string' || !opaque.test(s.viewerRef) ||
        s.audioConfirmed !== true || s.endedConfirmed !== true ||
        !(started <= first && last <= ended && stageReplayWallClockNearRuntime(last - first, runtime) && last <= observed && observed <= now) ||
        !(Array.isArray(s.playedRangesMs) && s.playedRangesMs.length === 1 && Array.isArray(s.playedRangesMs[0]) &&
          s.playedRangesMs[0].length === 2 && s.playedRangesMs[0][0] === 0 && s.playedRangesMs[0][1] === runtime)) throw Error('Incomplete Stage viewer playback')
    completeViewers.add(s.viewerRef)
  }
  if (completeViewers.size < 2) throw Error('Two independent Stage viewers required')

  const { eventSlug, title, description, startsAt, endsAt, releaseAt, approvedAt, approvalRef, rightsRef, qaRef, sha256, coverage } = approval
  const { introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs, runOfShowRef } = coverage
  const raw = JSON.stringify({
    version: 1,
    approval: { eventId, eventSlug, title, description, startsAt, endsAt, releaseAt, approvedAt, approvalRef, rightsRef, qaRef, sha256,
      coverage: { introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs, runOfShowRef } },
    production: {
      environment: evidence.environment, mode: evidence.mode, state: evidence.state,
      approvedMasterSha256: sha256, servedMasterSha256: evidence.servedMasterSha256,
      sourceReceiptRef: `playback:${createHash('sha256').update(rawEvidence).digest('hex')}`,
      rundownRef: evidence.rundownRef, startedAt: evidence.startedAt, endedAt: evidence.endedAt, timeline: evidence.timeline,
    },
  })
  const canonical = readStageAsAiredApproval(raw, eventId)
  // Do not copy optional provider fields, signed URLs, or viewer identifiers to the archive receipt.
  const out = JSON.parse(raw)
  out.production.timeline = out.production.timeline.map(({ kind, startMs, endMs, source }: Record<string, unknown>) => ({ kind, startMs, endMs, source }))
  return { approval: canonical, receipt: JSON.stringify(out), mediaBytes: evidence.mediaBytes }
}

export function makeStageAsAiredReceipt(rawApproval: string, rawEvidence: string, eventId: string, now: number) {
  const validated = readStageProductionPlayback(rawApproval, rawEvidence, eventId, now)
  if (!stageReplayDue(validated.approval, now)) throw Error('Stage replay release is not due')
  return validated
}
