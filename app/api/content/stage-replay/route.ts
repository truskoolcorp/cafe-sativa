import { NextRequest, NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/content/auth'
import { verifiedMusicBytes } from '@/lib/content/music-release-server'
import { isExistingAhnikaArchive, publishStageReplay, readStageReplayApprovals, stageReplayDue, stageReplayMatches, stageReplayRow, STAGE_REPLAY_COLUMNS } from '@/lib/content/stage-replay'
import { assertStageAsAiredSource, prepareRecentStageAsAiredReceipt, readRecentStageAsAiredReceipts, readStageReplayEvent, scanRecentStageRecorderGaps } from '@/lib/content/stage-replay-server'
import { createAdminClient } from '@/lib/supabase/admin'
import { STALE_STAGE_WITHOUT_END_MS } from '@/lib/events/stage-join-window'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = { 'Cache-Control': 'private, no-store' }
const STALE_SAMPLE_LIMIT = 10

async function reconcileEndedStageEvents(db: ReturnType<typeof createAdminClient>, now: number) {
  const result = await db.from('events').update({ status: 'ended' })
    .eq('category', 'stage').in('status', ['scheduled', 'live'])
    .not('ends_at', 'is', null).lte('ends_at', new Date(now).toISOString()).lte('starts_at', new Date(now).toISOString()).select('id')
  if (result.error) throw Error('Stage event lifecycle reconciliation failed')
  return result.data?.length ?? 0
}

async function scanStaleStageSchedules(db: ReturnType<typeof createAdminClient>, now: number) {
  const result = await db.from('events').select('slug,starts_at').eq('category', 'stage').in('status', ['scheduled', 'live'])
    .is('ends_at', null).lte('starts_at', new Date(now - STALE_STAGE_WITHOUT_END_MS).toISOString())
    .order('starts_at', { ascending: true }).order('slug', { ascending: true }).limit(STALE_SAMPLE_LIMIT + 1)
  if (result.error || !Array.isArray(result.data)) throw Error('Stage stale event scan failed')
  // Names are only for staff-side runtime logs. API responses retain aggregate outcomes.
  const affected = result.data.slice(0, STALE_SAMPLE_LIMIT).flatMap(row =>
    typeof row.slug === 'string' && row.slug.length <= 120 && /^[a-z0-9-]+$/.exec(row.slug)?.[0] === row.slug &&
    typeof row.starts_at === 'string' && Number.isFinite(Date.parse(row.starts_at))
      ? [{ slug: row.slug, startsAt: new Date(row.starts_at).toISOString() }] : [])
  return { observed: result.data.length, affected, sampleCapped: result.data.length > STALE_SAMPLE_LIMIT }
}

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (process.env.VERCEL_ENV !== 'production') return NextResponse.json({ state: 'disabled' }, { headers })

  try {
    const now = Date.now()
    const db = createAdminClient()
    const outcomes: Record<string, number> = {}
    try {
      const reconciled = await reconcileEndedStageEvents(db, now)
      if (reconciled) outcomes.events_ended = reconciled
    } catch {
      outcomes.lifecycle_reconciliation_unavailable = 1
    }
    try {
      const stale = await scanStaleStageSchedules(db, now)
      if (stale.observed) {
        outcomes.stale_stage_schedule_detected = stale.observed
        console.warn('[stage-lifecycle] Elapsed Stage schedules have no end time; no status inferred', stale)
      }
    } catch {
      outcomes.lifecycle_stale_scan_unavailable = 1
    }
    const replayPublishing = process.env.CS_STAGE_REPLAY_PUBLISH_ENABLED === 'true'
    const asAiredPublishing = replayPublishing && process.env.CS_STAGE_AS_AIRED_REPLAY_ENABLED === 'true'
    // Recorder acceptance needs the read-only health check before either
    // archive publication switch is turned on.
    const checkRecorder = process.env.CS_STAGE_RECORDER_ENABLED === 'true' || asAiredPublishing
    let recorderHeld = false
    if (checkRecorder) {
      try {
        const gaps = await scanRecentStageRecorderGaps(db, now)
        if (gaps.missing) outcomes.as_aired_recorder_missing = gaps.missing
        if (gaps.invalid) outcomes.as_aired_recorder_invalid = gaps.invalid
        if (gaps.eventMismatch) outcomes.as_aired_recorder_event_mismatch = gaps.eventMismatch
        if (gaps.unavailable) outcomes.as_aired_recorder_gap_read_unavailable = gaps.unavailable
        if (gaps.capped) outcomes.as_aired_scan_capped = 1
        recorderHeld = Boolean(gaps.missing || gaps.invalid || gaps.eventMismatch || gaps.unavailable)
      } catch {
        outcomes.as_aired_recorder_gap_read_unavailable = 1
        recorderHeld = true
      }
    }
    if (checkRecorder && !asAiredPublishing && (recorderHeld || outcomes.as_aired_scan_capped)) {
      console.warn('[stage-recorder] prepublication receipt check needs attention', outcomes)
    }
    if (!replayPublishing) {
      const failed = Boolean(outcomes.lifecycle_reconciliation_unavailable || outcomes.lifecycle_stale_scan_unavailable)
      if (failed) console.warn('[stage-lifecycle] lifecycle check incomplete', outcomes)
      else if (outcomes.events_ended) console.info('[stage-lifecycle] events reconciled', outcomes)
      const state = failed ? 'unavailable' : recorderHeld ? 'recorder_held' : outcomes.as_aired_scan_capped ? 'recorder_partial' : 'replay_disabled'
      return NextResponse.json({ state, outcomes },
        { status: failed || recorderHeld ? 503 : 200, headers })
    }
    let legacy: ReturnType<typeof readStageReplayApprovals> = []
    try { legacy = readStageReplayApprovals(process.env.CS_STAGE_REPLAY_APPROVALS).filter(isExistingAhnikaArchive) }
    catch { outcomes.legacy_approval_unavailable = 1 }
    let asAired: typeof legacy = []
    if (asAiredPublishing) {
      try {
        const prepared = await prepareRecentStageAsAiredReceipt(db, now)
        if (prepared.prepared) outcomes.as_aired_prepared = prepared.prepared
        if (prepared.held) outcomes.as_aired_playback_held = prepared.held
        if (prepared.canceled) outcomes.as_aired_preparation_canceled = prepared.canceled
        if (prepared.capped) outcomes.as_aired_scan_capped = 1
      } catch { outcomes.as_aired_playback_unavailable = 1 }
      try {
        const receipts = await readRecentStageAsAiredReceipts(db)
        asAired = receipts.approvals
        if (receipts.invalid) outcomes.invalid_as_aired_receipt = receipts.invalid
        if (receipts.scanCapped) outcomes.as_aired_scan_capped = 1
      } catch { outcomes.as_aired_receipts_unavailable = 1 }
    }
    const due = [...legacy, ...asAired].filter(row => stageReplayDue(row, now)).sort((a, b) => a.releaseAt.localeCompare(b.releaseAt) || a.eventId.localeCompare(b.eventId))
    if (!due.length && !Object.keys(outcomes).length) return NextResponse.json({ state: 'no_due_approval' }, { headers })
    const heldOutcome = () => Object.keys(outcomes).some(key => !['registered', 'already_registered', 'event_canceled', 'as_aired_preparation_canceled', 'as_aired_scan_capped', 'as_aired_prepared', 'events_ended', 'stale_stage_schedule_detected'].includes(key))
    const offset = due.length ? Math.floor(now / (15 * 60 * 1000)) % due.length : 0
    const ordered = [...due.slice(offset), ...due.slice(0, offset)]
    let mediaAttempted = false
    for (const approval of ordered) {
      if (mediaAttempted) break
      let state: string
      try {
        state = await publishStageReplay(approval, now, {
          readEvent: id => readStageReplayEvent(db, id),
          readReplay: async id => {
            const result = await db.from('cs_vip_recordings').select(STAGE_REPLAY_COLUMNS).eq('id', id).maybeSingle()
            if (result.error) throw Error('Replay read failed')
            return result.data
          },
          verify: async asset => {
            mediaAttempted = true
            const source = isExistingAhnikaArchive(approval) ? null : await assertStageAsAiredSource(db, approval.eventId, now)
            if (source && !stageReplayMatches(source.approval, stageReplayRow(approval))) throw Error('Stage replay evidence no longer matches')
            const bytes = await verifiedMusicBytes(db, asset)
            if (source && bytes.length !== source.mediaBytes) throw Error('Stage replay size differs from production evidence')
          },
          insertMissing: async row => {
            const result = await db.from('cs_vip_recordings').upsert(row, { onConflict: 'id', ignoreDuplicates: true })
            if (result.error) throw Error('Replay registration failed')
          },
        })
      } catch {
        state = 'verification_or_storage_unavailable'
      }
      outcomes[state] = (outcomes[state] ?? 0) + 1
    }
    const held = heldOutcome()
    // The bounded batch can safely process individual due replays. A scan
    // cap nevertheless means the overall reconciliation was not complete.
    const partial = Boolean(outcomes.as_aired_scan_capped)
    if (held) console.warn('[stage-replay] due replay held', outcomes)
    else if (partial) console.warn('[stage-replay] replay check incomplete: scan limit reached', outcomes)
    else console.info('[stage-replay] replay check complete', outcomes)
    return NextResponse.json({ state: held ? 'held' : partial ? 'partial' : 'checked', outcomes }, { status: held ? 503 : 200, headers })
  } catch {
    console.error('[stage-replay] configuration or dependencies unavailable')
    return NextResponse.json({ state: 'unavailable' }, { status: 503, headers })
  }
}
