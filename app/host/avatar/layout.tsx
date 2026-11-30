import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { isContentAdmin } from '@/lib/content/auth'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { robots: { index: false, follow: false } }

export default async function HostConsoleLayout({ children }: { children: React.ReactNode }) {
  if (!await isContentAdmin()) notFound()
  return <>{children}</>
}
