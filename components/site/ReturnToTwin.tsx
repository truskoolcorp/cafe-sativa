'use client'

import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'

const flag = 'cafe-return-to-3d'

export function ReturnToTwin() {
  const pathname = usePathname()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const linkedFromTwin = new URLSearchParams(window.location.search).get('returnTo3d') === '1'
    try {
      if (linkedFromTwin) sessionStorage.setItem(flag, '1')
      setVisible(linkedFromTwin || sessionStorage.getItem(flag) === '1')
    } catch {
      setVisible(linkedFromTwin)
    }
  }, [pathname])

  if (!visible) return null

  return (
    <a
      href="https://mall.truskool.net/cs-walkthrough.html?resume=1"
      onClick={() => { try { sessionStorage.removeItem(flag) } catch {} }}
      className="fixed bottom-4 left-4 z-40 inline-flex min-h-11 items-center rounded-full border border-primary/50 bg-background px-4 py-2 text-sm font-semibold text-primary shadow-lg hover:bg-accent"
    >
      Return to 3D
    </a>
  )
}
