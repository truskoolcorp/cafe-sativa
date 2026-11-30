import type { Metadata } from 'next'
import Link from 'next/link'
import { Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CategoryPage } from '@/components/events/CategoryPage'
import { RoomHost } from '@/components/events/HospitalityRoom'
import { SmokingPodcast } from '@/components/SmokingPodcast'
import { getUpcomingEvents } from '@/lib/events'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Cigar Lounge',
  description:
    'Guided cigar tastings, master blender Q&As, and pairing nights. Most programming is members-only — join the Regular or VIP tier to unlock.',
}

/**
 * The Cigar Lounge is our members-heavy room. Much of its
 * programming is either Regular-and-up (pairings, tastings) or
 * VIP-only (master blender Q&As). We intentionally leave these
 * events *visible* to anonymous browsers with a lock overlay — the
 * goal is to communicate the value of upgrading, not to hide it.
 *
 * The intro block at the top explains the gate so people don't
 * feel tricked when they hit the lock icons on cards.
 */
export default async function CigarLoungePage() {
  const events = await getUpcomingEvents({ category: 'cigar_lounge' })

  const intro = (
    <div className="grid items-start gap-6 md:grid-cols-[1.6fr_1fr]">
      <RoomHost id="aurelio" name="Don Aurelio Vanté" buttonLabel="Talk to Don Aurelio"
        description="Ask about cigar craft, regional styles and pairing traditions." scheduleLabel="See Lounge events" />
      <aside className="rounded-xl border border-border bg-background p-5">
        <div className="flex items-start gap-3">
          <Lock className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div><p className="font-semibold">Most tastings are members-only</p>
            <p className="mt-1 text-sm text-muted-foreground">Master blender sessions require VIP. Check the event for its access details.</p>
            <Button variant="outline" size="sm" className="mt-4" asChild><Link href="/membership">View membership tiers</Link></Button>
          </div>
        </div>
      </aside>
    </div>
  )

  return (
    <CategoryPage
      category="cigar_lounge"
      title="Cigar Lounge"
      tagline="Smoke, spoken softly."
      description="Settle in with Don Aurelio Vanté for cigar culture, pairing traditions, and conversations about the craft. Check each event for access details."
      heroImage="/rooms/cigar_lounge.webp"
      editorialHero={{ src: '/rooms/cigar-lounge-aurelio.webp', alt: 'Don Aurelio Vanté seated in the Café Sativa Cigar Lounge.', fit: 'cover', position: 'center 55%' }}
      events={events}
      scheduleTitle="Cigar Lounge events"
      vipGateEnabled
      intro={intro}
      afterContent={
        <SmokingPodcast />
      }
    />
  )
}
