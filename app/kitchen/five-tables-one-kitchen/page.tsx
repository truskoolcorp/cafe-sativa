import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { COOKBOOK_COVER, COOKBOOK_PREVIEW } from '@/components/events/KitchenCookbookCard'
import { commerceConfig, cookbookSource } from '@/lib/cookbook/policy'
import { cookbookRequestUrl } from '@/lib/cookbook/request-url'

export const dynamic='force-dynamic'

export const metadata: Metadata = {
  title: 'Five Tables, One Kitchen by Andromeda Zouganelis',
  description: 'Preview Andromeda’s first Café Sativa Kitchen cookbook: 20 plant-forward recipes inspired by five food traditions.',
  alternates: { canonical: 'https://www.cafe-sativa.com' + COOKBOOK_PREVIEW },
}

const tables = [
  ['Ikaria', 'The good sense of a bean pot'],
  ['Sardinia', 'Bread, grain and a little patience'],
  ['Okinawa', 'Bitter, sweet, bright'],
  ['Nicoya', 'Make tomorrow’s rice today'],
  ['Loma Linda', 'What the orchard brings'],
] as const

export default function CookbookPreviewPage({searchParams}:{searchParams:{from?:string|string[];checkout?:string}}) {
  const c=commerceConfig(process.env,cookbookRequestUrl())
  const source=cookbookSource(searchParams.from)
  return (
    <main className="mx-auto max-w-5xl px-4 pb-20 pt-24 sm:px-6 lg:px-8">
      <Link href="/kitchen" className="text-sm font-semibold text-primary hover:underline">← Back to The Kitchen</Link>
      <div className="mt-8 grid items-center gap-8 md:grid-cols-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">The Kitchen · Vol. 01</p>
          <h1 className="mt-3 font-heading text-4xl font-bold sm:text-6xl">Five Tables, One Kitchen</h1>
          <p className="mt-3 text-lg font-semibold">Andromeda Zouganelis</p>
          <p className="mt-4 leading-relaxed text-muted-foreground">Twenty plant-forward recipes inspired by five food traditions, with a working pantry and two menus for good company.</p>
          <p className="mt-3 text-sm text-muted-foreground">{c?.sell ? (c.live ? 'Free preview. Full cookbook available as a digital PDF.' : 'Local test only. Checkout delivers a dummy PDF.') : 'Free preview. The full cookbook isn’t on sale yet.'}</p>
          {c?.sell && <form method="post" action={'/api/cookbook/checkout?from='+source} className="mt-4">
            <button type="submit" className="rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground">{c.live?'Buy the cookbook':'Test checkout'} · {(c.cents/100).toLocaleString('en-US',{style:'currency',currency:'USD'})}</button>
          </form>}
          {searchParams.checkout==='expired' && c?.sell && <p className="mt-3 text-sm">That checkout expired. You can try again.</p>}
          {c && <Link className="mt-4 inline-block text-sm font-semibold text-primary hover:underline" href={COOKBOOK_PREVIEW+'/order'}>Find my cookbook</Link>}
        </div>
        <Image src={COOKBOOK_COVER} alt="A shared bean supper with bread, lemon and olive leaves" width={900} height={1125} className="h-auto w-full rounded-xl" />
      </div>
      <section className="mt-12 rounded-xl border border-border bg-card p-5 sm:p-8" aria-labelledby="cookbook-excerpt">
        <p className="text-xs font-semibold uppercase tracking-widest text-primary">A taste of Ikaria</p>
        <h2 id="cookbook-excerpt" className="mt-2 font-heading text-2xl font-bold sm:text-3xl">Black-eyed peas, tomato &amp; chard</h2>
        <blockquote className="mt-4 text-lg leading-relaxed text-muted-foreground">“A lemon is not decoration. In a pot of beans like this, it is the last seasoning, and usually the one that wakes everybody up.”</blockquote>
      </section>
      <section className="mt-10" aria-labelledby="cookbook-contents">
        <h2 id="cookbook-contents" className="font-heading text-2xl font-bold">Find your table</h2>
        <ul className="mt-4 grid gap-2 sm:grid-cols-2">
          {tables.map(([place, note]) => <li key={place} className="rounded-lg border border-border p-3"><strong>{place}</strong><span className="mt-1 block text-muted-foreground">{note}</span></li>)}
        </ul>
      </section>
      <Link href="/events/kitchen-and-bar" className="mt-8 inline-flex font-semibold text-primary hover:underline">Try a Saturday Kitchen × Bar pairing →</Link>
    </main>
  )
}
