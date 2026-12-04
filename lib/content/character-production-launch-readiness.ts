/** Read-only launch checks; never grant generation or publishing authority. */
const CAFE_PROFILE='d61468fdf18c4b478f27857337ddd1ea'
import { inspectCafeMetricoolBrand } from './cafe-metricool-brand.ts'
const record=(v:unknown):Record<string,unknown>|null => v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null

export function inspectCafeWallet(raw:unknown) {
  const wrapper=record(raw), profile=record(wrapper?.data)
  if(!profile||wrapper?.error!=null) return {status:'unverified'} as const
  if(profile.username!==CAFE_PROFILE) return {status:'account_mismatch'} as const
  if(profile.billing_type!=='wallet') return {status:'api_wallet_not_reported'} as const
  const wallet=record(profile.wallet), reload=record(wallet?.auto_reload)
  if(reload?.enabled===true) return {status:'auto_reload_enabled'} as const
  const balance=wallet?.remaining_balance
  if(reload?.enabled!==false||typeof wallet?.currency!=='string'||wallet.currency.toUpperCase()!=='USD'||
     typeof balance!=='number'||!Number.isFinite(balance)||balance<0||balance>Number.MAX_SAFE_INTEGER/100) return {status:'unverified'} as const
  const balanceCents=Math.floor(balance*100+1e-8)
  return {status:balanceCents>0?'prepaid_balance_reported':'empty', balanceCents} as const
}

export function inspectCafePublisher(raw:unknown) {
  const match=inspectCafeMetricoolBrand(raw)
  if(match.status!=='verified')return {status:match.status}
  return {status:'cafe_brand_verified',youtubeMatched:match.youtubeMatched}
}
