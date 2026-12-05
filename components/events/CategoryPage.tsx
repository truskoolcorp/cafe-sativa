import { RoomHero } from '@/components/events/RoomHero'
import { SiteFeatures } from '@/components/events/SiteFeatures'
import { EventCard } from '@/components/events/EventCard'
import Link from 'next/link'
import { Calendar } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { EventRow } from '@/lib/events'
import type { PublicRoom } from '@/lib/content/public-rooms'

type CategoryPageProps = {
  category: PublicRoom
  /** Bold tagline — one short sentence. */
  tagline: string
  /** Paragraph describing the room and its vibe. */
  description: string
  /** Upcoming events already filtered by this category. */
  events: EventRow[]
  /**
   * When true, events that require VIP membership get the locked-
   * card overlay. Used on /cigar-lounge where much of the
   * programming is members-only but we still want to tease it.
   */
  vipGateEnabled?: boolean
  /** Called-out extra section above the grid, optional. */
  intro?: React.ReactNode
  heroActions?: React.ReactNode
  beforeSchedule?: React.ReactNode
  recurringProgram?: React.ReactNode
  scheduleTitle?: string
  emptySchedule?: string
  /** Optional section rendered after the event grid (e.g. a podcast band). */
  afterContent?: React.ReactNode
}

export async function CategoryPage({
  category,
  tagline,
  description,
  events,
  vipGateEnabled = false,
  intro,
  heroActions,
  beforeSchedule,
  afterContent,
  recurringProgram,
  scheduleTitle,
  emptySchedule,
}: CategoryPageProps) {
  return (
    <>
      <RoomHero room={category} tagline={tagline} description={description}>{heroActions}</RoomHero>

      {/* Optional intro block (e.g. "Join VIP for full access") */}
      {intro && (
        <section className="border-t border-border bg-card/30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            {intro}
          </div>
        </section>
      )}

      {beforeSchedule}

      {/* Event grid */}
      <section id="room-schedule" className="scroll-mt-24 py-16 md:py-24 bg-background">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          {recurringProgram && <div className="mb-12">{recurringProgram}</div>}
          {events.length === 0 ? (
            <div className="border border-border rounded-xl p-12 text-center max-w-2xl mx-auto">
              <Calendar className="w-8 h-8 text-primary mx-auto mb-4" />
              <p className="font-heading text-xl text-foreground mb-2">
                New programming coming soon
              </p>
              <p className="text-sm text-muted-foreground font-body max-w-md mx-auto">
                {emptySchedule ?? 'There are no upcoming sessions for this room on the calendar yet.'}
              </p>
              <div className="mt-6">
                <Button variant="outline" asChild>
                  <Link href="/events">See full schedule</Link>
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 mb-10">
                <h2 className="font-heading text-3xl font-bold text-foreground">
                  {scheduleTitle ?? "Upcoming"}
                </h2>
                <p className="text-sm text-muted-foreground font-body">
                  {events.length} {events.length === 1 ? 'show' : 'shows'} scheduled
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {events.map((event) => {
                  const isVipOnly =
                    vipGateEnabled &&
                    event.access === 'purchase_required' &&
                    event.free_for_tiers?.length === 1 &&
                    event.free_for_tiers[0] === 'vip'
                  return (
                    <EventCard
                      key={event.id}
                      event={event}
                      vipGated={isVipOnly}
                    />
                  )
                })}
              </div>
            </>
          )}
          <SiteFeatures category={category} />
        </div>
      </section>

      {/* Optional section after the grid (e.g. a podcast "Listen" band) */}
      {afterContent}
    </>
  )
}
