import { KitchenCookbookCard } from '@/components/events/KitchenCookbookCard'
import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import type { Metadata } from 'next'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost, RoomRecipes } from '@/components/events/HospitalityRoom'
import { KITCHEN_RECIPES } from '@/lib/content/room-recipes'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Kitchen',
  description: 'Cook with inspiration from Andromeda Zouganelis. Find Mediterranean recipes, workshops and guest-chef events at Café Sativa.',
  alternates: { canonical: 'https://www.cafe-sativa.com/kitchen' },
}

export default async function KitchenPage() {
  const events = await getUpcomingEvents({ category: 'kitchen', futureOnly: true })

  return (
    <CategoryPage
      category="kitchen"
      tagline="From our Kitchen to yours."
      description="Start with Mediterranean flavors, then see where your appetite takes you. Try a recipe at home, find a pairing, or check the calendar for cooking classes and visiting chefs."
      events={events}
      scheduleTitle="Cooking classes and guest chefs"
      emptySchedule="No Kitchen sessions are on the calendar yet. Find a recipe below or see the Saturday Kitchen × Bar series."
      intro={<RoomHost name="Andromeda Zouganelis" description="Explore Greek and Mediterranean cooking, ingredient swaps and what to serve together." scheduleLabel="See Kitchen events" recipeLabel="Find a recipe" />}
      recurringProgram={<KitchenBarSeries compact />}
      afterContent={<><RoomRecipes title="Recipes from The Kitchen" recipes={KITCHEN_RECIPES} library /><KitchenCookbookCard source="kitchen" /></>}
    />
  )
}
