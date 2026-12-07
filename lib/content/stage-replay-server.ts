import 'server-only'
import { ahnikaLegacyReplayEnd } from '@/lib/events/ahnika-premiere-window'
import type { createAdminClient } from '@/lib/supabase/admin'
import { isExistingAhnikaArchive, MAX_STAGE_AS_AIRED_BYTES, readStageAsAiredApproval, readStageReplayApprovals, stageReplayDue, stageReplayEventCanceled, stageReplayEventMatches, stageReplayAsset, STAGE_AS_AIRED_PREFIX, STAGE_REPLAY_BUCKET, type StageReplayApproval } from '@/lib/content/stage-replay'
import { makeStageAsAiredReceipt, readStageProductionPlayback, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES, STAGE_LOCKED_APPROVAL_PREFIX, STAGE_PRODUCTION_PLAYBACK_PREFIX } from '@/lib/content/stage-replay-evidence'

type Admin = ReturnType<typeof createAdminClient>
const receiptName = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.json$/
const scanLimit = 25
const recorderGapScanLimit = 10
const recorderDeliveryGraceMs = 30 * 60_000

async function privateReceiptStorage(db: Admin) {
  const { data: bucket, error } = await db.storage.getBucket(STAGE_REPLAY_BUCKET)
  if (error || !bucket || bucket.public) throw Error('Stage receipt storage unavailable')
  return db.storage.from(STAGE_REPLAY_BUCKET)
}

type ReceiptStorage = Awaited<ReturnType<typeof privateReceiptStorage>>
type ReceiptEntry = { name: string; id: string | null; metadata: { size?: unknown } | null }
type LockEntry = ReceiptEntry & { created_at?: string | null; updated_at?: string | null }

async function downloadSmallJson(storage: ReceiptStorage, prefix: string, entry: ReceiptEntry, limit: number) {
  const bytes = entry.metadata?.size
  if (!receiptName.test(entry.name) || !entry.id || typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > limit) throw Error('Invalid Stage receipt object')
  const { data, error } = await storage.download(`${prefix}/${entry.name}`)
  if (error || !data || data.size !== bytes) throw Error('Stage receipt download failed')
  return data.text()
}

async function lookup(storage: ReceiptStorage, prefix: string, name: string) {
  const { data, error } = await storage.list(prefix, { search: name, limit: 10 })
  if (error || !data) throw Error('Stage receipt lookup failed')
  return data.find(item => item.name === name)
}

function storageMicros(value: unknown): bigint | null {
  const fields = typeof value === 'string' &&
    /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!fields || fields[0] !== value) return null
  const seconds = Date.parse(`${fields[1]}${fields[3]}`)
  if (!Number.isFinite(seconds)) return null
  return BigInt(seconds) * BigInt(1000) + BigInt((fields[2] ?? '').padEnd(6, '0'))
}

async function readStorageLock(storage: ReceiptStorage, entry: LockEntry, eventId: string) {
  const raw = await downloadSmallJson(storage, STAGE_LOCKED_APPROVAL_PREFIX, entry, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES)
  const [approval, extra] = readStageReplayApprovals(`[${raw}]`)
  if (!approval || extra || approval.eventId !== eventId || isExistingAhnikaArchive(approval)) throw Error('Stage recorder approval unavailable')
  const created = storageMicros(entry.created_at), updated = storageMicros(entry.updated_at)
  const approved = storageMicros(approval.approvedAt), starts = storageMicros(approval.startsAt)
  // Self-declared dates are not proof that these bytes were locked before showtime.
  if (created === null || updated === null || approved === null || starts === null ||
      !(approved <= created && created <= updated && updated <= starts)) {
    throw Error('Stage recorder approval was not locked before showtime')
  }
  const current = await lookup(storage, STAGE_LOCKED_APPROVAL_PREFIX, entry.name)
  if (!current || current.id !== entry.id || current.created_at !== entry.created_at ||
      current.updated_at !== entry.updated_at || current.metadata?.size !== entry.metadata?.size) {
    throw Error('Stage recorder approval changed during read')
  }
  return { approval, raw }
}

export async function readLockedStageRecorderApproval(db: Admin, id: string) {
  const name = `${id}.json`
  if (!receiptName.test(name)) throw Error('Invalid Stage recorder id')
  const storage = await privateReceiptStorage(db)
  const entry = await lookup(storage, STAGE_LOCKED_APPROVAL_PREFIX, name)
  if (!entry) throw Error('No locked Stage recorder approval')
  return { ...await readStorageLock(storage, entry, id), storage, name }
}

export async function storeStageRecorderReport(db: Admin, id: string, evidence: string, now: number,
  verify: (asset: ReturnType<typeof stageReplayAsset>) => Promise<{ length: number }>) {
  const { storage, name, raw } = await readLockedStageRecorderApproval(db, id)
  const derived = readStageProductionPlayback(raw, evidence, id, now)
  const { approval, mediaBytes } = derived
  if (!stageReplayEventMatches(approval, await readStageReplayEvent(db, id))) throw Error('Stage event has not completed')
  const existing = await lookup(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, name)
  if (existing) {
    if (await downloadSmallJson(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, existing, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES) !== evidence) throw Error('Conflicting Stage recorder report')
    return 'already_recorded'
  }
  if ((await verify(stageReplayAsset(approval))).length !== mediaBytes) throw Error('Stage master size differs from recorder')
  if (!stageReplayEventMatches(approval, await readStageReplayEvent(db, id))) throw Error('Stage event has changed')
  if ((await readLockedStageRecorderApproval(db, id)).raw !== raw) throw Error('Stage recorder approval changed during verification')
  const { error } = await storage.upload(`${STAGE_PRODUCTION_PLAYBACK_PREFIX}/${name}`, evidence, { contentType: 'application/json', upsert: false })
  if (!error) return 'recorded'
  const raced = await lookup(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, name)
  if (raced && await downloadSmallJson(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, raced, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES) === evidence) return 'already_recorded'
  throw Error('Stage recorder write not confirmed')
}

async function downloadReceipt(storage: ReceiptStorage, entry: ReceiptEntry) {
  const eventId = receiptName.exec(entry.name)?.[1]
  if (!eventId) throw Error('Invalid Stage receipt name')
  return readStageAsAiredApproval(await downloadSmallJson(storage, STAGE_AS_AIRED_PREFIX, entry, MAX_STAGE_AS_AIRED_BYTES), eventId)
}

async function deriveFromPrivateSources(storage: ReceiptStorage, evidence: ReceiptEntry, now: number, requireRelease = true) {
  const eventId = receiptName.exec(evidence.name)?.[1]
  if (!eventId) throw Error('Invalid Stage playback evidence name')
  const locked = await lookup(storage, STAGE_LOCKED_APPROVAL_PREFIX, evidence.name)
  if (!locked) throw Error('No locked Stage approval')
  const [{ raw: approval }, playback] = await Promise.all([
    readStorageLock(storage, locked, eventId),
    downloadSmallJson(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, evidence, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES),
  ])
  return (requireRelease ? makeStageAsAiredReceipt : readStageProductionPlayback)(approval, playback, eventId, now)
}

export async function assertStageAsAiredSource(db: Admin, id: string, now: number) {
  const name = `${id}.json`
  if (!receiptName.test(name)) throw Error('Invalid Stage evidence id')
  const storage = await privateReceiptStorage(db)
  const [proof, playback] = await Promise.all([
    lookup(storage, STAGE_AS_AIRED_PREFIX, name), lookup(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, name),
  ])
  if (!proof || !playback) throw Error('Missing Stage playback source')
  const [actual, derived] = await Promise.all([
    downloadSmallJson(storage, STAGE_AS_AIRED_PREFIX, proof, MAX_STAGE_AS_AIRED_BYTES), deriveFromPrivateSources(storage, playback, now),
  ])
  if (actual !== derived.receipt) throw Error('Stage evidence changed or was not derived')
  return derived
}

export async function scanRecentStageRecorderGaps(db: Admin, now: number) {
  const storage = await privateReceiptStorage(db)
  // Scan locked approvals, not just evidence already filed by the recorder.
  const { data, error } = await storage.list(STAGE_LOCKED_APPROVAL_PREFIX, {
    limit: recorderGapScanLimit + 1, sortBy: { column: 'created_at', order: 'desc' },
  })
  if (error || !data) throw Error('Stage recorder gap scan failed')
  const counts = { missing: 0, invalid: 0, eventMismatch: 0, unavailable: 0, capped: data.length > recorderGapScanLimit }
  const entries = data.slice(0, recorderGapScanLimit)
  for (let i = 0; i < entries.length; i += 5) {
    await Promise.all(entries.slice(i, i + 5).map(async entry => {
      try {
        const eventId = receiptName.exec(entry.name)?.[1]
        if (!eventId) return
        const { raw, approval } = await readStorageLock(storage, entry, eventId)
        if (now < Date.parse(approval.endsAt) + recorderDeliveryGraceMs) return
        const event = await readStageReplayEvent(db, eventId)
        // An exact canceled occurrence needs no recorder report and remains
        // ineligible for replay.
        if (stageReplayEventCanceled(approval, event)) return
        if (!stageReplayEventMatches(approval, event)) {
          counts.eventMismatch++
          return
        }
        const playback = await lookup(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, entry.name)
        if (!playback) {
          counts.missing++
          return
        }
        // Storage presence is not a completion receipt. Read the exact object
        // and check its evidence without waiting for the VIP release time.
        const evidence = await downloadSmallJson(storage, STAGE_PRODUCTION_PLAYBACK_PREFIX, playback, MAX_STAGE_PLAYBACK_EVIDENCE_BYTES)
        try { readStageProductionPlayback(raw, evidence, eventId, now) }
        catch { counts.invalid++ }
      } catch { counts.unavailable++ }
    }))
  }
  return counts
}

export async function prepareRecentStageAsAiredReceipt(db: Admin, now: number) {
  const storage = await privateReceiptStorage(db)
  const { data, error } = await storage.list(STAGE_PRODUCTION_PLAYBACK_PREFIX, { limit: scanLimit + 1, sortBy: { column: 'created_at', order: 'desc' } })
  if (error || !data) throw Error('Stage production playback scan failed')
  const candidates = data.slice(0, scanLimit)
  const offset = candidates.length ? Math.floor(now / (15 * 60 * 1000)) % candidates.length : 0
  let held = 0, canceled = 0
  for (const candidate of [...candidates.slice(offset), ...candidates.slice(0, offset)]) {
    try {
      if (!receiptName.test(candidate.name) || !candidate.id) throw Error('Invalid Stage playback object')
      if (await lookup(storage, STAGE_AS_AIRED_PREFIX, candidate.name)) continue
      const { approval, receipt } = await deriveFromPrivateSources(storage, candidate, now, false)
      if (!stageReplayDue(approval, now)) continue
      const event = await readStageReplayEvent(db, approval.eventId)
      if (stageReplayEventCanceled(approval, event)) {
        canceled++
        continue
      }
      if (!stageReplayEventMatches(approval, event)) throw Error('Stage event not completed')
      if (Buffer.byteLength(receipt) > MAX_STAGE_AS_AIRED_BYTES) throw Error('Stage receipt too large')
      const { error: writeError } = await storage.upload(`${STAGE_AS_AIRED_PREFIX}/${candidate.name}`, receipt, { contentType: 'application/json', upsert: false })
      if (writeError) {
        const existing = await lookup(storage, STAGE_AS_AIRED_PREFIX, candidate.name)
        if (!existing || await downloadSmallJson(storage, STAGE_AS_AIRED_PREFIX, existing, MAX_STAGE_AS_AIRED_BYTES) !== receipt) throw Error('Stage receipt write not confirmed')
      }
      return { prepared: 1, held, canceled, capped: data.length > scanLimit }
    } catch { held++ }
  }
  return { prepared: 0, held, canceled, capped: data.length > scanLimit }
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
