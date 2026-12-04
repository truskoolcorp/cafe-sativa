import { STAGE_AFTER_SHOW_MS, STAGE_DOORS_LEAD_MS } from './stage-lobby'

const productionProject = 'nwfxvhqbjtfvoopcadff'

/** Staff parity uses the configured private slot, never the public premiere's clock. */
export function stageStaffPreviewWindow(
  slot: { start: number; end: number; onDemand: boolean } | null,
  expiresAt: string,
  now: number,
  env: Record<string, string | undefined>,
) {
  if (env.VERCEL_ENV !== 'preview' || env.STAGE_STAFF_REHEARSAL_ENABLED !== 'true' || !slot || slot.onDemand) return null
  const project = env.STAGE_STAFF_REHEARSAL_SUPABASE_REF
  if (!project || !/^[a-z0-9]{20}$/.test(project) || project === productionProject ||
      env.NEXT_PUBLIC_SUPABASE_URL !== `https://${project}.supabase.co`) return null
  const opens = slot.start - STAGE_DOORS_LEAD_MS
  const closes = slot.end + STAGE_AFTER_SHOW_MS
  const expiry = Date.parse(expiresAt)
  if (![opens, slot.start, slot.end, closes, expiry, now].every(Number.isFinite) ||
      slot.end <= slot.start || expiry < closes || now >= closes) return null
  const phase = now < opens ? 'waiting' : now < slot.start ? 'before' : now < slot.end ? 'performance' : 'after'
  const next = phase === 'waiting' ? opens : phase === 'before' ? slot.start : phase === 'performance' ? slot.end : closes
  return { opens, closes, phase, next }
}
