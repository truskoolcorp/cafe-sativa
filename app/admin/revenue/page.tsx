import 'server-only'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { isContentAdmin } from '@/lib/content/auth'
import { createAdminClient } from '@/lib/supabase/admin'
import { cookbookEdition, cookbookMerchant, cookbookTotals, reportingWindow, rowLimit } from '@/lib/content/revenue-dashboard'
import styles from './revenue.module.css'

export const dynamic = 'force-dynamic'
export const revalidate = 0
const usd = (n: number) => new Intl.NumberFormat('en-US', {style:'currency',currency:'USD'}).format(n/100)
const labels = {kitchen:'Kitchen page', saturday_kitchen_bar:'Saturday Kitchen & Bar',direct:'Direct or untagged'}
const metric = (n: number|null) => n===null ? 'Unavailable' : String(n)
const notice = 'Unavailable means the source could not be verified; it does not mean zero.'

export default async function RevenueDashboard({searchParams}: {searchParams: {days?: string|string[]}}) {
  // Before any service-role read. Do not rely on layout-render ordering.
  if (!await isContentAdmin()) notFound()
  const days = reportingWindow(searchParams.days)
  const now = new Date(), cut = new Date(now.getTime()-days*86400000).toISOString()
  const future = new Date(now.getTime()+30*86400000).toISOString()
  let retail: ReturnType<typeof cookbookTotals> = null
  let stripeAttached: number|null = null, published: number|null = null, dated: number|null = null
  try {
    const db = createAdminClient()
    const out = await Promise.allSettled([
      db.from('cookbook_orders').select('price_cents,state,source,stripe_payment_id',{count:'exact'})
        .eq('merchant_id',cookbookMerchant).eq('edition',cookbookEdition).eq('livemode',true)
        .in('state',['paid','refunded']).gte('created_at',cut).lt('created_at',now.toISOString()).limit(rowLimit+1),
      db.from('memberships').select('tier',{count:'exact',head:true}).eq('status','active').in('tier',['regular','vip'])
        .not('stripe_subscription_id','is',null).gt('current_period_end',now.toISOString()),
      db.from('content_items').select('status',{count:'exact',head:true}).eq('status','published').not('site_category','is',null)
        .gte('published_at',cut).lt('published_at',now.toISOString()),
      db.from('events').select('status',{count:'exact',head:true}).eq('status','scheduled').gte('starts_at',now.toISOString()).lt('starts_at',future),
    ])
    const [orders,members,items,events] = out.map(r=>r.status==='fulfilled'&&!r.value.error?r.value:null)
    if(orders) retail = cookbookTotals(orders.data,orders.count)
    stripeAttached=members?.count??null
    published=items?.count??null
    dated=events?.count??null
  } catch { /* Leave unverified sources explicitly unavailable. */ }
  return <main className={styles.main}>
    <nav aria-label="Admin navigation"><Link href="/admin">← Admin</Link><Link href="/admin/programming">Programming calendar</Link></nav>
    <p className={styles.overline}>Café Sativa · Admin only</p>
    <h1>Audience &amp; revenue</h1>
    <p>See what is measured, what is paying off, and what to test next.</p>
    <p className={styles.muted}>Live read at {now.toISOString().slice(0,16).replace('T',' ')} UTC. {notice}</p>
    <nav aria-label="Historic window">{[7,30,90].map(d=><Link aria-current={d===days?'page':undefined} href={`/admin/revenue?days=${d}`} key={d}>{d} days</Link>)}</nav>
    <h2>Verified site records</h2>
    <div className={styles.grid}>
      <section><h3>Cookbook catalog value retained</h3><strong>{retail?usd(retail.retainedCents):'Unavailable'}</strong>
        <p>Live orders opened in the selected {days} days, net of recorded full refunds. Not net receipts: taxes, fees, partial refunds, and other products are not included.</p></section>
      <section><h3>Stripe-linked active memberships</h3><strong>{metric(stripeAttached)}</strong>
        <p>Current Regular and VIP entitlements with a current period and Stripe subscription reference. Not proof of a collected invoice or renewal.</p></section>
      <section><h3>Website items published</h3><strong>{metric(published)}</strong><p>Website records in the last {days} days. Views and engagement aren’t implied by publication.</p></section>
      <section><h3>Upcoming dated event records</h3><strong>{metric(dated)}</strong><p>Scheduled database listings starting in the next 30 days. Excludes recurring calendar pages generated separately.</p></section>
    </div>
    <h2>Cookbook orders by checkout source</h2>
    <p>A checkout tag identifies the recorded navigation path, not who caused the sale or an advertising conversion.</p>
    {!retail ? <p>{notice}</p> : <div className={styles.table}><table>
      <thead><tr><th scope="col">Checkout source</th><th scope="col">Still paid</th><th scope="col">Fully refunded</th><th scope="col">Catalog value retained</th></tr></thead>
      <tbody>{retail.bySource.map(s=><tr key={s.source}><th scope="row">{labels[s.source]}</th><td>{s.paid}</td><td>{s.refunded}</td><td>{usd(s.retainedCents)}</td></tr>)}</tbody>
    </table></div>}
    <h2>Attribution &amp; next decisions</h2>
    <div className={styles.grid}>
      <section><h3>Audience retention</h3><strong>No verified series data</strong><p>Match watch minutes and average watch duration to the exact platform item, then compare like-for-like episodes at seven days. Downloads are not unique listeners.</p><a href="https://studio.youtube.com/channel/UCmtX5NDPrW0YVDGfhJtXwLQ/analytics">Café Sativa YouTube analytics ↗</a></section>
      <section><h3>Repeat revenue</h3><strong>Not reconciled</strong><p>Match subscription invoices, renewals and refunds to actual payments before calculating collected revenue or member retention.</p><a href="https://dashboard.stripe.com/acct_1GZMxgIDc7LlvDW9/payments">Stripe payments ↗</a></section>
      <section><h3>ROAS and ROI</h3><strong>Not measurable</strong><p>ROAS needs attributable conversion revenue and matched ad spend. ROI also needs verified production and other direct costs. Do not interpret missing data or free publishing as a return.</p><a href="https://app.metricool.com/planner/calendar?blogId=7605217">Café Sativa in Metricool ↗</a></section>
      <section><h3>Next controlled test</h3><strong>Measure one release</strong><p>Give the next confirmed Kitchen &amp; Bar feature a unique campaign link through checkout, record the published item, and compare seven-day listening or watch time, purchases, and matched cost. Improve the next hook or offer based on that evidence before increasing spend.</p></section>
    </div>
  </main>
}
