import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import type { Metadata } from 'next'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost, RoomRecipes } from '@/components/events/HospitalityRoom'
import { BAR_RECIPES } from '@/lib/content/room-recipes'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Bar',
  description: 'Explore mixology, alcohol-free drink recipes and upcoming classes at The Bar with Laviche Cárdenas.',
  alternates: { canonical: 'https://www.cafe-sativa.com/bar' },
}

export default async function BarPage() {
  const events = await getUpcomingEvents({ category: 'bar', futureOnly: true })

  return (
    <CategoryPage
      category="bar"
      title="The Bar"
      tagline="A good drink starts with balance."
      description="Pull up a seat with Laviche. Learn how citrus, herbs and bubbles work together, find a drink to make at home, or check the calendar for mixology classes and tastings."
      heroImage="/rooms/bar.webp"
      editorialHero={{ src: '/rooms/laviche-bar-host.webp', alt: 'Laviche Cárdenas welcomes guests from behind The Bar in the black Concrete Rose signature corset dress.' }}
      events={events}
      scheduleTitle="Mixology classes and tastings"
      emptySchedule="There are no Bar classes or tastings on the calendar yet. Start with an alcohol-free recipe below."
      intro={<RoomHost id="laviche" name="Laviche Cárdenas" buttonLabel="Talk to Laviche" description="Ask Café Sativa’s lead host about drink pairings, alcohol-free swaps, or how to get the balance right in your glass." scheduleLabel="See Bar events" recipeLabel="Try a drink recipe" />}
      recurringProgram={<KitchenBarSeries compact />}
      afterContent={<RoomRecipes title="Alcohol-free drinks to make at home" recipes={BAR_RECIPES} />}
    />
  )
}
