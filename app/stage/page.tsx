import type { Metadata } from 'next'
import { PastStageShows } from '@/components/events/PastStageShows'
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
  const events = await getUpcomingEvents({ category: 'stage' })

  return (
    <CategoryPage
      category="stage"
      tagline="Where the house lights dim."
      description="Take a seat for interviews, music, comedy and spoken word. Find confirmed shows and how to join below."
      events={events}
      intro={<RoomHost id="ahnika" name="Ahnika Merlot" buttonLabel="Talk to Ahnika" description="Talk with Ahnika about music and what’s coming up on The Stage." scheduleLabel="See Stage events" />}
      afterContent={<div className="mx-auto max-w-7xl px-4 pb-16 sm:px-6 lg:px-8"><PastStageShows /></div>}
    />
  )
}
