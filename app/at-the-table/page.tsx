import type { Metadata } from 'next'
import { CategoryPage } from '@/components/events/CategoryPage'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'At the Table',
  description: 'Pull up a chair with Keith Ingram for conversations about culture, ideas and the people behind them.',
  alternates: { canonical: 'https://www.cafe-sativa.com/at-the-table' },
}

export default async function AtTheTablePage() {
  const events = await getUpcomingEvents({ category: 'community', futureOnly: true })
  return (
    <CategoryPage category="community" tagline="Pull up a chair."
      description="At the Table is Keith Ingram’s conversation series. Come for honest discussions about culture, ideas and the people behind them."
      events={events} scheduleTitle="Upcoming conversations"
      emptySchedule="There’s no confirmed conversation on the calendar yet. Explore At the Table below." />
  )
}
