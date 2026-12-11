'use client'

export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Check, X, Sparkles, AlertCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { createMembershipStateLoader } from '@/lib/membership-state-loader'
import { annualMembershipEnabled, MEMBERSHIP_OFFER_CENTS, type MembershipCadence } from '@/lib/membership-offers'
import { MEMBER_COPY } from '@/lib/membership-copy'
import { vipReplayCheckoutSuffix, vipReplayHref, vipReplayId, vipReplayMembershipHref } from '@/lib/events/vip-replay-selection'

/**
 * /membership — the full tier feature matrix and paid-tier checkout.
 *
 * This page inherits the Navbar and Footer from the root layout, so
 * the prior duplicate <header> is gone. The three pricing cards
 * match the home page's MembershipTeaser visually but add a feature
 * comparison matrix below — this is where visitors go when the
 * teaser on / wasn't enough to close them.
 *
 * Preserved logic from the previous version:
 *
 *  1. Auth state with live subscription — reflects sign-in/out
 *     without reload
 *  2. members_v lookup for current tier + renewal date
 *  3. /auth/signin?redirect=...&intent=<tier> redirect dance —
 *     unauth users clicking a tier bounce through signin and
 *     auto-resume checkout on return
 *  4. Stripe redirect banner via ?success=1&tier=<tier>
 *  5. Cancel banner via ?canceled=1
 *
 * Visual changes:
 *
 *  - Semantic shadcn tokens (primary, card, muted, border) instead
 *    of hardcoded hex
 *  - Featured tier (Regular) marked with a "MOST POPULAR" ribbon
 *    like the home teaser, for consistency
 *  - Feature matrix below the cards — eight feature rows × three
 *    tiers, showing exactly what each tier unlocks, with checkmarks
 *    and × marks for clarity
 */

type Tier = 'regular' | 'vip'

type MembershipState = {
  tier: 'explorer' | 'regular' | 'vip'
  status: 'active' | 'canceled' | 'past_due' | 'incomplete'
  currentPeriodEnd: string | null
}

// ─── Feature matrix data ─────────────────────────────────────────
// The source of truth for what each tier includes. Used both by the
// "highlights" bullets on each card AND by the comparison matrix at
// the bottom. Keeping it in one place means when we add a benefit
// we only edit once.
const FEATURES = [
  {
    label: 'Explore the virtual venue',
    explorer: true,
    regular: true,
    vip: true,
  },
  {
    label: 'Talk to AI hosts (Laviche, Ginger, Ahnika)',
    explorer: 'Single session',
    regular: '90-day memory',
    vip: '365-day memory',
  },
  {
    label: 'Buy individual tickets to eligible events',
    explorer: true,
    regular: true,
    vip: true,
  },
  {
    label: MEMBER_COPY.regular.eventBenefit,
    explorer: false,
    regular: true,
    vip: true,
  },
  {
    label: 'VIP access to eligible confirmed events',
    explorer: false,
    regular: false,
    vip: true,
  },
  {
    label: 'Guest Q&A priority (when offered)',
    explorer: false,
    regular: false,
    vip: true,
  },
  {
    label: 'Cigar Lounge sessions (when confirmed)',
    explorer: false,
    regular: false,
    vip: true,
  },
  {
    label: 'Physical opening access (not yet confirmed)',
    explorer: false,
    regular: 'To be announced',
    vip: 'To be announced',
  },
] as const

type TierKey = 'explorer' | 'regular' | 'vip'

type TierCard = {
  id: TierKey
  name: string
  price: string
  cadence: string
  description: string
  highlights: string[]
  featured?: boolean
}

const TIERS: TierCard[] = [
  {
    id: 'explorer',
    name: 'Explorer',
    price: '$0',
    cadence: 'forever',
    description: MEMBER_COPY.explorer.description,
    highlights: [
      'Explore the virtual venue',
      MEMBER_COPY.explorer.eventBenefit,
      'Chat with our AI hosts',
    ],
  },
  {
    id: 'regular',
    name: 'Regular',
    price: '$9.99',
    cadence: 'per month',
    description: MEMBER_COPY.regular.description,
    highlights: [
      MEMBER_COPY.regular.eventBenefit,
      'Event availability announced separately',
      MEMBER_COPY.regular.memory,
    ],
    featured: true,
  },
  {
    id: 'vip',
    name: 'VIP',
    price: '$24.99',
    cadence: 'per month',
    description: MEMBER_COPY.vip.description,
    highlights: [
      MEMBER_COPY.vip.eventBenefit,
      MEMBER_COPY.vip.priority,
      MEMBER_COPY.vip.memory,
    ],
  },
]

function MembershipInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const successTier = searchParams.get('success') === '1' ? searchParams.get('tier') : null
  const wasCanceled = searchParams.get('canceled') === '1'
  const checkoutSessionId = searchParams.get('session_id')
  const selectedReplay = vipReplayId(searchParams.get('show'))
  const checkoutReplay = successTier === 'vip' ? selectedReplay : null
  const replayHref = vipReplayHref(selectedReplay)
  const [confirmingCheckout, setConfirmingCheckout] = useState(false)

  const [authLoaded, setAuthLoaded] = useState(false)
  const [isSignedIn, setIsSignedIn] = useState(false)
  const [email, setEmail] = useState<string | null>(null)
  const [membership, setMembership] = useState<MembershipState | null>(null)
  const [isContentAdmin, setIsContentAdmin] = useState(false)
  const [loadingTier, setLoadingTier] = useState<Tier | null>(null)
  const [cadence, setCadence] = useState<MembershipCadence>('monthly')
  const [error, setError] = useState<string | null>(null)

  // Load auth + membership state, with live subscription so sign-in
  // from another tab reflects here without a refresh.
  useEffect(() => {
    let mounted = true
    let authEventSeen = false
    const supabase = createClient()
    const membershipLoader = createMembershipStateLoader<MembershipState>(
      async userId => {
        const { data: memberRow, error } = await supabase.from('members_v')
          .select('tier, status, current_period_end').eq('id', userId).maybeSingle()
        if (error || !memberRow) return null
        return { tier: memberRow.tier, status: memberRow.status, currentPeriodEnd: memberRow.current_period_end }
      },
      value => { if (mounted) setMembership(value) },
    )
    function applyUser(user: { id: string; email?: string; app_metadata?: Record<string, unknown> } | null) {
      if (!mounted) return
      setIsSignedIn(Boolean(user))
      setEmail(user?.email ?? null)
      setIsContentAdmin(user?.app_metadata?.cafe_sativa_admin === true)
      membershipLoader.load(user?.id ?? null)
      setAuthLoaded(true)
    }
    // Subscribe before the initial lookup; an older lookup cannot overwrite an auth event.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventSeen = true
      applyUser(session?.user ?? null)
    })
    void supabase.auth.getUser().then(({ data, error }) => {
      if (!authEventSeen) applyUser(error ? null : data.user)
    }).catch(() => {
      if (!authEventSeen) applyUser(null)
    })

    return () => {
      mounted = false
      membershipLoader.dispose()
      subscription.unsubscribe()
    }
    // Re-run after Stripe redirect so the membership row refreshes
    // (successTier transitions from null → 'regular'/'vip' when we
    // land back here from Stripe).
  }, [successTier])

  async function confirmCheckout() {
    if (!checkoutSessionId || confirmingCheckout) return
    setConfirmingCheckout(true)
    setError(null)
    try {
      const response = await fetch('/api/membership/confirm', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: checkoutSessionId }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result.synchronized !== true) {
        setError(result.error || 'Could not confirm membership. Please retry.')
        return
      }
      // Load the account afresh so access reflects the server-verified state.
      window.location.assign(checkoutReplay ? vipReplayHref(checkoutReplay) : '/account')
    } catch {
      setError('Could not confirm membership. Please retry.')
    } finally {
      setConfirmingCheckout(false)
    }
  }

  async function startCheckout(tier: Tier, selectedCadence: MembershipCadence) {
    if (isContentAdmin) { router.push('/admin/content'); return }
    setError(null)
    const params = new URLSearchParams({ intent: tier, cadence: selectedCadence })
    const release = searchParams.get('release')
    if (release) params.set('release', release)
    if (tier === 'vip' && selectedReplay) params.set('show', selectedReplay)
    const signIn = `/auth/signin?redirect=${encodeURIComponent(`/membership?${params}`)}`

    // Not signed in: bounce through signin and come back here.
    // Intent carries the tier so we know what to auto-resume.
    if (!isSignedIn) {
      router.push(signIn)
      return
    }

    setLoadingTier(tier)

    try {
      const res = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, cadence: selectedCadence, releaseSlug: release || undefined, show: tier === 'vip' ? selectedReplay ?? undefined : undefined }),
      })

      const data = await res.json().catch(() => ({}))

      if (res.status === 401 || data?.code === 'not_authenticated') {
        setLoadingTier(null)
        router.push(signIn)
        return
      }

      if (!res.ok) {
        setError(data?.error || 'Checkout failed.')
        setLoadingTier(null)
        return
      }

      if (!data?.url) {
        setError('Checkout couldn’t open. Please try again in a moment.')
        setLoadingTier(null)
        return
      }

      window.location.href = data.url
    } catch (err) {
      console.error(err)
      setError('Checkout couldn’t open. Please try again in a moment.')
      setLoadingTier(null)
    }
  }

  // Auto-resume checkout when we bounced through signin. The intent
  // param persists through Supabase's auth flow via the redirect URL.
  useEffect(() => {
    const intent = searchParams.get('intent') as Tier | null
    if (authLoaded && isSignedIn && !isContentAdmin && (intent === 'regular' || intent === 'vip')) {
      // Drop the intent param so refresh doesn't re-trigger
      router.replace(vipReplayMembershipHref(selectedReplay))
      const requestedCadence = searchParams.get('cadence')
      if (requestedCadence !== null && requestedCadence !== 'monthly' && requestedCadence !== 'annual') {
        setError('Choose monthly or yearly billing to continue.')
        return
      }
      const resumed = requestedCadence ?? 'monthly'
      if (resumed === 'annual' && annualMembershipEnabled()) setCadence('annual')
      startCheckout(intent, resumed)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoaded, isSignedIn, isContentAdmin])

  const currentTierLabel =
    membership?.tier === 'vip'
      ? 'VIP'
      : membership?.tier === 'regular'
        ? 'Regular'
        : membership?.tier === 'explorer'
          ? 'Explorer (free)'
          : null

  const isActiveMember =
    membership &&
    (membership.tier === 'regular' || membership.tier === 'vip') &&
    membership.status === 'active'

  const renewalDate = membership?.currentPeriodEnd
    ? new Date(membership.currentPeriodEnd).toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      })
    : null

  // Render a feature-matrix cell. Three shapes: boolean → ✓/×,
  // string → small label, everything else → em-dash.
  function featureCell(value: string | boolean) {
    if (value === true) {
      return <Check className="w-4 h-4 text-primary mx-auto" aria-label="Included" />
    }
    if (value === false) {
      return <X className="w-4 h-4 text-muted-foreground/40 mx-auto" aria-label="Not included" />
    }
    return (
      <span className="text-xs text-foreground font-body font-semibold">
        {value}
      </span>
    )
  }

  // Button state + copy for a given tier card. Extracted because
  // the conditional logic is getting knotty (current tier vs
  // downgrade vs upgrade vs first purchase).
  function tierCTA(tier: TierCard) {
    if (isContentAdmin) return <Button variant="outline" asChild><Link href="/admin/content">Open content review</Link></Button>
    if (tier.id === 'explorer') {
      if (isSignedIn) {
        return (
          <Button variant="outline" className="w-full" disabled>
            {membership?.tier === 'explorer' ? 'Your current tier' : 'Included'}
          </Button>
        )
      }
      return (
        <Button variant="outline" className="w-full" asChild>
          <Link href={selectedReplay ? `/auth/signup?next=${encodeURIComponent(vipReplayMembershipHref(selectedReplay))}` : '/auth/signup'}>Sign up free</Link>
        </Button>
      )
    }

    const paidTier = tier.id as Tier

    if (isActiveMember && membership?.tier === paidTier) {
      return (
        <Button variant="secondary" className="w-full" disabled>
          Your current plan
        </Button>
      )
    }

    if (isActiveMember) {
      return <Button variant="outline" className="w-full" asChild><Link href="/contact">Request a plan change</Link></Button>
    }

    const label =
      loadingTier === paidTier
        ? 'Opening checkout…'
        : membership?.tier === 'vip' && paidTier === 'regular'
          ? 'Downgrade to Regular'
          : membership?.tier === 'regular' && paidTier === 'vip'
            ? 'Upgrade to VIP'
            : paidTier === 'vip'
              ? 'Go VIP'
              : 'Start Regular'

    return (
      <Button
        variant={tier.featured ? 'default' : 'outline'}
        className="w-full"
        onClick={() => startCheckout(paidTier, cadence)}
        disabled={loadingTier !== null}
      >
        {label}
      </Button>
    )
  }

  return (
    <div className="pt-24 pb-16 bg-background min-h-screen">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section header */}
        <div className="max-w-3xl mx-auto text-center">
          <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold mb-3">
            Membership
          </p>
          <h1 className="font-heading text-5xl md:text-6xl font-bold text-foreground leading-tight">
            Choose how close you want to get.
          </h1>
          <p className="text-base md:text-lg text-muted-foreground font-body mt-6 leading-relaxed">
            Start free — upgrade when you find yourself coming back. All tiers
            include the full venue walkthrough and the ability to talk to our
            AI hosts.
          </p>
        </div>

        {/* Status banners — post-Stripe redirect + signed-in context */}
        <div className="max-w-2xl mx-auto mt-10 space-y-4">
          {successTier && (
            <div className="rounded-xl border border-primary/40 bg-primary/5 px-6 py-4">
              <div className="flex items-start gap-3">
                <Sparkles className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold">
                    Check your membership status.
                  </p>
                  <p className="text-sm text-foreground font-body mt-1">
                    Checkout has returned you to Café Sativa. Payment confirmation may take a moment. Open your{' '}
                    <Link
                      href="/account"
                      className="underline hover:text-primary transition-colors"
                    >
                      account
                    </Link>{' '}
                    to see your confirmed plan and access.
                  </p>
                  {checkoutSessionId && (
                    <div className="mt-3">
                      {authLoaded && !isSignedIn ? (
                        <Link className="underline" href={`/auth/signin?redirect=${encodeURIComponent(`/membership?success=1&tier=${encodeURIComponent(successTier)}&session_id=${encodeURIComponent(checkoutSessionId)}${vipReplayCheckoutSuffix(successTier, checkoutReplay)}`)}`}>
                          Sign in to check your membership
                        </Link>
                      ) : (
                        <Button onClick={confirmCheckout} disabled={!authLoaded || confirmingCheckout}>
                          {confirmingCheckout ? 'Checking payment…' : checkoutReplay ? 'Check payment and open your replay' : 'Check payment and open account'}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {selectedReplay && (membership?.tier === 'vip' && membership.status === 'active') && (
            <Link href={replayHref} className="text-primary underline">Return to your selected replay</Link>
          )}

          {wasCanceled && !successTier && (
            <div className="rounded-xl border border-border bg-card px-6 py-4">
              <p className="text-xs tracking-widest uppercase text-muted-foreground font-body font-semibold">
                Checkout canceled
              </p>
              <p className="text-sm text-foreground font-body mt-1">
                Checkout was closed. Check your account for payment and membership status before trying again.
              </p>
            </div>
          )}

          {authLoaded && isSignedIn && !successTier && currentTierLabel && (
            <div className="rounded-xl border border-border bg-card px-6 py-4">
              <p className="text-xs tracking-widest uppercase text-muted-foreground font-body font-semibold">
                Signed in as
              </p>
              <p className="text-sm text-foreground font-body mt-1">
                {email || 'Authenticated user'}
              </p>
              <p className="text-sm text-muted-foreground font-body mt-2">
                {isContentAdmin ? 'Access: ' : 'Current tier: '}
                <span className="font-semibold text-primary">
                  {isContentAdmin ? 'Administrator — no membership purchase required' : currentTierLabel}
                </span>
                {membership?.status === 'past_due' && (
                  <span className="ml-2 text-destructive">
                    · payment past due
                  </span>
                )}
                {membership?.status === 'canceled' && renewalDate && (
                  <span className="ml-2">· access through {renewalDate}</span>
                )}
                {membership?.status === 'active' && renewalDate && (
                  <span className="ml-2">· renews {renewalDate}</span>
                )}
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-6 py-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                <p className="text-sm text-foreground font-body">{error}</p>
              </div>
            </div>
          )}
        </div>

        {annualMembershipEnabled() && (
          <fieldset className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <legend className="sr-only">Billing cadence for new paid memberships</legend>
            {(['monthly', 'annual'] as const).map(option => (
              <label key={option} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-4 py-2">
                <input type="radio" name="membership-cadence" value={option}
                  checked={cadence === option} disabled={loadingTier !== null} onChange={() => setCadence(option)} />
                {option === 'monthly' ? 'Monthly' : 'Annual · 2 months free'}
              </label>
            ))}
          </fieldset>
        )}

        {/* Tier cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          {TIERS.map((tier) => (
            <div
              key={tier.id}
              className={cn(
                'relative flex flex-col rounded-xl border p-8 transition-colors',
                tier.featured
                  ? 'border-primary bg-card'
                  : 'border-border bg-card/50'
              )}
            >
              {tier.featured && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <span className="inline-block px-3 py-1 rounded-full bg-primary text-primary-foreground text-xs font-body font-semibold tracking-widest uppercase">
                    Regular Membership
                  </span>
                </div>
              )}

              <div className="mb-6">
                <h2 className="font-heading text-2xl font-bold text-foreground">
                  {tier.name}
                </h2>
                <p className="text-sm text-muted-foreground font-body mt-1">
                  {tier.description}
                </p>
              </div>

              <div className="mb-8">
                <span className="font-heading text-5xl font-bold text-foreground">
                  {tier.id !== 'explorer' && cadence === 'annual'
                    ? `$${(MEMBERSHIP_OFFER_CENTS[tier.id].annual / 100).toFixed(2)}`
                    : tier.price}
                </span>
                <span className="text-sm text-muted-foreground font-body ml-2">
                  {tier.id !== 'explorer' && cadence === 'annual' ? 'per year' : tier.cadence}
                </span>
                {tier.id !== 'explorer' && cadence === 'annual' && (
                  <p className="mt-2 text-xs text-muted-foreground">Billed yearly, plus applicable tax. Renews annually unless canceled.</p>
                )}
              </div>

              <ul className="space-y-3 mb-8 flex-1">
                {tier.highlights.map((h) => (
                  <li key={h} className="flex items-start gap-2">
                    <Check className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                    <span className="text-sm text-foreground font-body">{h}</span>
                  </li>
                ))}
              </ul>

              {authLoaded ? (
                tierCTA(tier)
              ) : (
                <div className="h-10 rounded-md bg-muted animate-pulse" />
              )}
            </div>
          ))}
        </div>

        {/* Feature comparison matrix */}
        <section className="mt-24">
          <div className="max-w-2xl mb-10">
            <h2 className="font-heading text-3xl md:text-4xl font-bold text-foreground">
              What&rsquo;s in each tier.
            </h2>
            <p className="text-sm text-muted-foreground font-body mt-3">
              Events, guest sessions and physical opening benefits depend on confirmed programming. No upcoming event or physical reservation is included by this page. Manage billing from your account.
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full text-left">
              <thead className="bg-card border-b border-border">
                <tr>
                  <th className="py-4 px-4 md:px-6 font-body font-semibold text-xs tracking-widest uppercase text-muted-foreground">
                    Feature
                  </th>
                  <th className="py-4 px-4 md:px-6 text-center font-body font-semibold text-xs tracking-widest uppercase text-muted-foreground w-32">
                    Explorer
                  </th>
                  <th className="py-4 px-4 md:px-6 text-center font-body font-semibold text-xs tracking-widest uppercase text-primary w-32">
                    Regular
                  </th>
                  <th className="py-4 px-4 md:px-6 text-center font-body font-semibold text-xs tracking-widest uppercase text-muted-foreground w-32">
                    VIP
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {FEATURES.map((feature) => (
                  <tr key={feature.label} className="hover:bg-card/30 transition-colors">
                    <td className="py-4 px-4 md:px-6 text-sm text-foreground font-body">
                      {feature.label}
                    </td>
                    <td className="py-4 px-4 md:px-6 text-center">
                      {featureCell(feature.explorer)}
                    </td>
                    <td className="py-4 px-4 md:px-6 text-center bg-primary/5">
                      {featureCell(feature.regular)}
                    </td>
                    <td className="py-4 px-4 md:px-6 text-center">
                      {featureCell(feature.vip)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-muted-foreground font-body text-center mt-6 max-w-2xl mx-auto">
            Prices in USD. Billing via Stripe. Cancel any time from your
            account — access continues through the end of the paid period.
          </p>
        </section>
      </div>
    </div>
  )
}

function MembershipSkeleton() {
  return (
    <div className="pt-24 pb-16 bg-background min-h-screen">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mx-auto text-center space-y-4">
          <div className="h-4 w-32 mx-auto bg-muted rounded animate-pulse" />
          <div className="h-14 bg-muted rounded animate-pulse" />
          <div className="h-6 w-3/4 mx-auto bg-muted/50 rounded animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mt-16">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-96 rounded-xl border border-border bg-card/50 animate-pulse"
            />
          ))}
        </div>
      </div>
    </div>
  )
}

export default function MembershipPage() {
  return (
    <Suspense fallback={<MembershipSkeleton />}>
      <MembershipInner />
    </Suspense>
  )
}

