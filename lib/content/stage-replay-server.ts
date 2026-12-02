import 'server-only'
import { ahnikaLegacyReplayEnd } from '@/lib/events/ahnika-premiere-window'
import type { createAdminClient } from '@/lib/supabase/admin'
import { MAX_STAGE_AS_AIRED_BYTES, readStageAsAiredApproval, STAGE_AS_AIRED_PREFIX, STAGE_REPLAY_BUCKET, type StageReplayApproval } from '@/lib/content/stage-replay'

type Admin = ReturnType<typeof createAdminClient>
const receiptName = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.json$/
const scanLimit = 25

async function privateReceiptStorage(db: Admin) {
  const { data: bucket, error } = await db.storage.getBucket(STAGE_REPLAY_BUCKET)
  if (error || !bucket || bucket.public) throw Error('Stage receipt storage unavailable')
  return db.storage.from(STAGE_REPLAY_BUCKET)
}

type ReceiptStorage = Awaited<ReturnType<typeof privateReceiptStorage>>

async function downloadReceipt(storage: ReceiptStorage, entry: { name: string; id: string | null; metadata: { size?: unknown } | null }) {
  const eventId = receiptName.exec(entry.name)?.[1]
  const bytes = entry.metadata?.size
  if (!eventId || !entry.id || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > MAX_STAGE_AS_AIRED_BYTES) throw Error('Invalid Stage receipt object')
  const { data, error } = await storage.download(`${STAGE_AS_AIRED_PREFIX}/${entry.name}`)
  if (error || !data || data.size !== bytes) throw Error('Stage receipt download failed')
  return readStageAsAiredApproval(await data.text(), eventId)
}

export async function readStageAsAiredReceipts(db: Admin, ids: string[]) {
  const found: StageReplayApproval[] = []
  if (!ids.length) return found
  const storage = await privateReceiptStorage(db)
  for (let offset = 0; offset < ids.length; offset += 6) {
    await Promise.all(ids.slice(offset, offset + 6).map(async id => {
      const name = `${id}.json`
      if (!receiptName.test(name)) return
      try {
        const { data, error } = await storage.list(STAGE_AS_AIRED_PREFIX, { search: name, limit: 10 })
        const entry = data?.find(item => item.name === name)
        if (!error && entry) found.push(await downloadReceipt(storage, entry))
      } catch { /* Missing or invalid evidence never grants visibility. */ }
    }))
  }
  return found
}

export async function readRecentStageAsAiredReceipts(db: Admin) {
  const storage = await privateReceiptStorage(db)
  const { data, error } = await storage.list(STAGE_AS_AIRED_PREFIX, { limit: scanLimit + 1, sortBy: { column: 'created_at', order: 'desc' } })
  if (error || !data) throw Error('Stage receipt scan failed')
  const approvals: StageReplayApproval[] = []
  let invalid = 0
  for (let offset = 0; offset < Math.min(scanLimit, data.length); offset += 5) {
    await Promise.all(data.slice(offset, Math.min(offset + 5, scanLimit)).map(async entry => {
      try { approvals.push(await downloadReceipt(storage, entry)) } catch { invalid++ }
    }))
  }
  return { approvals, invalid, scanCapped: data.length > scanLimit }
}

export async function readStageReplayEvent(db: Admin, id: string) {
  const { data: event, error } = await db.from('events')
    .select('id,slug,category,status,starts_at,ends_at,presenter_name,ticket_price_cents').eq('id', id).maybeSingle()
  if (error) throw Error('Stage replay event could not be read')
  // The original premiere stores its end in its canonical show schedule.
  // Never infer an end for other programs or substitute it for a stored end.
  const legacyEnd = ahnikaLegacyReplayEnd(event)
  if (event && legacyEnd) return { ...event, ends_at: legacyEnd }
  return event
}
