import type { Metadata } from 'next'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost } from '@/components/events/HospitalityRoom'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Stage',
  description:
    'Live interviews, acoustic sets, comedy nights, and spoken word at Café Sativa. Upcoming shows and how to join.',
}

export default async function StagePage() {
  const [events, { data: premiere }] = await Promise.all([
    getUpcomingEvents({ category: 'stage' }),
    createClient().from('my_events_v').select('slug, starts_at, ticket_price_cents, presenter_name')
      .eq('slug', 'ahnika-already-gone').eq('category', 'stage').maybeSingle(),
  ])
  const showWatchLink = premiere && premiere.presenter_name === 'Ahnika Merlot' &&
    premiere.ticket_price_cents === 0 &&
    Date.parse(premiere.starts_at) === Date.parse('2026-12-01T06:00:00.000Z') &&
    Date.now() >= Date.parse(premiere.starts_at)

  return (
    <CategoryPage
      category="stage"
      tagline="Where the house lights dim."
      description="Take a seat for interviews, music, comedy and spoken word. Find confirmed shows and how to join below."
      events={events}
      intro={<><RoomHost id="ahnika" name="Ahnika Merlot" buttonLabel="Talk to Ahnika" description="Talk with Ahnika about music and what’s coming up on The Stage." scheduleLabel="See Stage events" />{showWatchLink && <Link className="mt-5 inline-block text-primary underline" href="/events/ahnika-already-gone">Visit the Already Gone premiere page</Link>}</>}
    />
  )
}
