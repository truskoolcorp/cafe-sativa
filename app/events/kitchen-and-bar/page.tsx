import { KitchenCookbookCard } from '@/components/events/KitchenCookbookCard'
import Link from 'next/link'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { RoomRecipes } from '@/components/events/HospitalityRoom'
import { KitchenBarSeries } from '@/components/events/KitchenBarSeries'
import { BAR_RECIPES, KITCHEN_RECIPES } from '@/lib/content/room-recipes'
import { formatEventDate } from '@/lib/events'
import { findKitchenBar, kitchenBarUrl, SERIES_PATH, SERIES_TITLE, upcomingKitchenBar } from '@/lib/events/kitchen-bar-series'

export const dynamic = 'force-dynamic'
type PageProps = { searchParams: { date?: string | string[] } }

function resolvePairing(date: string | string[] | undefined, now: Date) {
  const slot = date === undefined ? upcomingKitchenBar(now, 1)[0] : findKitchenBar(date)
  if (!slot) notFound()
  const dish = KITCHEN_RECIPES.find(recipe => recipe.id === slot.dish)
  const drink = BAR_RECIPES.find(recipe => recipe.id === slot.drink)
  if (!dish || !drink) notFound()
  return { slot, dish, drink }
}

export function generateMetadata({ searchParams }: PageProps): Metadata {
  const { slot, dish, drink } = resolvePairing(searchParams.date, new Date())
  const title = `${SERIES_TITLE}: ${dish.title} + ${drink.title}`
  const description = `Free, self-guided recipe pairing for ${slot.date}. Make ${dish.title} and alcohol-free ${drink.title} at your own pace; no sign-in or livestream.`
  const url = 'https://www.cafe-sativa.com' + kitchenBarUrl(slot.date)
  // Do not invent dish imagery or reuse an unrelated or unverified share asset.
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, type: 'website', url },
    twitter: { card: 'summary', title, description },
  }
}

export default function KitchenBarPage({ searchParams }: PageProps) {
  const now = new Date()
  const { slot, dish, drink } = resolvePairing(searchParams.date, now)
  const when = formatEventDate(slot.startsAt)
  const isPast = Date.parse(slot.endsAt) <= now.getTime()
  const canSave = Date.parse(slot.startsAt) > now.getTime()
  return (
    <main className="min-h-screen bg-background pt-24">
      <div className="mx-auto max-w-5xl px-4 pb-10 sm:px-6 lg:px-8">
        <Link href="/events" className="text-sm font-semibold text-primary hover:underline">← All events</Link>
        <p className="mt-8 text-xs font-semibold uppercase tracking-widest text-primary">Weekly series · Free · Self-guided</p>
        <h1 className="mt-2 font-heading text-4xl font-bold sm:text-6xl">{SERIES_TITLE}</h1>
        <p className="mt-5 text-lg text-foreground">{dish.title} + {drink.title}</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {isPast ? 'Previous pairing' : 'Suggested start'}: <time dateTime={slot.startsAt}>{when.weekday}, {when.date} at {when.time}</time> · about 25 minutes
        </p>
        <p className="mt-5 max-w-2xl leading-relaxed text-muted-foreground">
          Cook from Andromeda’s Kitchen and make an alcohol-free drink from Laviche’s Bar. Read through both recipes first and gather what you need, then make the drink while the dish finishes or chills. Start whenever you like. There’s no livestream, ticket or sign-in.
        </p>
        <div className="mt-6 flex flex-wrap gap-4 text-sm font-semibold text-primary">
          <a href="#recipes" className="hover:underline">See ingredients and recipes ↓</a>
          {canSave && <a href={SERIES_PATH + '/calendar?date=' + slot.date} className="hover:underline">Add a calendar reminder</a>}
        </div>
      </div>
      <RoomRecipes title="This pairing’s recipes" recipes={[dish, drink]} />
      <KitchenCookbookCard source="saturday_kitchen_bar" />
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8"><KitchenBarSeries /></div>
    </main>
  )
}
