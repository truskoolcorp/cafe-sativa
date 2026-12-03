import Link from 'next/link'
import Image from 'next/image'
import { formatEventDate } from '@/lib/events'
import { pastStageShows } from '@/lib/events/past-stage-shows'

export function PastStageShows() {
  const shows = pastStageShows()
  if (!shows.length) return null

  return (
    <section id="past-shows" aria-labelledby="past-shows-title" className="mt-14 scroll-mt-24 border-t border-border pt-10">
      <h2 id="past-shows-title" className="font-heading text-3xl font-bold">Past Shows</h2>
      <p className="mt-3 text-muted-foreground">Revisit premieres from The Stage. Recording access varies by show.</p>
      <div className="mt-6 grid gap-5 md:grid-cols-2">
        {shows.map((show) => (
          <article key={show.href} className="overflow-hidden rounded-xl border border-border bg-card/40">
            {show.image && <div className="relative aspect-[2/1] border-b border-border">
              <Image src={show.image} alt="" fill sizes="(min-width: 768px) 50vw, 100vw" className={show.vip ? "object-cover object-top" : "object-contain"} />
            </div>}
            <div className="p-5 sm:p-6">
              <time dateTime={show.startsAt} className="text-sm font-semibold text-primary">{formatEventDate(show.startsAt).date}</time>
              <h3 className="mt-2 font-heading text-2xl font-bold">{show.title}</h3>
              <p className="mt-2 text-muted-foreground">{show.description}</p>
              <div className="mt-5 flex flex-wrap gap-5 text-sm font-semibold text-primary">
                <Link href={show.href} className="underline underline-offset-4">{show.action}</Link>
                {show.vip && <Link href="/vip/recordings" className="underline underline-offset-4">Browse VIP recordings</Link>}
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
