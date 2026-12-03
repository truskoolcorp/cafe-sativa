/** Merchant/destination identity only; does not create posting authority. */
export const CAFE_METRICOOL_BRAND='7605217'
export const CAFE_METRICOOL_USER='4174093'
export const CAFE_METRICOOL_ZONE='America/Chicago'
export const CAFE_SOCIAL_ACCOUNTS={facebook:'105363501666032',instagram:'cafesativainc',youtube:'UCmtX5NDPrW0YVDGfhJtXwLQ'} as const
const record=(v:unknown):Record<string,unknown>|null => v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null
const identity=(v:unknown)=>typeof v==='string'?v:typeof v==='number'&&Number.isSafeInteger(v)?String(v):null

export function inspectCafeMetricoolBrand(raw:unknown) {
 const rows=Array.isArray(raw)?raw:record(raw)?.data
 if(!Array.isArray(rows))return {status:'unverified'} as const
 const matches=rows.map(record).filter(row=>identity(row?.id)===CAFE_METRICOOL_BRAND)
 if(matches.length!==1) return {status:'cafe_brand_missing_or_ambiguous'} as const
 const b=matches[0]!,n=record(b.networksData)
 if(identity(b.userId)!==CAFE_METRICOOL_USER||b.timezone!==CAFE_METRICOOL_ZONE||
    identity(n?.facebookData)!==CAFE_SOCIAL_ACCOUNTS.facebook||n?.instagramData!==CAFE_SOCIAL_ACCOUNTS.instagram)
   return {status:'cafe_destination_mismatch'} as const
 return {status:'verified',brandId:CAFE_METRICOOL_BRAND,userId:CAFE_METRICOOL_USER,timezone:CAFE_METRICOOL_ZONE,
   youtubeMatched:n?.youtubeData===CAFE_SOCIAL_ACCOUNTS.youtube} as const
}
