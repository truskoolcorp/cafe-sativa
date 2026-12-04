import 'server-only'
import Stripe from 'stripe'
import { cafeSubscriptionTier } from '@/lib/membership-prices'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookbookMerchant } from './revenue-dashboard'

const LINK_LIMIT = 12
const INVOICE_LIMIT = 150
const REQUEST_TIME_LIMIT_MS = 8500
const id = (v: string | {id?: string} | null | undefined) => typeof v === 'string' ? v : v?.id
const cents = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const valid = (value: string | null | undefined, type: string): value is string =>
  typeof value === 'string' && value.startsWith(type + '_') && /^[A-Za-z0-9_]+$/.test(value) && value.length > type.length + 1

export type MembershipRenewals = {
  linkedSubscriptions: number
  renewalInvoices: number
  verifiedPaidRenewals: number
  grossChargeCents: number
  recordedSucceededRefundCents: number
  stripeFeeCents: number | null
  excludedRenewalInvoices: number
}

// Invoke only after the Content Admin check. The cohort is invoices CREATED in the
// window for current website links, evaluated against current payment/refund status.
// Formerly linked subscriptions and payments on earlier invoices are out of scope.
export async function loadMembershipRenewals(from: Date, to: Date): Promise<MembershipRenewals|null> {
  const cutoff = Date.now() + REQUEST_TIME_LIMIT_MS
  const gte = Math.ceil(from.getTime()/1000), lt = Math.ceil(to.getTime()/1000)
  const key = process.env.STRIPE_SECRET_KEY
  if (!Number.isSafeInteger(gte) || !Number.isSafeInteger(lt) || lt <= gte ||
      lt-gte > 91*86400 || !key || !/^[sr]k_live_/.test(key)) return null
  const stripe = new Stripe(key, {timeout: 3000, maxNetworkRetries: 0})
  const checkTime = () => { if (Date.now() >= cutoff) throw new Error('Membership read deadline') }
  try {
    const db = createAdminClient()
    const [{id: account}, links] = await Promise.all([
      stripe.accounts.retrieve(),
      db.from('memberships').select('stripe_subscription_id,stripe_customer_id',{count:'exact'})
        .in('tier',['regular','vip']).not('stripe_subscription_id','is',null).limit(LINK_LIMIT+1),
    ])
    if (account !== cookbookMerchant || links.error || links.count === null || links.count > LINK_LIMIT ||
        links.data?.length !== links.count) return null
    const totals: MembershipRenewals = {linkedSubscriptions: links.count, renewalInvoices: 0,
      verifiedPaidRenewals: 0, grossChargeCents: 0, recordedSucceededRefundCents: 0, stripeFeeCents: 0,
      excludedRenewalInvoices: 0}
    const subscriptions = new Set<string>(), invoices = new Set<string>(), charges = new Set<string>()
    for (const link of links.data) {
      checkTime()
      const subId = link.stripe_subscription_id, customer = link.stripe_customer_id
      if (!valid(subId,'sub') || !valid(customer,'cus') || subscriptions.has(subId)) return null
      subscriptions.add(subId)
      const [sub, listed] = await Promise.all([
        stripe.subscriptions.retrieve(subId),
        stripe.invoices.list({subscription:subId, created:{gte,lt}, limit: 50}),
      ])
      if (sub.id !== subId || !sub.livemode || id(sub.customer) !== customer || sub.items.has_more ||
          !cafeSubscriptionTier(sub) || listed.has_more) return null
      for (const invoice of listed.data) {
        checkTime()
        if (!valid(invoice.id,'in') || invoices.has(invoice.id) || invoices.size >= INVOICE_LIMIT ||
            !invoice.livemode || invoice.created < gte || invoice.created >= lt ||
            id(invoice.parent?.subscription_details?.subscription) !== subId || id(invoice.customer) !== customer) return null
        invoices.add(invoice.id)
        if (invoice.billing_reason !== 'subscription_cycle') continue
        totals.renewalInvoices++
        const line = invoice.lines.data[0]
        // Keep only unambiguous single price recurring invoices; mixed lines are
        // not allocated to the membership. Known historic prices remain valid.
        const priceId = id(line?.pricing?.price_details?.price)
        const currentPrice = sub.items.data[0].price
        const hasScopedPrice = priceId === currentPrice.id || (priceId && cafeSubscriptionTier({items:{data:[{price:{id:priceId}}]}}))
        if (invoice.currency !== 'usd' || invoice.lines.has_more || invoice.lines.data.length !== 1 ||
            !hasScopedPrice || line.parent?.type !== 'subscription_item_details' ||
            line.parent.subscription_item_details?.proration !== false ||
            line.parent.subscription_item_details.subscription !== subId ||
            invoice.issuer.type !== 'self' || invoice.on_behalf_of ||
            invoice.status !== 'paid' || !cents(invoice.amount_paid) || invoice.amount_paid === 0) {
          totals.excludedRenewalInvoices++
          continue
        }
        const {data: payments, has_more: more} = await stripe.invoicePayments.list({invoice:invoice.id,limit:10})
        if (more) return null
        const paid = payments.filter(p=>p.status === 'paid')
        const payment = paid[0]
        if (paid.length !== 1 || !payment.livemode || !payment.is_default ||
            id(payment.invoice) !== invoice.id || payment.currency !== 'usd' ||
            payment.amount_paid !== invoice.amount_paid || payment.payment.type !== 'payment_intent') {
          totals.excludedRenewalInvoices++
          continue
        }
        const intentId = id(payment.payment.payment_intent)
        if (!valid(intentId,'pi')) return null
        checkTime()
        const intent = await stripe.paymentIntents.retrieve(intentId,{expand:['latest_charge.balance_transaction']})
        const charge = intent.latest_charge
        if (intent.id !== intentId || !intent.livemode || id(intent.customer) !== customer ||
            intent.currency !== 'usd' || intent.status !== 'succeeded' ||
            intent.on_behalf_of || intent.transfer_data || intent.amount_received !== invoice.amount_paid ||
            !charge || typeof charge === 'string' || id(charge.payment_intent) !== intentId ||
            !charge.livemode || charge.currency !== 'usd' || !charge.captured || !charge.paid ||
            charge.status !== 'succeeded' || charge.amount_captured !== invoice.amount_paid ||
            charge.payment_method_details?.type !== 'card') {
          totals.excludedRenewalInvoices++
          continue
        }
        if (!valid(charge.id,'ch') || charges.has(charge.id) || !cents(charge.amount_refunded)) return null
        charges.add(charge.id)
        let refunded = 0
        if (charge.amount_refunded > 0) {
          checkTime()
          const refunds = await stripe.refunds.list({charge:charge.id,limit:20})
          if (refunds.has_more) return null
          const seen = new Set<string>()
          for (const refund of refunds.data) {
            if (!valid(refund.id,'re') || seen.has(refund.id) || id(refund.charge) !== charge.id ||
                refund.currency !== 'usd' || !cents(refund.amount)) return null
            seen.add(refund.id)
            if (refund.status === 'succeeded') refunded += refund.amount
          }
          if (refunded > charge.amount_refunded || refunded > charge.amount_captured) return null
        }
        totals.verifiedPaidRenewals++
        totals.grossChargeCents += charge.amount_captured
        totals.recordedSucceededRefundCents += refunded
        const fee = charge.balance_transaction
        totals.stripeFeeCents = totals.stripeFeeCents !== null && fee && typeof fee !== 'string' &&
          id(fee.source) === charge.id && fee.currency === 'usd' && fee.amount === charge.amount_captured &&
          cents(fee.fee) ? totals.stripeFeeCents + fee.fee : null
      }
    }
    return totals
  } catch {
    // Stripe request failures, missing permissions, unknown merchant and timeout
    // are not zero revenue. Never return any provider identifiers or payloads.
    return null
  }
}
