import { loungeMembershipTier } from '@/lib/lounge-membership'
import type { createClient } from '@/lib/supabase/server'

export type OpeningMenuAccess = 'guest' | 'member' | 'vip' | 'unavailable'

export async function readOpeningMenuAccess(client: ReturnType<typeof createClient>): Promise<OpeningMenuAccess> {
  try {
    const { data: { user }, error: authError } = await client.auth.getUser()
    if (!user) return 'guest'
    if (authError) return 'unavailable'

    const { data, error } = await client
      .from('members_v')
      .select('tier,status,current_period_end')
      .eq('id', user.id)
      .maybeSingle()
    if (error) return 'unavailable'
    return loungeMembershipTier(data) === 'vip' ? 'vip' : 'member'
  } catch {
    // The public menu remains available; private items fail closed.
    return 'unavailable'
  }
}
