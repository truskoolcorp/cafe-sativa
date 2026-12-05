type Network = 'facebook' | 'instagram'
type Surface = 'lobby' | 'playback' | 'moderation' | 'destination' | 'replay'
type State = 'verified' | 'held' | 'pending' | 'failed' | 'needs_reconciliation'
type ObservationRole = 'viewerA' | 'viewerB' | 'roomModerator' | 'entitledViewer' | 'nonEntitledViewer'
type Observation = Readonly<{
  role: ObservationRole
  signedIn: true
  outcome: 'observed' | 'allowed' | 'denied'
  accountRef: string
  evidenceId: string
}>

export type StageReleaseBinding = Readonly<{
  programId: string
  eventUrl: string
  kickoffMs: number
  endMs: number
  promotions?: Readonly<Partial<Record<Network, Readonly<{ metricoolPostId: string; dueMs: number; graceMs: number }>>>>
}>

export type StageSurfaceReceipt = Readonly<{
  environment: 'production'
  kind: Surface
  programId: string
  eventUrl: string
  observedMs: number
  evidenceId: string
  observations?: readonly Observation[]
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
const requiredObservations: Readonly<Record<Surface, readonly ObservationRole[]>> = {
  lobby: [],
  destination: [],
  playback: ['viewerA', 'viewerB'],
  moderation: ['viewerA', 'viewerB', 'roomModerator'],
  replay: ['entitledViewer', 'nonEntitledViewer'],
}
const hosts = {
  facebook: ['facebook.com', 'www.facebook.com', 'm.facebook.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
}

function publicPostKey(network: Network, value?: string) {
  if (typeof value !== 'string' || value !== value.trim() || /[\r\n\t]/.test(value)) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !hosts[network].includes(url.hostname)) return null
    if (network === 'instagram') return /^\/(?:p|reel)\/([\w-]+)\/?$/.exec(url.pathname)?.[1] ?? null
    const pathKey = /^\/(?:reel\/(\d+)|[^/]+\/posts\/([\w-]+))\/?$/.exec(url.pathname)
    if (pathKey) return pathKey[1] ?? pathKey[2]
    const pages = url.searchParams.getAll('id')
    const posts = url.searchParams.getAll('story_fbid')
    return ['/permalink.php', '/story.php'].includes(url.pathname) &&
      pages.length === 1 && /^\d+$/.exec(pages[0])?.[0] === pages[0] &&
      posts.length === 1 && /^[\w-]+$/.exec(posts[0])?.[0] === posts[0] ? posts[0] : null
  } catch { return null }
}

function providerPostKey(network: Network, value?: string) {
  if (typeof value !== 'string') return null
  if (/^[\w-]+$/.exec(value)?.[0] === value) return value
  // Metricool sometimes returns the Instagram permalink as the provider ID.
  return network === 'instagram' ? publicPostKey(network, value) : null
}

function exactPublicReadback(network: Network, receipt: StageNetworkReceipt, now: number) {
  const readback = receipt.publicReadback
  const postKey = publicPostKey(network, receipt.publicUrl)
  return Boolean(readback && postKey && providerPostKey(network, receipt.providerId) === postKey &&
    readback.providerId === receipt.providerId && readback.publicUrl === receipt.publicUrl &&
    positiveTime(readback.observedMs) && readback.observedMs >= receipt.observedMs && readback.observedMs <= now &&
    retainedRef(readback.evidenceId))
}

function canonicalEventUrl(value: string) {
  return /^https:\/\/www\.cafe-sativa\.com\/events\/[a-z0-9]+(?:-[a-z0-9]+)*$/.exec(value)?.[0] === value
}

function positiveTime(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

const retainedRef = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.exec(value)?.[0] === value

function independentSurfaceObservations(receipt: StageSurfaceReceipt) {
  const required = requiredObservations[receipt.kind]
  const rows = receipt.observations
  if (!required.length) return rows === undefined || (Array.isArray(rows) && rows.length === 0)
  if (!Array.isArray(rows) || rows.length !== required.length) return false
  const remaining = new Set(required)
  const evidence = new Set([receipt.evidenceId])
  const accounts = new Set<string>()
  for (const row of rows) {
    const expected = row?.role === 'entitledViewer' ? 'allowed' : row?.role === 'nonEntitledViewer' ? 'denied' : 'observed'
    if (!row || row.signedIn !== true || row.outcome !== expected || !remaining.delete(row.role) ||
        !retainedRef(row.accountRef) || accounts.has(row.accountRef) ||
        !retainedRef(row.evidenceId) || evidence.has(row.evidenceId)) return false
    accounts.add(row.accountRef)
    evidence.add(row.evidenceId)
  }
  return remaining.size === 0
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
      receipt.kind === kind && receipt.environment === 'production' && receipt.programId === binding.programId && receipt.eventUrl === binding.eventUrl &&
      positiveTime(receipt.observedMs) && receipt.observedMs <= now && retainedRef(receipt.evidenceId) &&
      independentSurfaceObservations(receipt) &&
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
