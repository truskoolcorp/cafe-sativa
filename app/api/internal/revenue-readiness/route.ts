import 'server-only'
import { cronAuthorized } from '@/lib/content/auth'
import { loadCafeAudience } from '@/lib/content/revenue-audience-server'
import { loadMembershipRenewals } from '@/lib/content/membership-renewal-evidence'

export const dynamic='force-dynamic'
export const runtime='nodejs'
export const maxDuration=20
const headers={'Cache-Control':'private, no-store'}

export async function GET(req:Request) {
 if(!cronAuthorized(req.headers.get('authorization')))return Response.json({status:'unauthorized'},{status:401,headers})
 if(new URL(req.url).search)return Response.json({status:'unsupported'},{status:400,headers})
 const now=new Date(),ms=now.getTime()
 if(ms<Date.parse('2026-12-03T02:05:55Z')||ms>=Date.parse('2026-12-03T02:16:00Z'))return new Response(null,{status:204,headers})
 const [a,r]=await Promise.allSettled([loadCafeAudience(now,7),loadMembershipRenewals(new Date(ms-7*86400000),now)])
 const safe=a.status==='fulfilled'?{
   instagram:a.value.instagram.status,youtube:a.value.youtube.status,meta:a.value.meta,google:a.value.google,tiktok:a.value.tiktok.status
 }:{}
 // Runtime logs expose only diagnostic coverage states, never credentials, IDs or payment values.
 console.info('[cafe-revenue-preflight-20261203]',JSON.stringify({audience:safe,
   renewals:r.status!=='fulfilled'||r.value===null?'unavailable':r.value.linkedSubscriptions===0?'empty_linked_scope':'linked_scope_verified'}))
 return new Response(null,{status:204,headers})
}
