'use client'
import Link from 'next/link'
import Image from 'next/image'
import { PUBLIC_ROOMS } from '@/lib/content/public-rooms'

/**
 * Site footer.
 *
 * Copy follows the Base44 PDF. The tagline "Where Nordic wellness
 * meets Canary Island culture" is the brand positioning — it appears
 * above the copyright line. The "Physical location planned 2027"
 * anchors the Tenerife story and differentiates from pure-virtual
 * venues.
 *
 * Social destinations follow docs/SOCIAL_DESTINATIONS.md. The public
 * links do not imply connected accounts or permission to publish.
 */

const EXPLORE_LINKS = [
  { href: 'https://mall.truskool.net/cs-walkthrough.html', label: 'Explore the 3D Venue' },
  { href: '/events', label: 'Events' },
  { href: '/get-the-app.html', label: 'Get the app' },
  ...Object.values(PUBLIC_ROOMS).map((room) => ({ href: room.href, label: room.title })),
  { href: '/cold-stoned', label: 'Cold Stoned' },
  { href: '/ask', label: 'Ask a Host' },
]

const CONNECT_LINKS = [
  { href: 'https://www.instagram.com/cafesativainc/', label: 'Instagram', external: true },
  { href: 'https://www.threads.com/@cafesativainc', label: 'Threads', external: true },
  { href: 'https://www.facebook.com/cafesativainc', label: 'Facebook', external: true },
  { href: 'https://www.tiktok.com/@cafesativa', label: 'TikTok', external: true },
  { href: 'https://www.snapchat.com/add/cafesativainc', label: 'Snapchat', external: true },
  { href: 'https://www.linkedin.com/company/cafesativa', label: 'LinkedIn', external: true },
  { href: 'https://x.com/skool_tru', label: 'X (Twitter)', external: true },
  { href: '/contact', label: 'Contact Us', external: false },
]

const LEGAL_LINKS = [
  { href: '/privacy', label: 'Privacy Policy' },
  { href: '/terms', label: 'Terms of Service' },
]

export function Footer() {
  return (
    <footer className="border-t border-border bg-background mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8">
          {/* Brand column */}
          <div className="col-span-2">
            <Link href="/" className="inline-flex items-center mb-4">
              <span className="inline-flex items-center gap-2"><Image src="/brand/cafe-sativa/official-v1.png" alt="" width={96} height={96} sizes="96px" className="h-24 w-24 object-contain" /><span className="font-heading text-xl font-bold tracking-tight text-primary">Café Sativa</span></span>
            </Link>
            <p className="text-sm text-muted-foreground font-body leading-relaxed max-w-sm">
              Where Nordic wellness meets Canary Island culture.
            </p>
            <p className="text-xs text-muted-foreground/70 font-body mt-2">
              Virtual venue • Physical venue planned for Tenerife, Spain in 2027; opening date to be confirmed
            </p>
          </div>

          {/* Explore column */}
          <div>
            <h3 className="text-xs tracking-widest uppercase text-muted-foreground font-body font-semibold mb-4">
              Explore
            </h3>
            <ul className="space-y-2.5">
              {EXPLORE_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-muted-foreground hover:text-foreground transition-colors font-body"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          {/* Connect column */}
          <div>
            <h3 className="text-xs tracking-widest uppercase text-muted-foreground font-body font-semibold mb-4">
              Connect
            </h3>
            <ul className="space-y-2.5">
              {CONNECT_LINKS.map((link) => (
                <li key={link.href}>
                  {link.external ? (
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm text-muted-foreground hover:text-foreground transition-colors font-body"
                    >
                      {link.label}
                    </a>
                  ) : (
                    <Link
                      href={link.href}
                      className="text-sm text-muted-foreground hover:text-foreground transition-colors font-body"
                    >
                      {link.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom row */}
        <div className="mt-12 pt-8 border-t border-border flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <p className="text-xs text-muted-foreground/70 font-body">
            © {new Date().getFullYear()} Café Sativa LLC. Managed with Tru Skool Entertainment International Corp.
          </p>
          <nav className="flex gap-6">
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="text-xs text-muted-foreground/70 hover:text-foreground transition-colors font-body"
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </footer>
  )
}

