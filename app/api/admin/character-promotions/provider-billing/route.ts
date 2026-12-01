import {NextResponse} from 'next/server'
import {isContentAdmin} from '@/lib/content/auth'
import {createDirectHeyGenApi} from '@/lib/content/character-production-heygen-direct'
import {inspectHeyGenBilling} from '@/lib/content/character-production-heygen-billing'
export const dynamic='force-dynamic'
export const runtime='nodejs'
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}
/** One profile GET. No inventory requests, key details, or provider writes. */
export async function GET(){
 if(!await isContentAdmin())return NextResponse.json({error:'Unauthorized'},{status:401,headers})
 if(!process.env.HEYGEN_API_KEY)return NextResponse.json({configured:false,spendAuthorized:false},{status:503,headers})
 try {
  const api=createDirectHeyGenApi(()=>process.env.HEYGEN_API_KEY)
  return NextResponse.json({configured:true,billing:await inspectHeyGenBilling(api.account)},{headers})
 } catch {
  return NextResponse.json({configured:true,spendAuthorized:false,error:'HeyGen billing unavailable; no content created.'},{status:503,headers})
 }
}
