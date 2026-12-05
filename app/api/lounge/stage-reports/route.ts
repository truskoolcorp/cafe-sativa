import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { AHNIKA_AUDIENCE_SCHEDULE, AHNIKA_PREMIERE_SLUG, ahnikaAudiencePhase } from '@/lib/events/ahnika-premiere-window'
import { PRIVATE_STAGE_REHEARSAL_ROOM, privateStagePlaybackSlot } from '@/lib/events/private-stage-rehearsal'
import { stageStaffPreviewWindow } from '@/lib/events/stage-staff-preview-window'

export const dynamic = 'force-dynamic'
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const reply = (value: object, status = 200) => NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } })
const closed = () => reply({ error: 'Stage reports are not open.' }, 404)
const unavailable = () => reply({ error: 'Could not reach Stage moderation. Try again shortly.' }, 503)

async function access(roomId: unknown) {
  if (typeof roomId !== 'string' || !uuid.test(roomId)) return null
  const rehearsal = roomId === PRIVATE_STAGE_REHEARSAL_ROOM
  if (rehearsal
    ? process.env.VERCEL_ENV !== 'preview' || process.env.STAGE_STAFF_REHEARSAL_ENABLED !== 'true'
    : process.env.STAGE_PREMIERE_REPORTS_ENABLED !== 'true') return null
  const db = createClient()
  const { data: { user }, error: authError } = await db.auth.getUser()
  if (authError || !user || user.is_anonymous) return null
  if (rehearsal) {
    const now = Date.now()
    const [room, invite] = await Promise.all([
      db.from('lounge_rooms').select('id').eq('id', roomId).maybeSingle(),
      db.from('stage_rehearsal_invites').select('can_draft,expires_at').eq('user_id', user.id)
        .gt('expires_at', new Date(now).toISOString()).maybeSingle(),
    ])
    const slot = privateStagePlaybackSlot(process.env)
    if (room.error || !room.data || invite.error || !invite.data || !slot) return null
    const window = stageStaffPreviewWindow(slot, invite.data.expires_at, now, process.env)
    if (!window || window.phase === 'waiting') return null
    return { db, roomId, userId: user.id, staff: invite.data.can_draft === true, opens: window.opens,
      preview: { p_actor: user.id, p_starts_at: slot.startsAt, p_ends_at: new Date(slot.end).toISOString() } }
  }
  const [room, event, grant] = await Promise.all([
    db.from('lounge_rooms').select('id').eq('id', roomId).eq('slug', AHNIKA_PREMIERE_SLUG).maybeSingle(),
    db.from('my_events_v').select('starts_at,presenter_name,ticket_price_cents,status').eq('slug', AHNIKA_PREMIERE_SLUG).maybeSingle(),
    db.from('stage_premiere_reply_moderators').select('user_id').eq('room_id', roomId).eq('user_id', user.id).maybeSingle(),
  ])
  if (room.error || !room.data || event.error || !event.data) return null
  const phase = ahnikaAudiencePhase(event.data)
  if (phase !== 'mingling' && phase !== 'hosted') return null
  return { db, roomId, userId: user.id, staff: !grant.error && Boolean(grant.data),
    opens: AHNIKA_AUDIENCE_SCHEDULE.doors, preview: null }
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return reply({ error: 'Invalid origin.' }, 403)
  const body = await request.json().catch(() => null)
  if (typeof body?.messageId !== 'string' || !uuid.test(body.messageId)) return reply({ error: 'Invalid message.' }, 400)
  try {
    const viewer = await access(body.roomId)
    if (!viewer) return closed()
    const { data: target, error: targetError } = await viewer.db.from('lounge_messages').select('id')
      .eq('room_id', viewer.roomId).eq('id', body.messageId).neq('user_id', viewer.userId)
      .gte('created_at', new Date(viewer.opens).toISOString()).is('deleted_at', null).maybeSingle()
    if (targetError || !target) return closed()
    const admin = createAdminClient()
    const { data, error } = await (viewer.preview
      ? admin.rpc('stage_staff_preview_report', { ...viewer.preview, p_action: 'report', p_message: body.messageId })
      : admin.rpc('stage_premiere_report_message', {
      p_room: viewer.roomId, p_message: body.messageId, p_reporter: viewer.userId,
    }))
    if (error) return unavailable()
    if (data === 'rate_limited') return reply({ error: 'Please wait a minute before reporting again.' }, 429)
    if (!['needs_review','hidden_by_laviche','hidden_by_staff','dismissed'].includes(data)) return closed()
    return reply({ status: data })
  } catch { return unavailable() }
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams
    const viewer = await access(params.get('roomId'))
    if (!viewer) return closed()
    const admin = createAdminClient()
    const { data, error } = await (viewer.preview
      ? admin.rpc('stage_staff_preview_report', { ...viewer.preview, p_action: 'state' })
      : admin.rpc('stage_premiere_report_state', { p_room: viewer.roomId, p_viewer: viewer.userId }))
    if (error) return unavailable()
    if (!data) return closed()
    if (!Array.isArray(data.hidden)) return unavailable()
    if (!viewer.staff || !Array.isArray(data.pending)) return reply({ hidden: data.hidden })

    // Staff can lose access while the privileged query is in flight. Verify
    // the session and occurrence again before returning private report text.
    const current = await access(viewer.roomId)
    if (!current || current.userId !== viewer.userId || current.roomId !== viewer.roomId ||
        current.opens !== viewer.opens || current.preview?.p_starts_at !== viewer.preview?.p_starts_at ||
        current.preview?.p_ends_at !== viewer.preview?.p_ends_at) return closed()
    return reply(current.staff ? { hidden: data.hidden, pending: data.pending } : { hidden: data.hidden })
  } catch { return unavailable() }
}

export async function PATCH(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return reply({ error: 'Invalid origin.' }, 403)
  const body = await request.json().catch(() => null)
  if (typeof body?.messageId !== 'string' || !uuid.test(body.messageId) ||
      !['remove','dismiss'].includes(body.action)) return reply({ error: 'Invalid review action.' }, 400)
  try {
    const viewer = await access(body.roomId)
    if (!viewer?.staff) return closed()
    const admin = createAdminClient()
    const { data, error } = await (viewer.preview
      ? admin.rpc('stage_staff_preview_report', { ...viewer.preview, p_action: body.action, p_message: body.messageId })
      : admin.rpc('stage_premiere_review_report', {
      p_room: viewer.roomId, p_message: body.messageId, p_staff: viewer.userId, p_action: body.action,
    }))
    if (error) return unavailable()
    return data === true ? reply({ resolved: true }) : reply({ error: 'Report is no longer pending.' }, 409)
  } catch { return unavailable() }
}
