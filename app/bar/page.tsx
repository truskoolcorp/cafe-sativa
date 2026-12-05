import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import type { Metadata } from 'next'
import Link from 'next/link'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost, RoomRecipes } from '@/components/events/HospitalityRoom'
import { OpeningMenu } from '@/components/events/OpeningMenu'
import { Button } from '@/components/ui/button'
import { readOpeningMenuAccess } from '@/lib/content/opening-menu-access'
import { BAR_RECIPES } from '@/lib/content/room-recipes'
import { getUpcomingEvents } from '@/lib/events'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Bar',
  description: 'Preview Laviche Cárdenas’s Tenerife opening drinks menu and explore virtual mixology and alcohol-free recipes at Café Sativa.',
  alternates: { canonical: 'https://www.cafe-sativa.com/bar' },
}

export default async function BarPage() {
  const [events, menuAccess] = await Promise.all([
    getUpcomingEvents({ category: 'bar', futureOnly: true }),
    readOpeningMenuAccess(createClient()),
  ])

  return (
    <CategoryPage
      category="bar"
      tagline="A good drink starts with balance."
      description="Pull up a seat with Laviche. Learn how citrus, herbs and bubbles work together, find a drink to make at home, or check the calendar for mixology classes and tastings."
      events={events}
      heroActions={<Button asChild><Link href="#opening-menu">Preview The Bar menu</Link></Button>}
      beforeSchedule={<OpeningMenu room="bar" access={menuAccess} />}
      scheduleTitle="Mixology classes and tastings"
      emptySchedule="There are no Bar classes or tastings on the calendar yet. Start with an alcohol-free recipe below."
      intro={<RoomHost name="Laviche Cárdenas" description="Ask Café Sativa’s lead host about drink pairings, alcohol-free swaps, or how to get the balance right in your glass." scheduleLabel="See Bar events" recipeLabel="Try a drink recipe" />}
      recurringProgram={<KitchenBarSeries compact />}
      afterContent={<RoomRecipes title="Alcohol-free drinks to make at home" recipes={BAR_RECIPES} />}
    />
  )
}
