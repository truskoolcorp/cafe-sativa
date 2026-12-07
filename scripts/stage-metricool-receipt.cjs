// Read-only rehearsal/canary evidence: no API credentials, network, or database writes.
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')

const networks = new Set(['facebook', 'instagram'])
const zone = 'America/Chicago'
const decimal = /^\d{1,20}$/
const uuid = /^-?\d{1,20}$/
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex')
const numericString = value => typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : ''

function localTime(time) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(time)
  const p = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}

// The exact-caption canary never delegates extra copy or URL rewriting to Metricool.
function hasUnreviewedPostOptions(post) {
  return (post.firstCommentText != null && post.firstCommentText !== '') ||
    (post.shortener != null && post.shortener !== false)
}

function parsePublicUrl(input, network) {
  if (typeof input !== 'string') return null
  try {
    const url = new URL(input)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null
    if (network === 'facebook' && ['facebook.com', 'www.facebook.com'].includes(url.hostname)) {
      const pathKey = /^\/(?:reel\/(\d+)|[^/]+\/posts\/([\w-]+))\/?$/.exec(url.pathname)
      const storyKeys = url.searchParams.getAll('story_fbid')
      const permalink = ['/permalink.php', '/story.php'].includes(url.pathname) && storyKeys.length === 1 &&
        /^\w+$/.test(storyKeys[0]) && decimal.test(url.searchParams.get('id') ?? '')
      if (pathKey || permalink) {
        const page = /^\/(\d+)\/posts\//.exec(url.pathname)?.[1]
        const permalinkPages = permalink ? url.searchParams.getAll('id') : []
        return { href: url.href, pageId: page ?? (permalinkPages.length === 1 ? permalinkPages[0] : null), postKey: pathKey?.[1] ?? pathKey?.[2] ?? storyKeys[0] }
      }
    }
    if (network === 'instagram' && ['instagram.com', 'www.instagram.com'].includes(url.hostname)) {
      const postKey = /^\/(?:p|reel)\/([\w-]+)\/?$/.exec(url.pathname)?.[1]
      if (postKey) return { href: url.href, postKey }
    }
  } catch { /* An unfamiliar link is not evidence. */ }
  return null
}

function providerPostKey(value, network) {
  if (/^[A-Za-z0-9_-]+$/.exec(value)?.[0] === value) return value
  // Metricool's Café Sativa Instagram observations may use a permalink as the ID.
  return network === 'instagram' ? parsePublicUrl(value, network)?.postKey : undefined
}

function analyticsPostCheck(analytics, network, planner, captionSha256, scheduled, now) {
  const candidates = []
  for (const row of analytics.data) {
    if (row?.network !== network) continue
    const link = parsePublicUrl(row.publicUrl, network)
    const sameKey = link?.postKey === planner.postKey
    const sameCaption = typeof row.caption === 'string' && digest(row.caption) === captionSha256
    if (!sameKey && !sameCaption) continue
    const stamp = typeof row.publishedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(row.publishedAt)
      ? Date.parse(row.publishedAt) : NaN
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString() !== row.publishedAt.replace('Z', '.000Z') ||
        stamp < scheduled || stamp > Math.min(now, scheduled + 30 * 60_000)) {
      // An out-of-window caption can belong to another campaign, but an already-known post ID must not drift.
      if (sameKey) candidates.push(null)
      continue
    }
    const id = row.nativeId
    const native = typeof id === 'string' ? /^(?:(\d{1,24})_)?(\d{1,24})$/.exec(id) : null
    const nativeKey = native && native[0] === id ? native[2] : null
    const nativePage = native?.[1]
    candidates.push(sameKey && sameCaption && nativeKey &&
      (network === 'facebook' ? nativeKey === planner.postKey && link.pageId === planner.pageId &&
        (!nativePage || nativePage === planner.pageId) : id === nativeKey)
      ? { nativeId: id, publicUrl: link.href } : null)
  }
  if (!candidates.length) return { state: 'not_observed' }
  if (candidates.length !== 1 || !candidates[0]) return { state: 'conflicting' }
  return { state: 'corroborated', ...candidates[0] }
}

function readStageReceipts(bindings, observations, now = Date.now(), channelAnalytics) {
  // Supply bindings from a trusted, previously recorded approval/scheduling receipt,
  // not values copied from the publication result being evaluated.
  if (!Array.isArray(bindings) || bindings.length === 0 || !Array.isArray(observations?.data) ||
      observations.brandId !== '7605217' || !Number.isFinite(now)) throw new Error('Café Sativa bindings and export required')
  if (channelAnalytics !== undefined &&
      (channelAnalytics?.brandId !== '7605217' || !Array.isArray(channelAnalytics?.data))) {
    throw new Error('Brand-scoped Café Sativa channel analytics required')
  }
  const seen = new Set()
  return bindings.map(binding => {
    const { postId, postUuid, network, captionSha256, scheduledAt, mediaUrl, expectedFacebookPageId } = binding
    const scheduled = typeof scheduledAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(scheduledAt)
      ? Date.parse(scheduledAt) : NaN
    if (typeof postId !== 'string' || !decimal.test(postId) || typeof postUuid !== 'string' || !uuid.test(postUuid) ||
        !networks.has(network) || !/^[a-f\d]{64}$/.test(captionSha256) || !Number.isFinite(scheduled) ||
        new Date(scheduled).toISOString() !== scheduledAt.replace('Z', '.000Z') ||
        (network === 'facebook' && (typeof expectedFacebookPageId !== 'string' || !decimal.test(expectedFacebookPageId))) ||
        typeof mediaUrl !== 'string' || !/^https:\/\/static\.metricool\.com\/planner\/\d{6}\/7605217-file-[\w.-]+$/.test(mediaUrl) ||
        seen.has(postId) || seen.has(postUuid)) throw new Error('Invalid or duplicate approved Stage post binding')
    seen.add(postId)
    seen.add(postUuid)
    const expired = now >= scheduled + 30 * 60_000
    const result = state => ({ postId, network, scheduledAt, state })
    // A match on either identifier is enough to flag collisions or mutated identities.
    const matches = observations.data.filter(post => numericString(post?.id) === postId || post?.uuid === postUuid)
    if (!matches.length) return result(expired ? 'overdue_unconfirmed' : 'not_observed')
    if (matches.length !== 1) return result('ambiguous')
    const [post] = matches
    if (numericString(post.id) !== postId || post.uuid !== postUuid || typeof post.text !== 'string' ||
        digest(post.text) !== captionSha256 || post.publicationDate?.timezone !== zone ||
        post.publicationDate?.dateTime !== localTime(scheduled) || post.autoPublish !== true || post.draft !== false ||
        !Array.isArray(post.media) || post.media.length !== 1 || post.media[0] !== mediaUrl ||
        !Array.isArray(post.providers) || post.providers.length !== 1 || post.providers[0]?.network !== network ||
        hasUnreviewedPostOptions(post)) return result('binding_mismatch')
    const [provider] = post.providers
    if (provider.status === 'PENDING') return result(expired ? 'overdue_unconfirmed' : 'scheduled')
    if (provider.status !== 'PUBLISHED') return result('provider_unconfirmed')
    const link = parsePublicUrl(provider.publicUrl, network)
    if (now < scheduled || typeof provider.id !== 'string' || !provider.id.trim() || !link) return result('provider_unconfirmed')
    if (providerPostKey(provider.id, network) !== link.postKey) return result('provider_identity_mismatch')
    const evidence = { providerId: provider.id, publicUrl: link.href, publiclyVerified: false }
    if (network === 'facebook' && link.pageId !== expectedFacebookPageId) {
      return { ...result(link.pageId ? 'destination_mismatch' : 'destination_unconfirmed'), ...evidence,
        expectedFacebookPageId, permalinkPageId: link.pageId }
    }
    const postAnalytics = channelAnalytics && analyticsPostCheck(channelAnalytics, network, link, captionSha256, scheduled, now)
    return { ...result(postAnalytics?.state === 'conflicting' ? 'channel_analytics_conflict' : 'provider_reported_published'), ...evidence,
      ...(postAnalytics ? { postAnalytics } : {}) }
  })
}

if (require.main === module) {
  try {
    const [, , bindingPath, observationPath, analyticsPath] = process.argv
    if (![4, 5].includes(process.argv.length)) throw new Error('Usage: node scripts/stage-metricool-receipt.cjs approved-bindings.json brand-scoped-export.json [channel-analytics.json]')
    const json = path => JSON.parse(readFileSync(path, 'utf8'))
    process.stdout.write(JSON.stringify(readStageReceipts(json(bindingPath), json(observationPath), Date.now(), analyticsPath && json(analyticsPath)), null, 2) + '\n')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

module.exports = { readStageReceipts, hasUnreviewedPostOptions }
