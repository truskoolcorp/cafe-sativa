import { createHash } from 'node:crypto'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { BUCKET, HASH, MAX_PDF, type Configuration } from './policy'

export type Order = { id:string; buyer_id:string; merchant_id:string; edition:string; livemode:boolean; price_cents:number; pdf_sha256:string
  state:'pending'|'expired'|'paid'|'refunded'; source:string; stripe_session_id:string|null; stripe_payment_id:string|null; created_at:string }
export const db = createAdminClient
export type Database = ReturnType<typeof db>
export const stripeClient = (config: Configuration) => new Stripe(config.key,{ maxNetworkRetries: 1, timeout: 8000 })
export const verifiedAccount = async (stripe: Stripe, config: Configuration, newSale=false) => {
  const account = await stripe.accounts.retrieveCurrent()
  return account.id === config.merchant && (!newSale || (account.charges_enabled === true && account.payouts_enabled === true))
}
export async function observe(admin: Database, order: Order, action: 'bind'|'paid'|'refund'|'expire', session: string|null, payment: string|null) {
  const { data,error } = await admin.rpc('cookbook_observe',{
    p_order:order.id,p_merchant:order.merchant_id,p_live:order.livemode,p_edition:order.edition,p_buyer:order.buyer_id,p_price:order.price_cents,
    p_session:session,p_payment:payment,p_action:action
  })
  if(error) throw new Error('Unable to record cookbook order')
  return data === true
}
export async function readPdf(admin: Database, hash: string): Promise<Uint8Array|null> {
  if(!HASH.test(hash)) return null
  const bucket = await admin.storage.getBucket(BUCKET)
  if(bucket.error || bucket.data?.public !== false || bucket.data.id !== BUCKET) return null
  const f = await admin.storage.from(BUCKET).download(hash+'.pdf')
  if(f.error || !f.data || f.data.size < 8 || f.data.size > MAX_PDF) return null
  const bytes = new Uint8Array(await f.data.arrayBuffer())
  if(bytes.length !== f.data.size || Buffer.from(bytes.subarray(0,5)).toString('ascii') !== '%PDF-' || createHash('sha256').update(bytes).digest('hex') !== hash) return null
  return bytes
}
