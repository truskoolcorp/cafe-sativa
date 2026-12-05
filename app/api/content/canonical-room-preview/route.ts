import { NextRequest, NextResponse } from 'next/server'
import { canonicalRoomPreview, matchesRoomPreview } from '@/lib/content/canonical-room-preview'
import { isContentAdmin } from '@/lib/content/auth'
import { approvedAsset, CONTENT_POLICY } from '@/lib/content/policy'
import { createAdminClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
const respond = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function POST(req: NextRequest) {
  if (!await isContentAdmin()) return respond({ error: 'Unauthorized' }, 401)
  if (req.headers.get('origin') !== req.nextUrl.origin) return respond({ error: 'Invalid origin' }, 403)
  const candidate = canonicalRoomPreview(req.nextUrl.searchParams.get('room'))
  if (!candidate || req.headers.get('content-type') !== 'video/mp4' || !req.body)
    return respond({ error: 'Choose the exact Stage or Gallery MP4.' }, 400)
  const reader = req.body.getReader()
  const bytes = Buffer.alloc(candidate.size)
  let length = 0
  try {
    for (let chunks = 0; ; chunks++) {
      const { done, value } = await reader.read()
      if (done) break
      if (chunks >= 2048 || value.byteLength > candidate.size - length) {
        await reader.cancel()
        return respond({ error: 'This file is larger than the reviewed preview.' }, 413)
      }
      bytes.set(value, length)
      length += value.byteLength
    }
  } catch {
    return respond({ error: 'The upload was interrupted.' }, 400)
  } finally { reader.releaseLock() }
  if (length !== candidate.size || !matchesRoomPreview(bytes, candidate))
    return respond({ error: 'This is not the verified export for the selected room.' }, 422)

  try {
    const db = createAdminClient()
    const currentReference = async () => {
      const { data, error } = await db.from('cs_canonical_assets').select('*')
        .eq('kind', 'venue').eq('subject', candidate.room).eq('active', true).maybeSingle()
      if (error) throw error
      return approvedAsset(data) && data.id === candidate.assetId && data.sha256 === candidate.sourceSha
    }
    if (!await currentReference()) return respond({ error: 'The approved room reference has changed.' }, 409)

    const path = `${candidate.jobId}.mp4`
    const bucket = db.storage.from('cafe-sativa-content')
    const { data: bucketInfo, error: bucketError } = await db.storage.getBucket('cafe-sativa-content')
    if (bucketError || bucketInfo?.public !== false) throw new Error('Private venue storage required')
    // On retry, keep the same immutable object and confirm its content before
    // touching the review queue. Never replace an unrelated object.
    await bucket.upload(path, bytes, { contentType: 'video/mp4', upsert: false })
    const stored = await bucket.download(path)
    if (stored.error || !stored.data || stored.data.size !== candidate.size ||
      !matchesRoomPreview(Buffer.from(await stored.data.arrayBuffer()), candidate))
      throw new Error('Exact private copy could not be verified')
    if (!await currentReference()) return respond({ error: 'The approved room reference changed during intake.' }, 409)

    const slot = `canonical-still:${candidate.room}:${candidate.sourceSha}`
    const inserted = await db.from('cs_content_jobs').upsert({
      id: candidate.jobId, slot_key: slot, room: candidate.room,
      canonical_asset_id: candidate.assetId, output_url: path, status: 'pending_qa',
      title: candidate.title, caption: candidate.caption, policy_version: CONTENT_POLICY.version,
      camera_action: 'Two-dimensional camera move over the approved room image. No generated scenery or audio.',
    }, { onConflict: 'id', ignoreDuplicates: true })
    if (inserted.error) throw inserted.error
    const job = await db.from('cs_content_jobs').select('id,status').eq('id', candidate.jobId)
      .eq('canonical_asset_id', candidate.assetId).eq('output_url', path).eq('slot_key', slot).single()
    if (job.error) throw job.error
    return respond({ jobId: job.data.id, status: job.data.status })
  } catch {
    return respond({ error: 'The preview could not be staged. No publication or paid generation was attempted.' }, 503)
  }
}
