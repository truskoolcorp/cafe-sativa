type Network = 'facebook' | 'instagram'
type Surface = 'lobby' | 'playback' | 'moderation' | 'destination' | 'replay'
type State = 'verified' | 'held' | 'pending' | 'failed' | 'needs_reconciliation'

export type StageReleaseBinding = Readonly<{
  programId: string
  eventUrl: string
  kickoffMs: number
  endMs: number
  promotions?: Readonly<Partial<Record<Network, Readonly<{ metricoolPostId: string; dueMs: number; graceMs: number }>>>>
}>

export type StageSurfaceReceipt = Readonly<{
  kind: Surface
  programId: string
  eventUrl: string
  observedMs: number
  evidenceId: string
}>

export type StageNetworkReceipt = Readonly<{
  brandId: string
  metricoolPostId: string
  network: Network
  status: 'scheduled' | 'published' | 'failed'
  observedMs: number
  providerId?: string
  publicUrl?: string
  publicReadback?: Readonly<{ observedMs: number; providerId: string; publicUrl: string; evidenceId: string }>
}>

const surfaces: readonly Surface[] = ['lobby', 'playback', 'moderation', 'destination', 'replay']
const networks: readonly Network[] = ['facebook', 'instagram']
const hosts = {
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
}

function publicUrlMatches(network: Network, value?: string) {
  if (!value || value !== value.trim() || /[\r\n\t]/.test(value)) return false
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !hosts[network].includes(url.hostname)) return false
    if (network === 'instagram') return /^\/(?:p|reel)\/[\w-]+\/?$/.test(url.pathname)
    if (/^\/(?:reel\/\d+|[^/]+\/posts\/[\w-]+)\/?$/.test(url.pathname)) return true
    const pages = url.searchParams.getAll('id')
    const posts = url.searchParams.getAll('story_fbid')
    return ['/permalink.php', '/story.php'].includes(url.pathname) &&
      pages.length === 1 && /^\d+$/.exec(pages[0])?.[0] === pages[0] &&
      posts.length === 1 && /^[\w-]+$/.exec(posts[0])?.[0] === posts[0]
  } catch { return false }
}

function exactPublicReadback(network: Network, receipt: StageNetworkReceipt, now: number) {
  const readback = receipt.publicReadback
  return Boolean(readback && receipt.providerId?.trim() &&
    publicUrlMatches(network, receipt.publicUrl) &&
    readback.providerId === receipt.providerId && readback.publicUrl === receipt.publicUrl &&
    positiveTime(readback.observedMs) && readback.observedMs >= receipt.observedMs && readback.observedMs <= now &&
    readback.evidenceId.trim())
}

function canonicalEventUrl(value: string) {
  return /^https:\/\/www\.cafe-sativa\.com\/events\/[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(value)?.[0] === value
}

function positiveTime(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

/** Read-only and fail-closed. This does not approve, dispatch, retry, or release anything. */
export function reconcileStageRelease(
  binding: StageReleaseBinding,
  evidence: Readonly<{ surfaces: readonly StageSurfaceReceipt[]; networks: readonly StageNetworkReceipt[] }>,
  now: number,
) {
  const checks: Record<Surface | Network, State> = {
    lobby: 'held', playback: 'held', moderation: 'held', destination: 'held', replay: 'held',
    facebook: 'held', instagram: 'held',
  }
  const { kickoffMs, endMs } = binding
  if (!positiveTime(now) || !positiveTime(kickoffMs) || !positiveTime(endMs) || endMs <= kickoffMs ||
      !binding.programId.trim() || !canonicalEventUrl(binding.eventUrl)) return { complete: false, checks }

  for (const kind of surfaces) {
    const found = evidence.surfaces.some(receipt =>
      receipt.kind === kind && receipt.programId === binding.programId && receipt.eventUrl === binding.eventUrl &&
      positiveTime(receipt.observedMs) && receipt.observedMs <= now && receipt.evidenceId.trim() &&
      (kind === 'lobby' ? receipt.observedMs < kickoffMs
        : kind === 'playback' || kind === 'moderation' ? receipt.observedMs >= kickoffMs && receipt.observedMs < endMs
        : kind === 'replay' ? receipt.observedMs >= endMs : true))
    checks[kind] = found ? 'verified'
      : kind === 'lobby' && now >= kickoffMs ? 'needs_reconciliation'
      : (kind === 'playback' || kind === 'moderation') && now >= endMs ? 'needs_reconciliation'
      : kind === 'replay' && now < endMs ? 'pending' : 'held'
  }

  for (const network of networks) {
    const promotion = binding.promotions?.[network]
    if (!promotion || /^\d{1,20}$/.exec(promotion.metricoolPostId)?.[0] !== promotion.metricoolPostId ||
        !positiveTime(promotion.dueMs) || !Number.isSafeInteger(promotion.graceMs) || promotion.graceMs < 0) continue
    const matches = evidence.networks.filter(receipt =>
      receipt.brandId === '7605217' && receipt.metricoolPostId === promotion.metricoolPostId &&
      receipt.network === network && positiveTime(receipt.observedMs) && receipt.observedMs <= now)
      .sort((a, b) => b.observedMs - a.observedMs)
    const latest = matches[0]
    const contemporaneous = matches.filter(receipt => receipt.observedMs === latest?.observedMs)
    const hasConflict = latest && contemporaneous.some(receipt =>
      receipt.status !== latest.status || receipt.providerId !== latest.providerId || receipt.publicUrl !== latest.publicUrl)
    if (hasConflict) checks[network] = 'needs_reconciliation'
    else if (latest?.status === 'published') {
      checks[network] = latest.observedMs >= promotion.dueMs &&
        contemporaneous.every(receipt => exactPublicReadback(network, receipt, now))
        ? 'verified' : 'needs_reconciliation'
    } else if (latest?.status === 'failed' && latest.observedMs >= promotion.dueMs) checks[network] = 'failed'
    else checks[network] = now - promotion.dueMs <= promotion.graceMs ? 'pending' : 'needs_reconciliation'
  }
  return { complete: Object.values(checks).every(state => state === 'verified'), checks }
}
