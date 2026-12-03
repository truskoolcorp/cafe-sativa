import Link from 'next/link'
import Image from 'next/image'
import { ArrowUpRight } from 'lucide-react'

import { PUBLIC_ROOMS, type PublicRoom } from '@/lib/content/public-rooms'

const ROOM_CARDS = [
  { room: 'stage', eyebrow: 'Live performance', description: 'Interviews, acoustic sets, comedy and spoken word.' },
  { room: 'kitchen', eyebrow: 'Cooking and recipes', description: 'Find recipes, cook-alongs and guest-chef events.' },
  { room: 'cigar_lounge', eyebrow: 'Tastings and talks', description: 'Cigar craft and conversations with Don Aurelio.' },
  { room: 'gallery', eyebrow: 'Art and exhibitions', description: 'Discover original artwork and the stories behind it.' },
  { room: 'bar', eyebrow: 'Mixology', description: 'Learn to mix a balanced drink and find upcoming classes.' },
  { room: 'community', eyebrow: 'Conversation', description: 'Pull up a chair with Keith Ingram.' },
] satisfies Array<{ room: PublicRoom; eyebrow: string; description: string }>

export async function ExploreVenue() {
  return (
    <section className="py-24 md:py-32 bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <div className="max-w-2xl mb-16">
          <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold mb-3">
            Explore The Venue
          </p>
          <h2 className="font-heading text-4xl md:text-5xl font-bold text-foreground leading-tight">
            Six rooms, one evening.
          </h2>
          <p className="text-base md:text-lg text-muted-foreground font-body mt-4 leading-relaxed">
            Meet the hosts, pick a room, and see what’s on.
          </p>
        </div>

        {/* Room grid — 1 col mobile, 2 col tablet, 3 col desktop */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {ROOM_CARDS.map(({ room: key, ...card }) => {
            const room = PUBLIC_ROOMS[key]
            return (
            <Link
              key={room.href}
              href={room.href}
              className="group relative aspect-[4/3] overflow-hidden rounded-xl bg-card border border-border hover:border-primary/40 transition-all duration-300"
            >
              <Image
                src={room.image}
                alt=""
                fill
                sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                className="object-cover object-center motion-safe:transition-transform motion-safe:duration-700 motion-safe:group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-background via-background/50 to-background/20" />

              {/* Arrow indicator */}
              <div className="absolute top-4 right-4 w-9 h-9 rounded-full border border-primary/40 bg-background/60 backdrop-blur-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                <ArrowUpRight className="w-4 h-4 text-primary" />
              </div>

              <div className="absolute bottom-0 inset-x-0 p-6 space-y-1">
                <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold">
                  {card.eyebrow}
                </p>
                <h3 className="font-heading text-2xl font-bold text-foreground">
                  {room.title}
                </h3>
                <p className="text-sm text-muted-foreground font-body">
                  {card.description}
                </p>
              </div>
            </Link>
            )
          })}
        </div>
      </div>
    </section>
  )
}
