// Café Sativa Stage is not the website's Tru Skool Facebook/Threads outbox.
// These are Metricool connection identities, not public-post evidence.
export const STAGE_METRICOOL_ACCOUNT = Object.freeze({
  brandId: '7605217',
  userId: '4174093',
  timezone: 'America/Chicago',
  facebookAccountId: '105363501666032',
  instagramUsername: 'cafesativainc',
})

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const matchesId = (value: unknown, expected: string) =>
  value === expected || (typeof value === 'number' && Number.isSafeInteger(value) && String(value) === expected)

const held = (reason: 'unavailable' | 'brand' | 'account' | 'timezone' | 'destination') =>
  ({ state: 'held' as const, reason })

export function checkStageMetricoolAccount(data: unknown) {
  const rows = Array.isArray(data) ? data : record(data)?.data
  if (!Array.isArray(rows) || rows.length > 500) return held('unavailable')
  const expected = STAGE_METRICOOL_ACCOUNT
  const candidates = rows.map(record).filter(row => matchesId(row?.id, expected.brandId))
  if (candidates.length !== 1) return held('brand')
  const row = candidates[0]
  if (!row || !matchesId(row.userId, expected.userId)) return held('account')
  if (row.timezone !== expected.timezone) return held('timezone')
  const destinations = record(row.networksData)
  if (!destinations || !matchesId(destinations.facebookData, expected.facebookAccountId) ||
      destinations.instagramData !== expected.instagramUsername) return held('destination')
  return { state: 'matched' as const, account: expected }
}

// Pass a separately authorized Stage session. No credential is read here,
// and this preflight cannot schedule, publish, reconnect, or retry a post.
export async function readStageMetricoolAccount(
  session: { call(name: 'getBrandSettings', args: Record<string, never>): Promise<unknown> },
) {
  try {
    return checkStageMetricoolAccount(await session.call('getBrandSettings', {}))
  } catch {
    return held('unavailable')
  }
}
