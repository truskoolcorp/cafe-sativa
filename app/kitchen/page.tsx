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
      title="The Kitchen"
      tagline="From our Kitchen to yours."
      description="Start with Mediterranean flavors, then see where your appetite takes you. Try a recipe at home, ask Andromeda for a pairing, or check the calendar for cooking classes and visiting chefs."
      heroImage="/rooms/kitchen.webp"
      editorialHero={{ src: '/rooms/andromeda-kitchen-host.webp', alt: 'Andromeda Zouganelis in her black chef wrap plating a dish at the Café Sativa Kitchen.' }}
      events={events}
      scheduleTitle="Cooking classes and guest chefs"
      emptySchedule="No Kitchen sessions are on the calendar yet. Find a recipe below or ask Andromeda what to cook next."
      intro={<RoomHost id="andromeda" name="Andromeda Zouganelis" buttonLabel="Talk to Andromeda" description="Ask about Greek and Mediterranean cooking, ingredient swaps or what to serve together." scheduleLabel="See Kitchen events" recipeLabel="Find a recipe" />}
      recurringProgram={<KitchenBarSeries compact />}
      afterContent={<><RoomRecipes title="Recipes from The Kitchen" recipes={KITCHEN_RECIPES} library /><KitchenCookbookCard source="kitchen" /></>}
    />
  )
}
