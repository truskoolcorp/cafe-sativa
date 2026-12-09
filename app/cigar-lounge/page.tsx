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
    'Explore cigar craft with Don Aurelio Vanté. Check each event listing for access and membership details.',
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
type CigarProfile = [string, string, {
  image: string
  fields: [string, string][]
  background: string
  sources: [string, string][]
}]

async function getCigarMenu(): Promise<CigarProfile[]> {
  try {
    const response = await fetch('https://mall.truskool.net/assets/cigar-menu.json', {
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(3500),
    })
    if (!response.ok) return []
    const profiles = await response.json()
    return Array.isArray(profiles) ? profiles : []
  } catch {
    return []
  }
}

export default async function CigarLoungePage() {
  const [events, cigarMenu] = await Promise.all([
    getUpcomingEvents({ category: 'cigar_lounge' }),
    getCigarMenu(),
  ])

  const intro = (
    <div className="flex flex-col md:flex-row md:items-center gap-4 md:gap-6">
      <div className="flex items-center gap-3 shrink-0">
        <div className="w-10 h-10 rounded-full border border-primary/40 bg-background/60 flex items-center justify-center">
          <Lock className="w-4 h-4 text-primary" />
        </div>
        <div>
          <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold">
            Some tastings are members-only
          </p>
          <p className="text-sm text-muted-foreground font-body">
            Check each event for access details. VIP-only sessions are marked on the calendar.
          </p>
        </div>
      </div>
      <div className="flex-1" />
      <Button size="sm" asChild>
        <Link href="/membership">View membership tiers</Link>
      </Button>
    </div>
  )

  return (
    <CategoryPage
      category="cigar_lounge"
      tagline="Smoke, spoken softly."
      description="Explore cigar craft with Don Aurelio, from guided tastings and blind flights to conversations with master blenders. Check each event for dates and access."
      events={events}
      vipGateEnabled
      intro={<div className="space-y-8"><RoomHost name="Don Aurelio Vanté" description="Start with What Are You Smoking?, Don Aurelio’s series on cigar craft and conversation." scheduleLabel="See Cigar Lounge events" />{intro}</div>}
      afterContent={
        <div className="space-y-12">
          <section aria-labelledby="web-humidor-heading" className="space-y-4">
            <h2 id="web-humidor-heading" className="text-3xl font-semibold">Cedar humidor</h2>
            <p className="text-muted-foreground">Explore the cigar profiles featured in the Café Sativa walkthrough.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              {cigarMenu.map(([name, notes, details]) => (
                <article key={name} className="rounded-lg border border-border bg-card p-5 space-y-3">
                  <img src={details.image} alt={name} loading="lazy" decoding="async" className="h-36 w-full object-contain" />
                  <h3 className="text-xl font-semibold">{name}</h3>
                  <p className="text-muted-foreground">{notes}</p>
                  <details>
                    <summary className="cursor-pointer font-semibold">Blend details</summary>
                    <dl className="my-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      {details.fields.map(([label, value]) => (
                        <div className="contents" key={label}>
                          <dt className="font-semibold">{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mb-3 text-sm text-muted-foreground">{details.background}</p>
                    <ul className="space-y-1 text-sm">
                      {details.sources.map(([label, href]) => (
                        <li key={href}><a className="underline underline-offset-2" href={href}>{label}</a></li>
                      ))}
                    </ul>
                  </details>
                </article>
              ))}
            </div>
            {cigarMenu.length === 0 && <p className="text-muted-foreground">The humidor profiles are temporarily unavailable.</p>}
            <Button asChild variant="outline">
              <a href="https://mall.truskool.net/cs-walkthrough.html?room=cigar-lounge">Explore the 3D Cigar Lounge</a>
            </Button>
          </section>
          <SmokingPodcast />
        </div>
      }
    />
  )
}
