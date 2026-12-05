import { NextResponse } from 'next/server'
import { isContentAdmin } from '@/lib/content/auth'
import { verifiedMusicBytes } from '@/lib/content/music-release-server'
import { issueStageWitness, MAX_STAGE_RECORDER_REQUEST_BYTES, recorderConfiguration, stageRecorderId, stageRecorderPlanDigest, STAGE_RECORDER_ORIGIN, validateStageRecorderSubmission } from '@/lib/content/stage-recorder'
import { readLockedStageRecorderApproval, storeStageRecorderReport } from '@/lib/content/stage-replay-server'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = { 'Cache-Control': 'private, no-store' }
const json = (state: string, status = 200) => NextResponse.json({ state }, { status, headers })

async function boundedRecorderJson(request: Request) {
  if (!request.body || Number(request.headers.get('content-length')) > MAX_STAGE_RECORDER_REQUEST_BYTES) throw Error('Recorder body too large')
  const reader = request.body.getReader(), chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_STAGE_RECORDER_REQUEST_BYTES) { await reader.cancel(); throw Error('Recorder body too large') }
      chunks.push(value)
    }
  } finally { reader.releaseLock() }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, total))) as unknown
}

// Only an existing signed-in attendee on the actual locked Stage event can
// receive a witness handle. It identifies neither the account nor its email.
export async function GET(request: Request) {
  const config = recorderConfiguration(process.env), url = new URL(request.url)
  if (!config || url.origin !== STAGE_RECORDER_ORIGIN) return json('unavailable', 404)
  const id = url.searchParams.get('eventId')
  if (!id || !stageRecorderId.test(id)) return json('invalid_event', 400)
  try {
    const client = createClient()
    const { data: { user }, error } = await client.auth.getUser()
    if (error || !user || user.is_anonymous) return json('sign_in_required', 401)
    const { data: event } = await client.from('my_events_v').select('id,slug,category,status,starts_at,ends_at,access').eq('id', id).maybeSingle()
    if (!event || event.category !== 'stage' || !['scheduled', 'live'].includes(event.status) || !['free', 'ticketed', 'tier_included'].includes(event.access)) return json('unavailable', 404)
    const now = Date.now(), start = Date.parse(event.starts_at), end = Date.parse(event.ends_at)
    if (!(start - 4 * 60_000 <= now && now < end)) return json('unavailable', 404)
    const { approval } = await readLockedStageRecorderApproval(createAdminClient(), id)
    if (approval.eventSlug !== event.slug || Date.parse(approval.startsAt) !== start || Date.parse(approval.endsAt) !== end) return json('unavailable', 404)
    if (approval.coverage.performanceStartsMs <= approval.coverage.introEndsMs ||
        approval.coverage.runtimeMs > end - start) return json('unavailable', 404)
    const witness = issueStageWitness(config.key, id, config.deploymentId, user.id, now)
    return NextResponse.json({ eventId: id, deploymentId: config.deploymentId, mediaSha256: approval.sha256,
      planDigest: stageRecorderPlanDigest(approval), witness }, { headers })
  } catch { return json('unavailable', 404) }
}

// A content admin operates the recorder and vouches for actual audio and
// the approved rundown. A viewer (including a witness) cannot save a source.
export async function POST(request: Request) {
  const config = recorderConfiguration(process.env)
  if (!config || new URL(request.url).origin !== STAGE_RECORDER_ORIGIN) return json('unavailable', 404)
  if (request.headers.get('origin') !== STAGE_RECORDER_ORIGIN || request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json('forbidden', 403)
  if (!await isContentAdmin()) return json('forbidden', 403)
  try {
    const now = Date.now()
    const { eventId, evidence } = validateStageRecorderSubmission(await boundedRecorderJson(request), config.key, config.deploymentId, now)
    const db = createAdminClient()
    const state = await storeStageRecorderReport(db, eventId, evidence, now, asset => verifiedMusicBytes(db, asset))
    return json(state, state === 'recorded' ? 201 : 200)
  } catch { return json('held_for_review', 409) }
}
