import { NextRequest, NextResponse } from 'next/server'
import { cronAuthorized } from '@/lib/content/auth'
import { planAudienceSiteContent } from '@/lib/content/audience-site'

export const dynamic='force-dynamic'
export const maxDuration=45

// Separate from the normal planner so unavailable analytics never prevents
// already-approved website releases, media reuse or social reconciliation.
export async function GET(req:NextRequest) {
  const headers={'Cache-Control':'private, no-store'}
  if(!cronAuthorized(req.headers.get('authorization')))return NextResponse.json({error:'Unauthorized'},{status:401,headers})
  const result=await planAudienceSiteContent()
  return NextResponse.json(result,{status:result.state==='held'?503:200,headers})
}
