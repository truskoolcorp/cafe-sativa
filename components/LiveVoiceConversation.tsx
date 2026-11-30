'use client'

import { useEffect, useRef, useState } from 'react'
import type { GalleryVoiceLink, LiveVoiceConnection, VoiceState } from '@/lib/concierge/live-voice-client'

type HostAvailabilityNotice = 'host_performing' | 'host_event_sign_in' | 'host_status_unavailable'
function eventNotice(data: unknown): HostAvailabilityNotice | null {
  if (!data || typeof data !== 'object' || !('code' in data)) return null
  return data.code === 'host_performing' || data.code === 'host_event_sign_in' || data.code === 'host_status_unavailable' ? data.code : null
}

export default function LiveVoiceConversation({ host, galleryWork, conversationId, signedIn, guestSessionId, onStart, onActive }: {
  host: string; galleryWork?:string|null; conversationId: string | null; signedIn: boolean; guestSessionId?:string|null
  onStart: () => void; onActive: (active: boolean) => void
}) {
  const [available, setAvailable] = useState(false)
  const [checked,setChecked]=useState(false)
  const [notice, setNotice] = useState<HostAvailabilityNotice | null>(null)
  const [ready, setReady] = useState(false)
  const [state, setState] = useState<VoiceState>('idle')
  const [message, setMessage] = useState('')
  const [voiceLinks, setVoiceLinks] = useState<GalleryVoiceLink[]>([])
  const root = useRef<HTMLDivElement>(null)
  const connection = useRef<LiveVoiceConnection | null>(null)
  const pending = useRef<AbortController | null>(null)
  const canStart = signedIn || (host === 'zaria' && Boolean(guestSessionId))
  const activeCallback = useRef(onActive)
  activeCallback.current = onActive

  useEffect(() => {
    const abort = new AbortController()
    setAvailable(false); setChecked(false); setNotice(null)
    const url='/api/concierge/livekit/session'+(host==='zaria'?'?host=zaria':'')
    let timer: ReturnType<typeof setTimeout> | undefined
    let shouldPoll = false
    let refreshing = false
    async function refresh() {
      if (abort.signal.aborted || refreshing) return
      if (timer) clearTimeout(timer)
      refreshing = true
      try {
        const response = await fetch(url, { signal: abort.signal, cache: 'no-store' })
        if (!response.ok) throw new Error('Host status request failed')
        const data = await response.json()
        if (!abort.signal.aborted) {
          const restriction = host === 'zaria' ? eventNotice(data) : null
          setNotice(restriction)
          const allowed = !restriction && data?.available === true
          setAvailable(allowed)
          shouldPoll = Boolean(allowed || restriction)
        }
      } catch {
        if (!abort.signal.aborted && host === 'zaria') {
          setNotice('host_status_unavailable')
          setAvailable(false)
          shouldPoll = true
        }
      } finally {
        refreshing = false
        if (!abort.signal.aborted) {
          setChecked(true)
          // Do not repeatedly hit the endpoint for visitors denied by the
          // private canary or when voice is disabled. Hidden tabs wait for focus.
          if (host === 'zaria' && shouldPoll && !document.hidden)
            timer = setTimeout(refresh, 30000)
        }
      }
    }
    const onVisible = () => {
      if (document.hidden) { if (timer) clearTimeout(timer) }
      else void refresh()
    }
    if (host === 'zaria') document.addEventListener('visibilitychange', onVisible)
    void refresh()
    return () => {
      abort.abort(); if (timer) clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [host, signedIn])
  useEffect(() => {
    let canceled = false
    setReady(false)
    setVoiceLinks([])
    if (host === 'zaria') { setState('idle'); setMessage('') }
    if (available) void import('@/lib/concierge/live-voice-client').then(({ LiveVoiceConnection }) => {
      if (canceled) return
      connection.current = new LiveVoiceConnection((next, detail) => {
      if (canceled) return
      setState(next); setMessage(detail || '')
      activeCallback.current(['connecting', 'waiting', 'connected', 'reconnecting'].includes(next))
      }, root.current!, undefined, host === 'zaria' ? links => { if (!canceled) setVoiceLinks(links) } : undefined)
      setReady(true)
    }).catch(() => { if (!canceled) { setState('error'); setMessage('Live conversation could not load. Refresh to try again.') } })
    return () => {
      canceled = true
      pending.current?.abort()
      pending.current = null
      const closing = connection.current
      connection.current = null
      closing?.stop()
      activeCallback.current(false)
    }
  }, [host, conversationId, available, signedIn, guestSessionId])

  async function start() {
    if (!canStart || !conversationId || !connection.current || pending.current) return
    onStart()
    setState('connecting'); setMessage(''); onActive(true)
    const abort = new AbortController()
    pending.current = abort
    const timer = setTimeout(() => abort.abort(), 15000)
    try {
      const response = await fetch('/api/concierge/livekit/session', {
        method: 'POST', signal: abort.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, conversation_id: conversationId, ...(!signedIn&&host==='zaria'&&guestSessionId?{session_id:guestSessionId}:{}), ...(host==='zaria'&&galleryWork?{gallery_work:galleryWork}:{}) }),
      })
      const data = await response.json()
      if (abort.signal.aborted) return
      if (!response.ok || typeof data.server_url !== 'string' || typeof data.participant_token !== 'string') {
        const restriction = host === 'zaria' ? eventNotice(data) : null
        if (restriction) { setNotice(restriction); setAvailable(false) }
        throw new Error(response.ok ? 'Live conversation is unavailable.' : data.error || 'Could not start live conversation.')
      }
      await connection.current?.start(data.server_url, data.participant_token)
    } catch (error) {
      if (pending.current === abort) {
        setState('error'); setMessage(error instanceof Error && error.name !== 'AbortError' ? error.message : 'The connection timed out. Please try again.')
        onActive(false)
      }
    } finally { clearTimeout(timer); if (pending.current === abort) pending.current = null }
  }
  function stop() {
    pending.current?.abort(); pending.current = null
    connection.current?.stop(); setState('ended'); setMessage(host === 'zaria' ? 'You ended the live conversation. You can keep chatting by text.' : ''); onActive(false)
  }
  const active = ['connecting', 'waiting', 'connected', 'reconnecting'].includes(state)
  if (host === 'zaria' && checked && !available) return (
    <div className="py-3 text-sm text-muted-foreground">
      <p role="status">{notice === 'host_performing' ? 'Zaria is performing right now. Please come back after the set.' :
        notice === 'host_event_sign_in' ? 'Zaria is busy with a live event. Sign in to check whether you can join the conversation, or continue exploring.' :
        notice === 'host_status_unavailable' ? 'Host availability is temporarily unavailable. Please try again shortly.' :
        'Live voice is not available. You can still chat with Zaria by text.'}</p>
      {notice === 'host_event_sign_in' && !signedIn && <nav aria-label="Gallery event options" className="mt-2 flex flex-wrap gap-3"><a className="text-primary underline" href="/auth/signin?redirect=%2Fgallery">Sign in</a><a className="text-primary underline" href="/gallery">Continue exploring</a></nav>}
    </div>
  )
  return <div className={available ? 'mt-4 rounded-lg border border-primary/40 p-4' : 'hidden'}>
    <div ref={root} />
    {available && <>
      <button type="button" className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50"
        disabled={!active && (!canStart || !conversationId || !ready)} onClick={active ? stop : start}>
        {active ? 'End live conversation' : 'Start live conversation'}
      </button>
      <p className="mt-2 text-sm" role="status">
        {message || (!canStart ? (host==='zaria' ? 'Send a first message to begin a guest conversation, or sign in.' : 'Sign in to talk live with this host.') : !conversationId ? 'Send a first message to this host, then start your live conversation.' :
          state === 'connecting' ? 'Connecting…' : state === 'waiting' ? 'Waiting for your host…' : state === 'reconnecting' ? 'Reconnecting…' :
          state === 'connected' ? 'Speak naturally. You can interrupt the host or end the call at any time.' : (signedIn ? 'Voice conversations last up to five minutes. Your conversation is saved to your account.' : 'Guest voice conversations last up to five minutes, within available capacity.'))}
      </p>
      {host === 'zaria' && state === 'connected' && voiceLinks.length > 0 &&
        <nav aria-label="Suggestions from Zaria’s live conversation" className="mt-3 flex flex-wrap gap-3 text-sm">
          {voiceLinks.map(link => <a key={link.path} href={link.path} className="text-primary underline underline-offset-4">{link.label}</a>)}
        </nav>}
    </>}
  </div>
}
