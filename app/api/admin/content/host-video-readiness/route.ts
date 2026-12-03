import 'server-only'
import { cronAuthorized, isContentAdmin } from '@/lib/content/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { createDirectHeyGenApi } from '@/lib/content/character-production-heygen-direct'
import { readPromoMetricoolBrands } from '@/lib/content/character-promo-metricool-readonly'
import { metricoolSession } from '@/lib/content/metricool-mcp'
import { unseal } from '@/lib/content/metricool-oauth'
import { inspectCafePublisher, inspectCafeWallet } from '@/lib/content/character-production-launch-readiness'

export const dynamic='force-dynamic'
export const runtime='nodejs'
export const maxDuration=15
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}

export async function GET(req:Request) {
  // One bounded production probe. A cron bearer never receives provider details.
  const cron=cronAuthorized(req.headers.get('authorization'))
  if(!cron&&!await isContentAdmin()) return Response.json({status:'unauthorized'},{status:401,headers})
  if(new URL(req.url).search) return Response.json({status:'unsupported'},{status:400,headers})
  const now=Date.now()
  if(cron&&(now<Date.parse('2026-12-03T00:21:55Z')||now>=Date.parse('2026-12-03T00:32:00Z')))
    return new Response(null,{status:204,headers})
  const signal=AbortSignal.timeout(6000)
  async function wallet() {
    if(!process.env.HEYGEN_API_KEY) return {status:'not_configured'}
    try {
      return inspectCafeWallet(await createDirectHeyGenApi(()=>process.env.HEYGEN_API_KEY,fetch,5000).account(signal))
    } catch { return {status:'unverified'} }
  }
  async function publisher() {
    try {
      const raw=await readPromoMetricoolBrands({db:createAdminClient(),decrypt:value=>unseal(value,'credentials'),
        openSession:token=>metricoolSession(token,signal), now:Date.now})
      signal.throwIfAborted()
      return inspectCafePublisher(raw)
    } catch { return {status:'unverified'} }
  }
  const [billing,cafePublisher]=await Promise.all([wallet(),publisher()])
  if(cron){
    console.info('[cafe-host-preflight-20261203]',JSON.stringify({billing,cafePublisher,diagnosticOnly:true}))
    return new Response(null,{status:204,headers})
  }
  return Response.json({billing,cafePublisher,diagnosticOnly:true,publicationVerified:false},{headers})
}
