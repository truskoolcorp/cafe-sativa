import Link from 'next/link'
import { Button } from '@/components/ui/button'
import type { Metadata } from 'next'
import { CategoryPage } from '@/components/events/CategoryPage'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Kitchen',
  description:
    "Explore Café Sativa’s virtual Kitchen, hosted by Andromeda Zouganelis, with culinary conversations, recipes, and future guest-chef programming.",
}

export default async function KitchenPage() {
  const events = await getUpcomingEvents({ category: 'kitchen' })

  return (
    <CategoryPage
      category="kitchen"
      title="The Kitchen"
      tagline="Good food starts with curiosity."
      description="Meet Andromeda Zouganelis, the Café Sativa Kitchen host. Explore global flavors, culinary stories, and creative conversations. Check the schedule for guest-chef sessions and classes."
      heroImage="/rooms/kitchen.webp"
      events={events}
      intro={<Button asChild><Link href="/ask?host=andromeda">Talk to Andromeda</Link></Button>}
    />
  )
}
