import type { Metadata } from 'next'
import Link from 'next/link'
import { OpeningMenu } from '@/components/events/OpeningMenu'
import { readOpeningMenuAccess } from '@/lib/content/opening-menu-access'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Cold Stoned Gelato',
  description: 'Preview the planned Cold Stoned gelato and sorbet counter at Café Sativa Tenerife.',
  alternates: { canonical: 'https://www.cafe-sativa.com/cold-stoned' },
}

export default async function ColdStonedPage() {
  const menuAccess = await readOpeningMenuAccess(createClient())
  return (
    <main className="pt-24 sm:pt-28">
      <header className="mx-auto max-w-6xl px-4 pb-8 sm:px-6 lg:px-8">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-primary">Cold Stoned Gelato · Café Sativa</p>
        <h1 className="mt-3 font-heading text-5xl font-bold leading-tight sm:text-6xl">Chill Different.</h1>
        <p className="mt-4 max-w-xl leading-relaxed text-muted-foreground">A peek at the gelato counter planned for Tenerife. See what Freya has on the opening list, from our signature pineapple-lime sorbet to the tasting flight.</p>
        <Link href="https://mall.truskool.net/cs-walkthrough.html?room=cold-stoned" className="mt-4 mr-5 inline-block rounded-md border border-primary/40 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/10">Explore Cold Stoned in 3D</Link>
        <Link href="/venue" className="mt-4 inline-block text-sm font-semibold text-primary underline-offset-4 hover:underline">Explore the venue concept →</Link>
      </header>
      <OpeningMenu room="cold-stoned" access={menuAccess} />
    </main>
  )
}
