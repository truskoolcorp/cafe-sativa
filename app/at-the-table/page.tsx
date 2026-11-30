import type { Metadata } from 'next'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost } from '@/components/events/HospitalityRoom'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'At the Table',
  description: 'Join Café Sativa founder Keith Ingram and Laviche Cárdenas for stories and conversation at the virtual long table.',
  alternates: { canonical: 'https://www.cafe-sativa.com/at-the-table' },
}

export default async function AtTheTablePage() {
  const events = await getUpcomingEvents({ category: 'community', futureOnly: true })

  return (
    <CategoryPage
      category="community"
      title="At the Table"
      tagline="There’s a seat for you at the long table."
      description="At the Table is Café Sativa’s conversation series with founder Keith Ingram and Laviche Cárdenas. Come for the stories behind the venue, stay for the people and perspectives around the table."
      heroImage="/rooms/community.webp"
      events={events}
      scheduleTitle="Upcoming gatherings"
      emptySchedule="The next gathering isn’t on the calendar yet. Check back for the date and how to join."
      intro={<RoomHost id="laviche" name="Laviche Cárdenas" buttonLabel="Talk to Laviche" description="Curious about At the Table or the Café Sativa story? Start a conversation with Laviche while you’re here." scheduleLabel="See Table gatherings" />}
    />
  )
}
