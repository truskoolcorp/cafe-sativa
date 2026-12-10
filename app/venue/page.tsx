import { SiteFeatures } from '@/components/events/SiteFeatures'
import Link from 'next/link'
export const dynamic='force-dynamic'
export default function VenueTours() {
 return <main className="max-w-7xl mx-auto px-4 pt-32 pb-20"><h1 className="font-heading text-4xl mb-6">Virtual venue tours</h1><p className="text-muted-foreground mb-6">Look around the Main Lounge, Courtyard and Cold Stoned gelato counter. These previews offer a first look at the Tenerife venue, planned for 2027. The opening date hasn’t been set.</p><div className="flex flex-wrap gap-x-6 gap-y-3"><Link className="text-primary underline" href="https://mall.truskool.net/cs-walkthrough.html?room=main-lounge-bar">Explore the Main Lounge in 3D</Link><Link className="text-primary underline" href="https://mall.truskool.net/cs-walkthrough.html?room=beach-courtyard">Explore the Courtyard in 3D</Link><Link className="text-primary underline" href="/events">See what’s on →</Link><Link className="text-primary underline" href="/cold-stoned">Preview the Cold Stoned gelato menu →</Link></div><SiteFeatures category="venue" /></main>
}
