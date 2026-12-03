export const cookbookMerchant = 'acct_1GZMxgIDc7LlvDW9'
export const cookbookEdition = 'five-tables-one-kitchen-v1'
export const sources = ['kitchen', 'saturday_kitchen_bar', 'direct'] as const
const accepted = new Set<string>(sources)
export const rowLimit = 500

type Row = { price_cents: number; state: 'paid' | 'refunded'; source: typeof sources[number]; stripe_payment_id: string }
export function cookbookTotals(input: unknown, exactCount: number | null) {
  if (!Array.isArray(input) || exactCount === null || exactCount !== input.length || exactCount > rowLimit) return null
  const bySource = sources.map(source => ({source, paid: 0, refunded: 0, retainedCents: 0}))
  let paid = 0, refunded = 0, grossCents = 0, refundedCents = 0
  const paymentIds = new Set<string>()
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return null
    const row = raw as Row
    if (!Number.isSafeInteger(row.price_cents) || row.price_cents < 50 || row.price_cents > 100000 ||
        (row.state !== 'paid' && row.state !== 'refunded') || !accepted.has(row.source) ||
        typeof row.stripe_payment_id !== 'string' || !/^pi_[a-zA-Z0-9]+$/.test(row.stripe_payment_id) ||
        paymentIds.has(row.stripe_payment_id)) return null
    paymentIds.add(row.stripe_payment_id)
    grossCents += row.price_cents
    const bucket = bySource.find(x => x.source === row.source)!
    if (row.state === 'paid') {
      paid++
      bucket.paid++
      bucket.retainedCents += row.price_cents
    } else {
      refunded++
      refundedCents += row.price_cents
      bucket.refunded++
    }
  }
  return {paid, refunded, grossCents, refundedCents, retainedCents:grossCents-refundedCents, bySource}
}

export function reportingWindow(raw: unknown) {
  return raw==='7' ? 7 : raw==='90' ? 90 : 30
}
