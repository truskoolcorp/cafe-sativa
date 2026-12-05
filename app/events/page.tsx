import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import { PastStageShows } from '@/components/events/PastStageShows'
import { SiteFeatures } from '@/components/events/SiteFeatures'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Calendar } from 'lucide-react'
import { EventCard } from '@/components/events/EventCard'
import { Button } from '@/components/ui/button'
import { getUpcomingEvents, type EventRow } from '@/lib/events'
import { cn } from '@/lib/utils'
import { PUBLIC_ROOMS, roomEventsHref, type PublicRoom } from '@/lib/content/public-rooms'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Events',
  description:
    'Find upcoming events, past premieres, and self-guided experiences at Café Sativa. See each event for timing and access details.',
}

/**
 * /events — the full schedule.
 *
 * Unlike the category pages (/stage, /kitchen, /cigar-lounge)
 * which filter to one category, /events shows everything. Visitors
 * can narrow down with the filter chip row at the top, which
 * writes to the URL as ?category=<slug>. That URL state is
 * shareable and survives refresh.
 *
 * Reuses EventCard from components/events so every event surface
 * in the site (home This Week list, category pages, and this
 * index) presents the same card when the same event appears.
 * Visual consistency matters more here than minor layout tweaks.
 */

type SearchParams = { category?: string }

const FILTERS = [
  { label: 'All events', value: 'all', href: '/events' },
  ...(Object.keys(PUBLIC_ROOMS) as PublicRoom[]).map((room) => ({
    label: PUBLIC_ROOMS[room].title, value: room, href: roomEventsHref(room),
  })),
]

function normalizeCategory(raw: string | undefined): PublicRoom | null {
  return raw && Object.prototype.hasOwnProperty.call(PUBLIC_ROOMS, raw) ? raw as PublicRoom : null
}

export default async function EventsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const filter = normalizeCategory(searchParams.category)
  const events = await getUpcomingEvents({
    category: filter ?? undefined,
  })

  const room = filter ? PUBLIC_ROOMS[filter] : null
  const activeValue: EventRow['category'] | 'all' = filter ?? 'all'

  return (
    <div className="pt-24 pb-16 bg-background min-h-screen">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="max-w-3xl mx-auto text-center">
          <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold mb-3">
            Café Sativa calendar
          </p>
          <h1 className="font-heading text-5xl md:text-6xl font-bold text-foreground leading-tight">
            {room ? `${room.title} events` : <>What&rsquo;s on at Café Sativa.</>}
          </h1>
          <p className="text-base md:text-lg text-muted-foreground font-body mt-6 leading-relaxed">
            {room ? <>Browse the schedule for {room.title}. To meet {room.host} and explore the room, use the room link below.</> : <>See what’s coming up across Café Sativa, from performances and cook-alongs to Gallery and Table conversations.</>}
          </p>
        </div>

        {room && <div className="mt-6 text-center">
          <Button variant="outline" asChild><Link href={room.href}>Visit {room.title}</Link></Button>
        </div>}

        {/* Category filter chips */}
        <nav aria-label="Filter the calendar by room" className="mt-12 flex flex-wrap gap-2 justify-center">
          {FILTERS.map((f) => {
            const isActive = activeValue === f.value
            return (
              <Link
                key={f.value}
                href={f.href}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'px-4 py-2 rounded-full text-sm font-body transition-colors border',
                  isActive
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border text-muted-foreground hover:text-foreground hover:border-border/80 bg-card/50'
                )}
              >
                {f.label}
              </Link>
            )
          })}
        </nav>

        {(!filter || filter === "kitchen" || filter === "bar") && <div className="mt-12"><KitchenBarSeries /></div>}

        {/* Results */}
        <section className="mt-16" aria-labelledby="upcoming-events-title">
          <h2 id="upcoming-events-title" className="mb-6 font-heading text-3xl font-bold">Upcoming Events</h2>
          {events.length === 0 ? (
            <div className="border border-border rounded-xl p-12 text-center max-w-2xl mx-auto">
              <Calendar className="w-8 h-8 text-primary mx-auto mb-4" />
              <p className="font-heading text-xl text-foreground mb-2">
                {filter
                  ? 'No other dates on the calendar yet'
                  : 'No confirmed upcoming events yet'}
              </p>
              <p className="text-sm text-muted-foreground font-body max-w-md mx-auto">
                {filter ? (
                  <>
                    Check the full calendar for other rooms and upcoming dates.
                  </>
                ) : (
                  <>
                    Check back for new dates.
                  </>
                )}
              </p>
              {filter && (
                <div className="mt-6">
                  <Button variant="outline" asChild>
                    <Link href="/events">See all events</Link>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-8">
                <p className="text-sm text-muted-foreground font-body">
                  Showing {events.length}{' '}
                  {events.length === 1 ? 'event' : 'events'}
                  {filter && ` in ${FILTERS.find((f) => f.value === filter)?.label}`}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {events.map((event) => (
                  <EventCard key={event.id} event={event} />
                ))}
              </div>
            </>
          )}
        </section>
        {(!filter || filter === "stage") && <PastStageShows />}
        <SiteFeatures category={filter ?? undefined} />
      </div>
    </div>
  )
}
