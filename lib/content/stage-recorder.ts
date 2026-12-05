import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export const STAGE_RECORDER_ORIGIN = 'https://www.cafe-sativa.com'
export const STAGE_RECORDER_PATH = '/api/content/stage-recorder'
export const MAX_STAGE_RECORDER_REQUEST_BYTES = 20_480
export const stageRecorderId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const deployment = /^dpl_[a-zA-Z0-9]+$/
const opaqueDigest = /^[a-f0-9]{64}$/
type Row = Record<string, unknown>
const asRow = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null

// A comparison value, not authorization. Keep internal references and the
// rundown itself out of the witness response.
export function stageRecorderPlanDigest(plan: {
  eventId: string; eventSlug: string; sha256: string; releaseAt: string;
  coverage: { introEndsMs: number; performanceStartsMs: number; performanceEndsMs: number; runtimeMs: number; runOfShowRef: string };
}) {
  const { eventId, eventSlug, sha256, releaseAt, coverage } = plan
  const { introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs, runOfShowRef } = coverage
  return createHash('sha256').update(JSON.stringify(['stage-recorder-plan:v1', eventId, eventSlug, sha256, releaseAt,
    introEndsMs, performanceStartsMs, performanceEndsMs, runtimeMs, runOfShowRef])).digest('hex')
}

function mac(key: string, ...parts: (string | number)[]) {
  return createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex')
}

export function recorderConfiguration(environment: Record<string, string | undefined>) {
  const { VERCEL_ENV, VERCEL_DEPLOYMENT_ID, CS_STAGE_RECORDER_ENABLED, CS_STAGE_RECORDER_KEY } = environment
  if (VERCEL_ENV !== 'production' || CS_STAGE_RECORDER_ENABLED !== 'true' || !VERCEL_DEPLOYMENT_ID || !deployment.test(VERCEL_DEPLOYMENT_ID) ||
      !CS_STAGE_RECORDER_KEY || CS_STAGE_RECORDER_KEY.length < 32) return null
  return { deploymentId: VERCEL_DEPLOYMENT_ID, key: CS_STAGE_RECORDER_KEY }
}

export function issueStageWitness(key: string, eventId: string, deploymentId: string, uid: string, issuedAt: number) {
  const viewerRef = mac(key, 'stage-viewer:v1', eventId, uid)
  return { viewerRef, issuedAt, proof: mac(key, 'stage-witness:v1', eventId, deploymentId, viewerRef, issuedAt) }
}

// Only known fields from the trusted recorder enter storage. The witness
// signatures are checked here, and are not persisted with the source record.
export function validateStageRecorderSubmission(input: unknown, key: string, currentDeployment: string, now: number) {
  const envelope = asRow(input)
  const report = asRow(envelope?.report)
  if (!report || typeof report.eventId !== 'string' || !stageRecorderId.test(report.eventId) || report.deploymentId !== currentDeployment ||
      !Array.isArray(report.sessions) || report.sessions.length !== 2 || !Array.isArray(envelope?.witnesses) || envelope.witnesses.length !== 2 ||
      !Array.isArray(report.timeline) || report.timeline.length < 3 || report.timeline.length > 4) throw Error('Invalid recorder submission')
  const witnesses = envelope.witnesses
  const seen = new Set<string>()
  const sessions = report.sessions.map(value => {
    const s = asRow(value)
    if (!s || s.signedIn !== true || s.outcome !== 'completed' || typeof s.viewerRef !== 'string' || !opaqueDigest.test(s.viewerRef) || seen.has(s.viewerRef)) throw Error('Distinct authenticated witnesses required')
    const entry = witnesses.map(asRow).find(w => w?.viewerRef === s.viewerRef)
    const first = typeof s.firstFrameAt === 'string' ? Date.parse(s.firstFrameAt) : NaN
    if (!entry || typeof entry.issuedAt !== 'number' || !Number.isSafeInteger(entry.issuedAt) ||
        !(entry.issuedAt <= first && first - entry.issuedAt <= 5 * 60_000 && first <= now) ||
        !(now - entry.issuedAt <= 24 * 60 * 60_000) || typeof entry.proof !== 'string' || !opaqueDigest.test(entry.proof)) throw Error('Invalid witness binding')
    const signed = mac(key, 'stage-witness:v1', report.eventId as string, currentDeployment, s.viewerRef, entry.issuedAt)
    if (!timingSafeEqual(Buffer.from(signed, 'hex'), Buffer.from(entry.proof, 'hex'))) throw Error('Invalid witness authentication')
    seen.add(s.viewerRef)
    const { sessionRef, viewerRef, signedIn, outcome, deploymentId, mediaSha256, firstFrameAt, endedAt, observedAt, audioConfirmed, endedConfirmed, playedRangesMs } = s
    return { sessionRef, viewerRef, signedIn, outcome, deploymentId, mediaSha256, firstFrameAt, endedAt, observedAt, audioConfirmed, endedConfirmed, playedRangesMs }
  })
  const origin = asRow(report.origin)
  if (!origin) throw Error('Missing recorder origin')
  const { observedAt, contentType, status, bytes, contentRange } = origin
  const timeline = report.timeline.map(value => {
    const segment = asRow(value)
    if (!segment) throw Error('Invalid recorder timeline')
    const { kind, startMs, endMs, source } = segment
    return { kind, startMs, endMs, source }
  })
  const { version, environment, state, mode, eventId, eventSlug, deploymentId, servedMasterSha256, mediaBytes, startedAt, endedAt, rundownRef } = report
  const evidence = JSON.stringify({ version, environment, state, mode, eventId, eventSlug, deploymentId, servedMasterSha256, mediaBytes, startedAt, endedAt, rundownRef,
    timeline, sessions, origin: { observedAt, contentType, status, bytes, contentRange } })
  return { eventId: report.eventId, evidence }
}
