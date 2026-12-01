/** Read-only billing projection. This is diagnostic evidence, not authorization. */
type Profile = Record<string, unknown>
const record = (v: unknown): Profile | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Profile : null
const amount = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null

export function summarizeHeyGenBilling(raw: unknown) {
  const wrapper = record(raw)
  const profile = record(wrapper?.data)
  if (!profile || wrapper?.error != null) throw new Error('HeyGen billing not available')
  const type = profile.billing_type
  if (type === 'wallet') {
    const wallet = record(profile.wallet)
    const reload = record(wallet?.auto_reload)?.enabled
    const remaining = amount(wallet?.remaining_balance)
    const currency = typeof wallet?.currency === 'string' && /^(usd|credits)$/i.test(wallet.currency)
      ? wallet.currency.toLowerCase() : null
    return { type, currency, remaining, autoReloadEnabled: typeof reload === 'boolean' ? reload : null,
      billingFieldsVerified: currency !== null && remaining !== null && typeof reload === 'boolean',
      spendAuthorized: false }
  }
  if (type === 'usage_based') {
    const usage = record(profile.usage_based)
    const spendingCurrentUsd = amount(usage?.spending_current_usd)
    const spendingCapUsd = amount(usage?.spending_cap_usd)
    return { type, spendingCurrentUsd, spendingCapUsd, remainingCredits: amount(usage?.remaining_credits),
      billingFieldsVerified: spendingCurrentUsd !== null && spendingCapUsd !== null,
      spendAuthorized: false }
  }
  if (type === 'subscription') {
    const credits = record(record(profile.subscription)?.credits)
    const premium = amount(record(credits?.premium_credits)?.remaining)
    const addOn = amount(record(credits?.add_on_credits)?.remaining)
    return { type, premium, addOn, billingFieldsVerified: false, spendAuthorized: false }
  }
  return { type: 'unknown', billingFieldsVerified: false, spendAuthorized: false }
}

export async function inspectHeyGenBilling(account: (signal: AbortSignal) => Promise<unknown>) {
  const controller = new AbortController()
  try { return summarizeHeyGenBilling(await account(controller.signal)) }
  finally { controller.abort() }
}
