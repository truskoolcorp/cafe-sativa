import 'server-only'
import { AHNIKA_PREMIERE_SLUG, AHNIKA_QA_END, isCanonicalAhnikaPremiere } from '@/lib/events/ahnika-premiere-window'
import type { createAdminClient } from '@/lib/supabase/admin'

export async function readStageReplayEvent(db: ReturnType<typeof createAdminClient>, id: string) {
  const { data: event, error } = await db.from('events')
    .select('id,slug,category,status,starts_at,ends_at,presenter_name,ticket_price_cents').eq('id', id).maybeSingle()
  if (error) throw Error('Stage replay event could not be read')
  // The original premiere stores its end in its canonical show schedule.
  // Never infer an end for other programs or substitute it for a stored end.
  if (event?.ends_at === null && event.slug === AHNIKA_PREMIERE_SLUG && isCanonicalAhnikaPremiere(event)) {
    return { ...event, ends_at: AHNIKA_QA_END }
  }
  return event
}
