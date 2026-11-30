import { SiteFeatures } from '@/components/events/SiteFeatures'
import { VenueWalkthrough } from '@/components/home/VenueWalkthrough'
import { Hero } from '@/components/home/Hero'
import { ExploreVenue } from '@/components/home/ExploreVenue'
import { ThisWeek } from '@/components/home/ThisWeek'
import { MembershipTeaser } from '@/components/home/MembershipTeaser'
import { NeverMiss } from '@/components/home/NeverMiss'
import { getFeaturedEvent, getUpcomingEvents } from '@/lib/events'

// Server component. We run the Supabase queries here so the first
// paint already has the event list rendered — no client-side loading
// spinner on the homepage. Marked `force-dynamic` because `access`
// is user-dependent and we don't want Next caching one visitor's
// ticket state as the default for everyone.
export const dynamic = 'force-dynamic'

export default async function HomePage() {
  const [featured, upcoming] = await Promise.all([
    getFeaturedEvent(),
    getUpcomingEvents({ limit: 6, futureOnly: true }),
  ])

  return (
    <>
      <Hero featured={featured} />
      <VenueWalkthrough />
      <ExploreVenue />
      <div className="max-w-7xl mx-auto px-4 pb-12"><SiteFeatures category="venue" /></div>
      <ThisWeek events={upcoming} />
      <MembershipTeaser />
      <NeverMiss />
    </>
  )
}
