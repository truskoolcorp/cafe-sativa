import Image from 'next/image'
import Link from 'next/link'

export const COOKBOOK_PREVIEW = '/kitchen/five-tables-one-kitchen'
export const COOKBOOK_COVER = '/kitchen/five-tables-cover.webp'

export function KitchenCookbookCard({ source }: { source: 'kitchen' | 'saturday_kitchen_bar' }) {
  return (
    <section aria-labelledby="cookbook-title" className="mx-auto max-w-5xl px-4 py-9 sm:px-6 lg:px-8">
      <div className="grid items-center gap-6 rounded-2xl border border-primary/30 bg-card p-5 sm:grid-cols-[10rem_1fr] sm:p-8">
        <Image src={COOKBOOK_COVER} alt="A shared bean supper with bread, lemon and olive leaves" width={320} height={400} className="h-auto w-full rounded-lg" />
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-primary">From Andromeda’s Kitchen</p>
          <h2 id="cookbook-title" className="mt-2 font-heading text-3xl font-bold">Five Tables, One Kitchen</h2>
          <p className="mt-2 max-w-xl leading-relaxed text-muted-foreground">A bean pot from Ikaria, bread from Sardinia and three more tables to pull up a chair to. Meet Andromeda’s first cookbook: 20 plant-forward recipes, plus two menus for sharing.</p>
          <Link className="mt-4 inline-flex rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground focus-visible:ring-2 focus-visible:ring-primary" href={{ pathname: COOKBOOK_PREVIEW, query: { utm_source: 'cafe_sativa', utm_medium: 'internal', utm_campaign: 'five_tables_one_kitchen', utm_content: source } }}>Preview the cookbook</Link>
        </div>
      </div>
    </section>
  )
}
