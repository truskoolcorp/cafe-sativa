import { ContentVideo } from './ContentVideo'
import { canDownloadContentMedia } from '@/lib/content/media-access'
import { getSiteContent } from '@/lib/content/site'
import { roomFeatureCards } from '@/lib/content/room-feature-cards'

export async function SiteFeatures({ category }: { category?: string }) {
  let items: Awaited<ReturnType<typeof getSiteContent>>
  try { items = await getSiteContent(category) }
  catch { return <p role="status">Online features are temporarily unavailable. Please try again shortly.</p> }

  const cards = roomFeatureCards(items)
  if (!cards.length) return null
  const allowDownload = cards.some(({ item }) => item.media_url) && await canDownloadContentMedia()
  return (
    <section className="mt-12" aria-label="Online features">
      <h2 className="font-heading text-3xl mb-6">Explore online</h2>
      <div className={cards.length === 1 ? 'max-w-3xl' : 'grid gap-6 md:grid-cols-2'}>
        {cards.map(({ item, overview }) => {
          const label = (item.site_category === 'stage' && item.title === 'The Stage room preview') ||
            (item.site_category === 'gallery' && item.title === 'The Gallery room preview')
            ? 'Room preview' : item.site_category?.replaceAll('_', ' ') ?? 'Café Sativa'
          return (
            <article key={item.id} id={`feature-${item.id}`} className="scroll-mt-24 border border-border bg-card rounded-xl p-6">
              {overview.id !== item.id && <span id={`feature-${overview.id}`} className="block scroll-mt-24" aria-hidden="true" />}
              <p className="text-primary text-sm mb-2">{label} · {item.released ? 'Available now' : 'Coming soon'}</p>
              <h3 className="text-xl font-heading mb-4">{overview.title}</h3>
              {!item.media_url && item.cover_url && <img src={item.cover_url} alt={`${label} cover`} className="w-full max-h-[480px] object-cover rounded-lg mb-4" />}
              {!item.released && <p className="mb-4 font-semibold">{item.release_at ? `Releases ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.release_at))} (Chicago time)` : 'Release date to be confirmed'}</p>}
              {item.media_url && <ContentVideo src={item.media_url} allowDownload={allowDownload} poster={item.cover_url ?? undefined} />}
              <div className="whitespace-pre-line leading-relaxed text-muted-foreground">{overview.copy_final}</div>
            </article>
          )
        })}
      </div>
    </section>
  )
}
