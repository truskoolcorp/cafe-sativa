import { KitchenCookbookCard } from '@/components/events/KitchenCookbookCard'
import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import type { Metadata } from 'next'
import Link from 'next/link'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost, RoomRecipes } from '@/components/events/HospitalityRoom'
import { OpeningMenu } from '@/components/events/OpeningMenu'
import { Button } from '@/components/ui/button'
import { readOpeningMenuAccess } from '@/lib/content/opening-menu-access'
import { KITCHEN_RECIPES } from '@/lib/content/room-recipes'
import { getUpcomingEvents } from '@/lib/events'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Kitchen',
  description: 'Preview Andromeda Zouganelis’s Tenerife opening dinner menu and find virtual recipes, workshops and guest-chef events at Café Sativa.',
  alternates: { canonical: 'https://www.cafe-sativa.com/kitchen' },
}

export default async function KitchenPage() {
  const [events, menuAccess] = await Promise.all([
    getUpcomingEvents({ category: 'kitchen', futureOnly: true }),
    readOpeningMenuAccess(createClient()),
  ])

  return (
    <CategoryPage
      category="kitchen"
      tagline="From our Kitchen to yours."
      description="Start with Mediterranean flavors, then see where your appetite takes you. Try a recipe at home, find a pairing, or check the calendar for cooking classes and visiting chefs."
      events={events}
      heroActions={<Button asChild><Link href="#opening-menu">Preview The Kitchen menu</Link></Button>}
      beforeSchedule={<OpeningMenu room="kitchen" access={menuAccess} />}
      scheduleTitle="Cooking classes and guest chefs"
      emptySchedule="No Kitchen sessions are on the calendar yet. Find a recipe below or see the Saturday Kitchen × Bar series."
      intro={<RoomHost name="Andromeda Zouganelis" description="Explore Greek and Mediterranean cooking, ingredient swaps and what to serve together." scheduleLabel="See Kitchen events" recipeLabel="Find a recipe" />}
      recurringProgram={<KitchenBarSeries compact />}
      afterContent={<><RoomRecipes title="Recipes from The Kitchen" recipes={KITCHEN_RECIPES} library /><KitchenCookbookCard source="kitchen" /></>}
    />
  )
}
