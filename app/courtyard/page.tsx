import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { formatEventDate, getUpcomingEvents } from '@/lib/events'
import { courtyardEventPath, courtyardShareUrl } from '@/lib/events/courtyard-policy'
import { courtyardAccess } from './access'
import { changeCourtyardSeat } from './actions'
import { ShareCourtyardEvent } from './ShareCourtyardEvent'
import { aftershowLinks } from './aftershow/data'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'The Courtyard',
  description: 'Find something to do together at Café Sativa.',
  robots: { index: false, follow: false },
}

const feedback: Readonly<Record<string, string>> = {
  saved: 'Saved to your plans.',
  removed: 'Removed from your plans.',
  unavailable: 'Could not update your plans. Please try again.',
  closed: 'This event isn’t open for new plans, or your access has changed.',
}

export default async function CourtyardPage({ searchParams }: { searchParams?: { seat?: string | string[] } }) {
  const access = await courtyardAccess()
  if (access.state === 'disabled') notFound()
  const isMember = access.state === 'member'
  const aftershows = access.state === 'member' && process.env.CS_COURTYARD_AFTERSHOW_ENABLED === 'true'
    ? await aftershowLinks(access) : []
  const upcoming = isMember ? await getUpcomingEvents({ limit: 12, futureOnly: true }) : []
  const events = upcoming.flatMap(event => {
    const path = courtyardEventPath(event.slug)
    const shareUrl = courtyardShareUrl(event.slug)
    return event.status === 'scheduled' && path && shareUrl ? [{ event, path, shareUrl }] : []
  })
  const seats = access.state === 'member' && events.length > 0
    ? await access.db.from('cs_courtyard_seats').select('event_id')
      .eq('user_id', access.user.id).in('event_id', events.map(row => row.event.id))
    : null
  const saved = new Set((seats?.data ?? []).map(row => row.event_id))
  const rawStatus = searchParams?.seat
  const status = typeof rawStatus === 'string' && Object.hasOwn(feedback, rawStatus) ? feedback[rawStatus] : undefined

  return <main className="mx-auto max-w-6xl px-4 pb-20 pt-24 sm:px-8 sm:pt-28">
    <header className="relative isolate overflow-hidden rounded-3xl border bg-card px-6 py-10 sm:px-12 sm:py-16">
      {isMember && <>
        <Image src="/references/2026-10-10/courtyard-design-v1.jpg" alt="" fill sizes="(max-width: 1152px) 100vw, 1152px"
          className="-z-20 object-cover object-[50%_56%]" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-black via-black/80 to-black/35" />
      </>}
      <p className={`text-xs font-semibold uppercase tracking-[0.3em] ${isMember ? 'text-amber-100' : 'text-primary'}`}>Café Social · Private pilot</p>
      <h1 className={`mt-3 font-heading text-4xl sm:text-6xl ${isMember ? 'text-white' : ''}`}>The Courtyard</h1>
      <p className={`mt-4 max-w-md text-base sm:text-lg ${isMember ? 'text-stone-100' : 'text-muted-foreground'}`}>
        Find something worth showing up for. Save it to your plans and bring a friend along.
      </p>
    </header>

    {access.state === 'signed-out' && <section className="mt-8 rounded-2xl border bg-card p-6">
      <h2 className="font-heading text-2xl">Have an invitation?</h2>
      <p className="mt-2 text-muted-foreground">Sign in with the Café Sativa account invited to the pilot.</p>
      <Link className="mt-4 inline-block font-semibold text-primary underline" href="/auth/signin?redirect=%2Fcourtyard">Sign in</Link>
    </section>}

    {access.state === 'invitation-required' && <section className="mt-8 rounded-2xl border bg-card p-6">
      <h2 className="font-heading text-2xl">The pilot is invite-only</h2>
      <p className="mt-2 text-muted-foreground">Your account doesn’t have an invitation yet. The public Café calendar is still open.</p>
      <Link className="mt-4 inline-block font-semibold text-primary underline" href="/events">Browse public events</Link>
    </section>}

    {access.state === 'unavailable' && <p role="status" className="mt-8 rounded-2xl border p-6">The Courtyard is temporarily unavailable.</p>}

    {isMember && <section className="mt-9" aria-labelledby="seat-heading">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Meet me at the Café</p>
      <h2 className="mt-2 font-heading text-3xl" id="seat-heading">Save Me a Seat</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        A saved seat is private and is just a plan, not a reservation or ticket. Shared links open the event’s public page. Its access rules still apply.
      </p>
      {status && <p role="status" className="mt-4 rounded-lg border px-4 py-3 text-sm">{status}</p>}
      {seats?.error && <p role="status" className="mt-4 text-sm">Your saved plans couldn’t be loaded. Sharing and event details are still available.</p>}
      {events.length > 0 ? <ul className="mt-6 grid gap-4 md:grid-cols-2">
        {events.map(({ event, path, shareUrl }) => {
          const date = formatEventDate(event.starts_at)
          const isSaved = saved.has(event.id)
          return <li key={event.id} className="rounded-2xl border bg-card p-5 sm:p-6">
            <time className="text-sm text-muted-foreground" dateTime={event.starts_at}>{date.dateShort} · {date.time}</time>
            <h3 className="mt-2 font-heading text-xl"><Link className="hover:underline" href={path}>{event.title}</Link></h3>
            {event.subtitle && <p className="mt-1 text-sm text-muted-foreground">{event.subtitle}</p>}
            <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
              {!seats?.error && <form action={changeCourtyardSeat}>
                <input type="hidden" name="eventId" value={event.id} />
                <button className="rounded-lg border border-primary px-3 py-2 text-sm font-medium text-primary hover:bg-primary/10"
                  name="intent" value={isSaved ? 'remove' : 'save'} aria-label={`${isSaved ? 'Remove' : 'Save seat for'} ${event.title}`}>
                  {isSaved ? 'Remove from plans' : 'Save a seat'}
                </button>
              </form>}
              <ShareCourtyardEvent title={event.title} url={shareUrl} />
            </div>
          </li>
        })}
      </ul> : <div className="mt-6 rounded-2xl border bg-card p-6">
        <h3 className="font-heading text-xl">Nothing to save right now</h3>
        <p className="mt-2 text-muted-foreground">Eligible events will appear here when they’re on the calendar. In the meantime, the Café is open to explore.</p>
      </div>}
      <nav className="mt-8 flex flex-wrap gap-6 text-sm font-medium text-primary" aria-label="More Café Sativa">
        <Link className="underline underline-offset-4" href="/events">Café calendar</Link>
        <Link className="underline underline-offset-4" href="/stage">The Stage</Link>
        <Link className="underline underline-offset-4" href="/lounge">Member Lounge</Link>
      </nav>
    </section>}
    {aftershows.length > 0 && <section className="mt-9 rounded-2xl border bg-card p-6">
      <h2 className="font-heading text-2xl">After the Show</h2>
      <p className="mt-2 text-sm text-muted-foreground">Come back after the event and tell us what stayed with you.</p>
      <ul className="mt-4 space-y-3">
        {aftershows.map(thread => <li key={thread.slug}>
          <Link className="font-medium text-primary underline" href={`/courtyard/aftershow/${thread.slug}`}>{thread.title}</Link>
        </li>)}
      </ul>
    </section>}
  </main>
}
