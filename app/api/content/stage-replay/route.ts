import { NextRequest, NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/content/auth'
import { verifiedMusicBytes } from '@/lib/content/music-release-server'
import { isExistingAhnikaArchive, publishStageReplay, readStageReplayApprovals, stageReplayDue, STAGE_REPLAY_COLUMNS } from '@/lib/content/stage-replay'
import { readRecentStageAsAiredReceipts, readStageReplayEvent } from '@/lib/content/stage-replay-server'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  if (!cronAuthorized(req.headers.get('authorization'))) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers })
  if (process.env.CS_STAGE_REPLAY_PUBLISH_ENABLED !== 'true') return NextResponse.json({ state: 'disabled' }, { headers })

  try {
    const now = Date.now()
    const db = createAdminClient()
    const outcomes: Record<string, number> = {}
    let legacy: ReturnType<typeof readStageReplayApprovals> = []
    try { legacy = readStageReplayApprovals(process.env.CS_STAGE_REPLAY_APPROVALS).filter(isExistingAhnikaArchive) }
    catch { outcomes.legacy_approval_unavailable = 1 }
    let asAired: typeof legacy = []
    if (process.env.CS_STAGE_AS_AIRED_REPLAY_ENABLED === 'true') {
      try {
        const receipts = await readRecentStageAsAiredReceipts(db)
        asAired = receipts.approvals
        if (receipts.invalid) outcomes.invalid_as_aired_receipt = receipts.invalid
        if (receipts.scanCapped) outcomes.as_aired_scan_capped = 1
      } catch { outcomes.as_aired_receipts_unavailable = 1 }
    }
    const due = [...legacy, ...asAired].filter(row => stageReplayDue(row, now)).sort((a, b) => a.releaseAt.localeCompare(b.releaseAt) || a.eventId.localeCompare(b.eventId))
    if (!due.length && !Object.keys(outcomes).length) return NextResponse.json({ state: 'no_due_approval' }, { headers })
    const heldOutcome = () => Object.keys(outcomes).some(key => !['registered', 'already_registered', 'as_aired_scan_capped'].includes(key))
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
            await verifiedMusicBytes(db, asset)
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
    if (held) console.warn('[stage-replay] due replay held', outcomes)
    else console.info('[stage-replay] replay check complete', outcomes)
    return NextResponse.json({ state: held ? 'held' : 'checked', outcomes }, { status: held ? 503 : 200, headers })
  } catch {
    console.error('[stage-replay] configuration or dependencies unavailable')
    return NextResponse.json({ state: 'unavailable' }, { status: 503, headers })
  }
}
