export const SKU = 'five-tables-one-kitchen'
export const PATH = '/kitchen/five-tables-one-kitchen'
export const BUCKET = 'cookbook-releases'
export const MAX_PDF = 4 * 1024 * 1024
export const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
export const HASH = /^[a-f0-9]{64}$/
export const EDITION = /^[a-z0-9][a-z0-9-]{0,62}$/
export const CANONICAL = 'https://www.cafe-sativa.com'
export const NO_STORE = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
export type Source = 'kitchen' | 'saturday_kitchen_bar' | 'direct'
export const cookbookSource = (value: unknown): Source => value === 'kitchen' || value === 'saturday_kitchen_bar' ? value : 'direct'

export function commerceConfig(env: NodeJS.ProcessEnv, requestUrl: string, newSales = false) {
  const mode = env.COOKBOOK_CHECKOUT_MODE
  if (mode !== 'test' && mode !== 'live') return null
  const live = mode === 'live'
  const url = new URL(requestUrl)
  if (live ? url.origin !== CANONICAL || env.VERCEL_ENV !== 'production' : (env.VERCEL_ENV && env.VERCEL_ENV !== 'development') || !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) return null
  let dataUrl:URL
  try { dataUrl=new URL(env.NEXT_PUBLIC_SUPABASE_URL??'') } catch { return null }
  if(live ? dataUrl.protocol!=='https:' || dataUrl.origin!==env.COOKBOOK_SUPABASE_ORIGIN
    : dataUrl.protocol!=='http:' || !['localhost','127.0.0.1'].includes(dataUrl.hostname)) return null
  const merchant = env.COOKBOOK_STRIPE_ACCOUNT_ID ?? ''
  const key = (live ? env.STRIPE_SECRET_KEY : env.COOKBOOK_STRIPE_SECRET_KEY) ?? ''
  const secret = (live ? env.STRIPE_WEBHOOK_SECRET : env.COOKBOOK_STRIPE_WEBHOOK_SECRET) ?? ''
  if (!/^acct_[A-Za-z0-9]+$/.test(merchant) || !key.startsWith(live ? 'sk_live_' : 'sk_test_') || !/^whsec_[A-Za-z0-9]+$/.test(secret)) return null
  const edition = env.COOKBOOK_EDITION ?? ''
  const sha256 = env.COOKBOOK_PDF_SHA256 ?? ''
  const raw = env.COOKBOOK_PRICE_CENTS ?? ''
  const cents = /^\d+$/.test(raw) ? Number(raw) : 0
  const taxCode = env.COOKBOOK_STRIPE_TAX_CODE ?? ''
  const sell = env.COOKBOOK_SALES_ENABLED === 'true' && EDITION.test(edition) && (live ? !edition.startsWith('test-') : edition.startsWith('test-'))
    && HASH.test(sha256) && Number.isSafeInteger(cents) && cents >= 50 && cents <= 100000
    && (!live || (env.COOKBOOK_LAUNCH_APPROVED === 'true' && /^txcd_\d+$/.test(taxCode)))
  if (newSales && !sell) return null
  return { live, merchant, key, secret, origin:url.origin, edition, sha256, cents, taxCode, sell }
}
export type Configuration = NonNullable<ReturnType<typeof commerceConfig>>
export const matchesEnvironment = (edition: string, live: boolean) => EDITION.test(edition) && (live ? !edition.startsWith('test-') : edition.startsWith('test-'))
export const downloadable = (order: { state: string; buyer_id: string; merchant_id: string; livemode: boolean; edition: string; pdf_sha256: string },
  buyer: string, merchant: string, live: boolean) => order.state === 'paid' && order.buyer_id === buyer
  && order.merchant_id === merchant && order.livemode === live && matchesEnvironment(order.edition,live) && HASH.test(order.pdf_sha256)

export function validSession(s: { livemode: boolean; mode: string|null; client_reference_id: string|null; currency: string|null; amount_subtotal: number|null; id:string },
  order: { id: string; price_cents: number; livemode: boolean }) {
  return s.livemode === order.livemode && s.mode === 'payment' && s.client_reference_id === order.id
    && s.currency === 'usd' && s.amount_subtotal === order.price_cents
    && (order.livemode ? /^cs_live_[A-Za-z0-9]+$/ : /^cs_test_[A-Za-z0-9]+$/).test(s.id)
}
