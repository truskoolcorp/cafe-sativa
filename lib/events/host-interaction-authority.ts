import { createAdminClient } from '@/lib/supabase/admin'
import { hostInteractionPolicy, type HostEventAssignment, type HostInteractionDecision } from './host-interaction-policy'

// This opt-in is not a public-release switch. Apply the registry migration,
// reconcile event assignments and run hosted acceptance before enabling it.
export function hostEventPolicyEnabled() {
  return process.env.CS_HOST_EVENT_ACCESS_ENABLED === 'true'
}

export async function resolveHostInteraction(
  host: string,
  authenticated: boolean,
  options: { leadMs?: number; now?: number } = {},
): Promise<HostInteractionDecision> {
  const now = options.now ?? Date.now()
  const leadMs = options.leadMs ?? 0
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(host) ||
      !Number.isFinite(now) || !Number.isFinite(leadMs) ||
      leadMs < 0 || leadMs > 60_000) return hostInteractionPolicy(host, authenticated, null, now)
  try {
    const db = createAdminClient()
    // Query the exact host only, using server time, and exclude canceled/ended
    // events. A missing/error/truncated result must not become an empty list.
    const result = await db.from('host_event_assignments')
      .select('host,role,starts_at,ends_at,events!inner(status)')
      .eq('host', host)
      .in('events.status', ['scheduled', 'live'])
      .lte('starts_at', new Date(now + leadMs).toISOString())
      .gt('ends_at', new Date(now).toISOString())
      .limit(65)
    if (result.error || !Array.isArray(result.data) || result.data.length > 64)
      return hostInteractionPolicy(host, authenticated, null, now)
    const assignments: HostEventAssignment[] = []
    for (const row of result.data) {
      const start = Date.parse(row.starts_at)
      const end = Date.parse(row.ends_at)
      if (row.host !== host || !['performing', 'involved'].includes(row.role) ||
          !Number.isFinite(start) || !Number.isFinite(end) || end <= start)
        return hostInteractionPolicy(host, authenticated, null, now)
      assignments.push({ host, role: row.role as HostEventAssignment['role'], startsAt: start - leadMs, endsAt: end })
    }
    return hostInteractionPolicy(host, authenticated, assignments, now)
  } catch {
    return hostInteractionPolicy(host, authenticated, null, now)
  }
}
