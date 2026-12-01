import 'server-only'
import { ahnikaLegacyReplayEnd } from '@/lib/events/ahnika-premiere-window'
import type { createAdminClient } from '@/lib/supabase/admin'

export async function readStageReplayEvent(db: ReturnType<typeof createAdminClient>, id: string) {
  const { data: event, error } = await db.from('events')
    .select('id,slug,category,status,starts_at,ends_at,presenter_name,ticket_price_cents').eq('id', id).maybeSingle()
  if (error) throw Error('Stage replay event could not be read')
  // The original premiere stores its end in its canonical show schedule.
  // Never infer an end for other programs or substitute it for a stored end.
  const legacyEnd = ahnikaLegacyReplayEnd(event)
  if (event && legacyEnd) return { ...event, ends_at: legacyEnd }
  return event
}
