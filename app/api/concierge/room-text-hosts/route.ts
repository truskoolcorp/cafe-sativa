import { NextResponse } from 'next/server'
import { canonicalRoomTextHosts } from '@/lib/content/concierge-canon'
import { ROOM_TEXT_HOSTS } from '@/lib/concierge/request'
import { conciergeOriginAllowed } from '@/lib/concierge/request-origin'
import { conciergeCapability } from '@/lib/concierge/capability'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const headers = { 'Cache-Control': 'no-store' }
  if (!conciergeOriginAllowed(request)) return NextResponse.json({ hosts: [] }, { status: 403, headers })
  if (!process.env.ANTHROPIC_API_KEY || !conciergeCapability().text_admissions_enabled) return NextResponse.json({ hosts: [] }, { headers })
  try {
    const approved = await canonicalRoomTextHosts(AbortSignal.timeout(2500))
    return NextResponse.json({ hosts: ROOM_TEXT_HOSTS.filter(host => Boolean(approved[host])) }, { headers })
  } catch {
    return NextResponse.json({ hosts: [] }, { headers })
  }
}
