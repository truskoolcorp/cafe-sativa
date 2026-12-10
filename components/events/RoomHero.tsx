import Image from 'next/image'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import { PUBLIC_ROOMS, roomEventsHref, roomHostAccess, type PublicRoom } from '@/lib/content/public-rooms'

const twinStops: Record<PublicRoom, string> = {
  stage: 'stage',
  kitchen: 'show-kitchen',
  bar: 'main-lounge-bar',
  cigar_lounge: 'cigar-lounge',
  gallery: 'gallery',
  community: 'at-the-table',
}

/** One photograph and one typographic hierarchy; never place copy over a face. */
export function RoomHero({ room, tagline, description, children }: {
  room: PublicRoom
  tagline: string
  description: string
  children?: ReactNode
}) {
  const identity = PUBLIC_ROOMS[room]
  const hostAccess = roomHostAccess(room)
  return (
    <section aria-labelledby="room-title" data-room-hero={room} className="border-b border-border bg-card/30 pt-24 pb-9 sm:pt-28 sm:pb-12 lg:pt-32 lg:pb-16">
      <div className="mx-auto grid max-w-7xl items-center gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] lg:gap-10 lg:px-8">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">{identity.title}</p>
          <h1 id="room-title" className="mt-4 font-heading text-4xl font-bold leading-tight text-foreground sm:text-5xl xl:text-6xl">{tagline}</h1>
          <p className="mt-4 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">{description}</p>
        </div>
        <figure className="overflow-hidden rounded-xl border border-border bg-background">
          <div className="relative aspect-video">
            <Image src={identity.image} alt={identity.alt} fill priority sizes="(min-width: 1280px) 740px, (min-width: 1024px) 58vw, 100vw" className="object-cover object-top" />
          </div>
          <figcaption className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
            <span className="mr-2 text-xs uppercase tracking-widest text-primary">{room === 'gallery' ? 'Curated by' : 'Hosted by'}</span>
            {identity.host}
          </figcaption>
        </figure>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 lg:col-span-2">
          <Link href={hostAccess.href} className="inline-flex items-center gap-2 rounded-md border border-primary/40 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/10">
            {hostAccess.label} <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link href={`https://mall.truskool.net/cs-walkthrough.html?room=${twinStops[room]}`} className="inline-flex items-center gap-2 rounded-md border border-primary/40 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/10">
            Explore this room in 3D <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          {children}
          <Link href={roomEventsHref(room)} className="inline-flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
            {identity.title} calendar <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}
