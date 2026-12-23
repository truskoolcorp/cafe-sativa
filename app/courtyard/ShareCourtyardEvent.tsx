'use client'

import { useState } from 'react'

export function ShareCourtyardEvent({ title, url }: { title: string; url: string }) {
  const [message, setMessage] = useState('')
  const [showUrl, setShowUrl] = useState(false)

  async function share() {
    setMessage('')
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title, url })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(url)
      setMessage('Event link copied.')
    } catch {
      setShowUrl(true)
    }
  }

  return <div>
    <button type="button" className="text-sm font-semibold text-primary underline underline-offset-4" onClick={share}>
      Share with a friend
    </button>
    {message && <p role="status" className="mt-1 text-xs text-muted-foreground">{message}</p>}
    {showUrl && <label className="mt-2 block text-xs text-muted-foreground">
      Copy this event link
      <input className="mt-1 w-full rounded-md border bg-background p-2 text-foreground" readOnly value={url}
        onFocus={event => event.currentTarget.select()} />
    </label>}
  </div>
}
