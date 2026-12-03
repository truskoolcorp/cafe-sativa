import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { metricoolSession } from './metricool-mcp'
import { unseal } from './metricool-oauth'
import { readPromoMetricoolBrands } from './character-promo-metricool-readonly'
import { CAFE_METRICOOL_BRAND, inspectCafeMetricoolBrand } from './cafe-metricool-brand'
import { completedDallasWindow, missingAudience, parseAudience, parseSpendCoverage, parseCurrencySpend, type SpendCoverage, type CurrencySpend } from './revenue-audience'

export async function loadCafeAudience(now:Date,days:number) {
 const span=completedDallasWindow(now,days)
 const fallback={span,instagram:missingAudience(),youtube:missingAudience(),meta:'unavailable' as SpendCoverage,google:'unavailable' as SpendCoverage,tiktok:{status:'unavailable'} as CurrencySpend}
 try {
  const life=AbortSignal.timeout(8500)
  const db=createAdminClient((url,init)=>fetch(url,{...init,cache:'no-store',signal:init?.signal?AbortSignal.any([life,init.signal]):life}))
  let value=fallback
  // Reuse the existing read-only owner and exact credential checks, before AND after this batch.
  await readPromoMetricoolBrands({db,decrypt:sealed=>unseal(sealed,'credentials'),now:Date.now,openSession:async token=>{
    const provider=await metricoolSession(token,life)
    return {async call(name,args){
      const brands=await provider.call(name,args)
      const brand=inspectCafeMetricoolBrand(brands)
      if(brand.status!=='verified')throw Error('Café brand not verified')
      const metrics=(fields:string[])=>provider.call('getAnalyticsDataByMetrics',{brandId:CAFE_METRICOOL_BRAND,from:span.from,to:span.to,metrics:fields})
      const measures=await Promise.allSettled([
        metrics(['IGRE04','IGRE06','IGRE23','IGRE24','IGRE25']),
        brand.youtubeMatched?metrics(['YTVV04','YTVV05','YTVV06','YTVV08','YTVV07']):Promise.reject(Error('Unverified YouTube channel')),
        metrics(['FACA13']),metrics(['GACA07']),metrics(['KADC05','KADC04','KADC13'])
      ])
      life.throwIfAborted()
      const [ig,yt,meta,google,tiktok]=measures.map(x=>x.status==='fulfilled'?x.value:null)
      value={span,instagram:parseAudience(ig,'ig'),youtube:parseAudience(yt,'yt'),meta:parseSpendCoverage(meta),google:parseSpendCoverage(google),tiktok:parseCurrencySpend(tiktok)}
      return brands
    }}
  }})
  if(life.aborted)return fallback
  return value
 }catch{return fallback}
}
