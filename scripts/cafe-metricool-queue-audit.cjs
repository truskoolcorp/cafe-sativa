'use strict'
// Offline comparison only. A matching ledger reference is not publish authority.
const { readFileSync } = require('node:fs')
const { createHash } = require('node:crypto')

const brandId = '7605217'
const allowedNetworks = new Set(['facebook', 'instagram', 'threads', 'youtube', 'tiktok', 'twitter', 'linkedin', 'pinterest', 'gmb', 'bluesky'])
const decimal = /^\d{1,20}$/
const token = /^[-a-zA-Z0-9_]{1,80}$/
const exact = (re, value) => typeof value === 'string' && re.exec(value)?.[0] === value
function id(value) {
  const raw = typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : ''
  return exact(decimal, raw) ? raw : null
}
const network = value => allowedNetworks.has(value) ? value : null

function chicagoWallTime(publicationDate) {
  const raw = publicationDate?.dateTime
  if (publicationDate?.timezone !== 'America/Chicago' ||
      !exact(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/, raw)) return null
  // UTC round-trip checks calendar fields only; it does not convert Chicago time.
  const fields = new Date(raw + 'Z')
  return Number.isFinite(fields.getTime()) && fields.toISOString().slice(0, 19) === raw ? raw : null
}

const chicago = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})
function localTime(ms) {
  const p = Object.fromEntries(chicago.formatToParts(ms).map(({ type, value }) => [type, value]))
  return p.year + '-' + p.month + '-' + p.day + 'T' + p.hour + ':' + p.minute + ':' + p.second
}

function checkApproval(row, post, scheduledLocal) {
  if (row.brandId !== brandId || !exact(/^[0-9a-f]{64}$/, row.captionHash) ||
      !exact(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.000)?Z$/, row.scheduledAt)) return 'approval_unconfirmed'
  const ms = Date.parse(row.scheduledAt)
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== row.scheduledAt.slice(0, 19)) {
    return 'approval_unconfirmed'
  }
  if (localTime(ms) !== scheduledLocal) return 'schedule_mismatch'
  // The planner's Chicago wall clock cannot distinguish the two fall-back hours.
  if (localTime(ms - 3600000) === scheduledLocal || localTime(ms + 3600000) === scheduledLocal) return 'schedule_ambiguous'
  if (typeof post.text !== 'string' || !post.text.trim()) return 'caption_unconfirmed'
  if (createHash('sha256').update(post.text).digest('hex') !== row.captionHash) return 'caption_mismatch'
  return 'ledger_reference_matched'
}

function auditCafeMetricoolQueue(ledger, queue) {
  if (ledger?.brandId !== brandId || queue?.brandId !== brandId ||
      !Array.isArray(ledger.data) || !Array.isArray(queue.data)) {
    throw new Error('Two Café Sativa brand-scoped exports are required')
  }
  const byId = new Map(), byUuid = new Map()
  for (const row of ledger.data) {
    const postId = id(row?.postId)
    if (!postId || !exact(token, row?.postUuid) || !Array.isArray(row.networks) ||
        !row.networks.length || !row.networks.every(network) ||
        new Set(row.networks).size !== row.networks.length ||
        byId.has(postId) || byUuid.has(row.postUuid)) {
      throw new Error('Invalid or duplicate approved ledger reference')
    }
    byId.set(postId, row)
    byUuid.set(row.postUuid, row)
  }
  const idCounts = new Map(), uuidCounts = new Map()
  for (const post of queue.data) {
    const postId = id(post?.id), uuid = exact(token, post?.uuid) ? post.uuid : null
    if (postId) idCounts.set(postId, (idCounts.get(postId) ?? 0) + 1)
    if (uuid) uuidCounts.set(uuid, (uuidCounts.get(uuid) ?? 0) + 1)
  }
  const findings = []
  for (const post of queue.data) {
    if (post?.autoPublish === false || post?.draft === true) continue
    const postId = id(post?.id), uuid = exact(token, post?.uuid) ? post.uuid : null
    const scheduledLocal = chicagoWallTime(post?.publicationDate)
    const record = (state, channel = null) => findings.push({ postId, network: channel, scheduledLocal, state })
    if (post?.autoPublish !== true || post?.draft !== false || !postId || !uuid || !scheduledLocal ||
        !Array.isArray(post.providers) || !post.providers.length ||
        !post.providers.every(p => network(p?.network)) ||
        new Set(post.providers.map(p => p.network)).size !== post.providers.length) {
      record('queue_record_unconfirmed')
      continue
    }
    const idMatch = byId.get(postId), uuidMatch = byUuid.get(uuid)
    for (const provider of post.providers) {
      const reportedPublished = provider.status === 'PUBLISHED'
      if (!reportedPublished && provider.status !== 'PENDING') {
        record('provider_status_unconfirmed', provider.network)
        continue
      }
      const state = idCounts.get(postId) !== 1 || uuidCounts.get(uuid) !== 1 ? 'queue_identity_ambiguous'
        : !idMatch && !uuidMatch ? 'no_approved_ledger_reference'
        : idMatch !== uuidMatch ? 'ledger_identity_mismatch'
        : !idMatch.networks.includes(provider.network) ? 'network_not_in_ledger'
        : checkApproval(idMatch, post, scheduledLocal)
      // A provider-side publication is still subject to reconciliation. This
      // prefix distinguishes an observed delivery from an outstanding queue item;
      // it is not independent public verification or proof of exact approval.
      record(reportedPublished ? 'provider_reported_published_' + state : state, provider.network)
    }
  }
  return findings
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node scripts/cafe-metricool-queue-audit.cjs approved-ledger.json planner-export.json')
    const read = path => {
      try { return JSON.parse(readFileSync(path, 'utf8')) } catch { throw new Error('Could not read the supplied JSON export') }
    }
    process.stdout.write(JSON.stringify(auditCafeMetricoolQueue(read(process.argv[2]), read(process.argv[3])), null, 2) + '\n')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

module.exports = { auditCafeMetricoolQueue }
