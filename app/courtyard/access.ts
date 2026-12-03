import 'server-only'
import { createClient } from '@/lib/supabase/server'

export async function courtyardAccess() {
  if (process.env.CS_COURTYARD_PILOT_ENABLED !== 'true') return { state: 'disabled' } as const
  const db = createClient()
  const { data: { user }, error: authError } = await db.auth.getUser()
  if (authError || !user || user.is_anonymous) return { state: 'signed-out' } as const

  const { data, error } = await db.from('cs_courtyard_members')
    .select('user_id').eq('user_id', user.id).maybeSingle()
  if (error) return { state: 'unavailable' } as const
  if (!data) return { state: 'invitation-required' } as const
  return { state: 'member', db, user } as const
}
