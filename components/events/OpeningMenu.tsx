import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, LockKeyhole } from 'lucide-react'
import { OPENING_MENUS, type MenuGroup, type OpeningMenuRoom } from '@/lib/content/opening-menus'
import type { OpeningMenuAccess } from '@/lib/content/opening-menu-access'

function MenuItems({ group }: { group: MenuGroup }) {
  return (
    <div className="min-w-0">
      <h3 className="border-b border-primary/30 pb-3 font-heading text-2xl font-semibold text-foreground sm:text-3xl">{group.title}</h3>
      <dl className="divide-y divide-border">
        {group.items.map(item => (
          <div key={item.name} className="py-4 last:pb-0">
            <dt className="text-base font-semibold leading-snug text-foreground">
              {item.name}
              {item.note && <span className="ml-2 inline-block text-xs font-medium text-primary">{item.note}</span>}
            </dt>
            <dd className="mt-1 text-sm leading-relaxed text-muted-foreground sm:text-base">{item.description}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

// Server-rendered: do not send VIP ingredients or item names to an ineligible viewer.
export function OpeningMenu({ room, access }: { room: OpeningMenuRoom; access: OpeningMenuAccess }) {
  const menu = OPENING_MENUS[room]
  return (
    <section id="opening-menu" aria-labelledby="opening-menu-title" className="scroll-mt-24 border-y border-border bg-background px-4 py-10 sm:px-6 sm:py-16 lg:px-8">
      <div className="mx-auto max-w-6xl rounded-2xl border border-primary/30 bg-card p-1.5 sm:p-2">
        <div className="rounded-xl border border-primary/15">
          <div className="grid gap-8 rounded-t-xl border-b border-primary/25 bg-[radial-gradient(ellipse_at_top_right,hsl(var(--primary)/0.15),transparent_65%)] px-5 py-8 sm:px-10 sm:py-11 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)] lg:items-center lg:gap-12">
            <header>
              <Image src="/brand/cafe-sativa/official-v1.png" alt="" width={76} height={76} className="mb-4 h-[76px] w-[76px] object-contain" />
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Tenerife · Opening Menu Preview</p>
              <h2 id="opening-menu-title" className="mt-2 font-heading text-4xl font-bold leading-tight text-foreground sm:text-6xl">{menu.roomTitle}</h2>
              <p className="mt-2 font-heading text-xl text-primary sm:text-2xl">With {menu.host}</p>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">{menu.introduction}</p>
            </header>
            <div className="rounded-xl border border-primary/35 bg-background/70 p-5 sm:p-7">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">{menu.signature.note}</p>
              <h3 className="font-heading text-3xl font-semibold leading-tight text-foreground sm:text-4xl">{menu.signature.name}</h3>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">{menu.signature.description}</p>
            </div>
          </div>

          <div className="grid gap-x-12 gap-y-8 px-5 py-8 sm:grid-cols-2 sm:px-10 sm:py-10">
            {menu.groups.map(group => <MenuItems key={group.title} group={group} />)}
          </div>

          <section aria-label="VIP botanical tasting" className="mx-5 rounded-xl border border-primary/35 bg-background/60 p-5 sm:mx-10 sm:p-7">
            <p className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-primary"><LockKeyhole className="size-4" aria-hidden="true" /> VIP members only</p>
            {access === 'vip' ? (
              <>
                <MenuItems group={menu.vip} />
                <p className="mt-4 text-sm text-muted-foreground">Culinary botanical infusions. Preview only; not available to order.</p>
              </>
            ) : (
              <>
                <h3 className="font-heading text-2xl font-semibold">Botanical Tasting</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {access === 'unavailable' ? 'We couldn’t verify your membership right now.' : 'The botanical tasting preview is reserved for active VIP members.'}
                </p>
                {access === 'guest' && (
                  <Link href={`/auth/signin?next=${encodeURIComponent(`/${room}#opening-menu`)}`} prefetch={false} className="mt-3 inline-block text-sm font-semibold text-primary underline underline-offset-4">VIP sign-in</Link>
                )}
              </>
            )}
          </section>

          <footer className="flex flex-col gap-4 px-5 py-6 sm:px-10 md:flex-row md:items-center md:justify-between">
            <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">A preview for the planned Tenerife venue. Items may change and are not available to order.</p>
            <nav aria-label="More opening menus" className="flex flex-wrap gap-x-5 gap-y-3">
              <Link href={menu.companion.href} prefetch={false} className="inline-flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
                {menu.companion.label} <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
              </Link>
              {room !== 'cold-stoned' && (
                <Link href="/cold-stoned#opening-menu" prefetch={false} className="inline-flex items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
                  Cold Stoned gelato <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
                </Link>
              )}
            </nav>
          </footer>
        </div>
      </div>
    </section>
  )
}
