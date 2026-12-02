import Link from 'next/link'
import { BAR_RECIPES, KITCHEN_RECIPES } from '@/lib/content/room-recipes'
import { formatEventDate } from '@/lib/events'
import { SERIES_PATH, SERIES_TITLE, kitchenBarUrl, upcomingKitchenBar } from '@/lib/events/kitchen-bar-series'

export function KitchenBarSeries({ compact = false }: { compact?: boolean }) {
  const slots = upcomingKitchenBar(new Date(), compact ? 1 : 4)
  if (!slots.length) return null
  return (
    <section aria-labelledby="kitchen-bar-series" className="rounded-2xl border border-primary/30 bg-card px-5 py-7 sm:px-8">
      <p className="text-xs font-semibold uppercase tracking-widest text-primary">Weekly series · Free</p>
      <h2 id="kitchen-bar-series" className="mt-2 font-heading text-3xl font-bold">{SERIES_TITLE}</h2>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
        Set aside 25 minutes for a dish from The Kitchen and an alcohol-free pairing from The Bar. Saturday times are suggested starts; the recipes are yours to use anytime. This is self-guided, with no live host or sign-in required.
      </p>
      <ul className="mt-5 grid gap-3 sm:grid-cols-2">
        {slots.map(slot => {
          const dish = KITCHEN_RECIPES.find(recipe => recipe.id === slot.dish)
          const drink = BAR_RECIPES.find(recipe => recipe.id === slot.drink)
          if (!dish || !drink) return null
          const when = formatEventDate(slot.startsAt)
          return (
            <li key={slot.date}>
              <Link href={kitchenBarUrl(slot.date)} className="block h-full rounded-lg border border-border bg-background px-4 py-3 hover:border-primary focus-visible:ring-2 focus-visible:ring-primary">
                <time dateTime={slot.startsAt} className="text-xs font-semibold text-primary">
                  {when.weekdayShort}, {when.dateShort} · {when.time}
                </time>
                <span className="mt-1 block font-semibold">{dish.title} + {drink.title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">Recipes and prep →</span>
              </Link>
            </li>
          )
        })}
      </ul>
      {compact && <Link href={SERIES_PATH} className="mt-4 inline-block text-sm font-semibold text-primary hover:underline">See the series →</Link>}
    </section>
  )
}
