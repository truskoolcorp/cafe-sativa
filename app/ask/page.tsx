'use client'

export const dynamic = 'force-dynamic'

import Link from 'next/link'
import Image from 'next/image'
import { Suspense, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Send,
  Rose,
  Compass,
  Sparkles,
  AlertCircle,
  Info,
  Mic,
  Square,
  Volume2,
  VolumeX,
  Loader2,
  type LucideIcon,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { createChatStorage } from '@/lib/concierge/browser-session'
import { galleryWorkSlug, zariaChatEnabled, zariaChatDisplay } from '@/lib/gallery/zaria'
import LiveVoiceConversation from '@/components/LiveVoiceConversation'
import { isRoomTextHost, type ConciergeRequest, type RoomTextHostId } from '@/lib/concierge/request'
import { publicRoomHostDirectory, roomDirectoryHost } from '@/lib/content/public-rooms'

/**
 * /ask — visitor-facing chat with the Café Sativa AI hosts.
 *
 * This is the most-touched logic surface on the whole site so the
 * restyle is visual-only. Everything behavioral is copied verbatim
 * from the pre-restyle version:
 *
 *   - Three chat hosts: Laviche, Ahnika, and Ginger
 *     selectable via tab bar or ?host=<id> URL param
 *   - Anonymous session id lives in localStorage (matches the mall
 *     key pattern) so rate-limit buckets and conversation memory
 *     work across reloads even without auth
 *   - Per-host conversation id also in localStorage (separate key
 *     per host) so switching hosts doesn't mash memory together
 *   - POST to /api/concierge with surface='web-chat'; handles 429
 *     (rate_limited), 503 (not_configured), 200 (normal reply)
 *   - Enter to send, Shift+Enter for newline, auto-grow textarea
 *     capped at 160px height
 *   - Scroll pin to bottom on new message or sending spinner
 *
 * Visual changes:
 *
 *   - Host selection starts from the room cards or Ginger’s travel card
 *     (Rose/Compass/Sparkles) so visitors can tell them apart at
 *     a glance. Icon choice matches each host's domain.
 *   - Messages use semantic primary/card colors instead of amber
 *     hex, and the assistant bubble now shows a subtle host icon
 *     next to the name so message ownership is clearer
 *   - Composer uses the shared Button primitive; send button has
 *     a paper-plane icon
 *   - Sign-up prompt on rate-limit banner uses the primary-tinted
 *     style consistent with the rest of the site
 */

type HostId = ConciergeRequest['host']

type HostMeta = {
  id: HostId
  displayName: string
  role: string
  tagline: string
  /** Icon shown on the host card + message avatar. */
  icon: LucideIcon
  /** Optional circular photo avatar (card badge + chat header). */
  avatar?: string
  /** Inline suggestion copy — appears when the chat is empty. */
  suggestions: string[]
}

const HOSTS: HostMeta[] = [
  {
    id: 'laviche',
    displayName: 'Laviche',
    role: "Maître d'",
    tagline: 'Runs the floor and the looks. Concrete Rose is hers.',
    icon: Rose,
    avatar: '/api/hosts/portrait?host=laviche',
    suggestions: [
      'What\u2019s the vision for Café Sativa?',
      'How do I get into the cigar lounge?',
      'Show me something from Concrete Rose.',
    ],
  },
  {
    id: 'ginger',
    displayName: 'Ginger',
    role: 'Travel concierge',
    tagline: 'Adventure travel. Dallasite on Tour and Wanderlust are hers.',
    icon: Compass,
    avatar: '/api/hosts/portrait?host=ginger',
    suggestions: [
      'Tell me about Tenerife.',
      'Tell me about Wanderlust.',
      'What\u2019s Dallasite on Tour?',
    ],
  },
  {
    id: 'ahnika',
    displayName: 'Ahnika',
    role: 'The Stage host',
    tagline: 'Music, premieres, and what’s next on The Stage. Alignment and movement are part of her style.',
    icon: Sparkles,
    avatar: '/api/hosts/portrait?host=ahnika',
    suggestions: [
      'What’s coming up on The Stage?',
      'Tell me about your music.',
      'Any tips to feel grounded before a show?',
    ],
  },
  {
    id: 'andromeda',
    displayName: 'Andromeda',
    role: 'Kitchen host',
    tagline: 'Cooking techniques, recipes, and The Kitchen.',
    icon: Sparkles,
    avatar: '/rooms/andromeda-kitchen-host.webp',
    suggestions: ['What can I explore in The Kitchen?', 'How do I build flavor in a vegetable stew?'],
  },
  {
    id: 'aurelio',
    displayName: 'Don Aurelio',
    role: 'Cigar Lounge host',
    tagline: 'Lounge etiquette and programming.',
    icon: Sparkles,
    avatar: '/rooms/aurelio-cigar-lounge-host.webp',
    suggestions: ['What’s the etiquette for visiting the Cigar Lounge?', 'What can I explore in the Lounge?'],
  },
  {
    id: 'zaria',
    displayName: 'Zaria',
    role: 'Gallery curator',
    tagline: 'Art, curating, and The Gallery.',
    icon: Sparkles,
    avatar: '/rooms/zaria-gallery-host.webp',
    suggestions: ['How do I start looking closely at a painting?', 'What can I explore in The Gallery?'],
  },
]

type Message = {
  role: 'user' | 'assistant'
  content: string
  timestamp: number
}

// Lazy access keeps SSR safe; blocked storage falls back to page-local memory.
const chatStorage = createChatStorage(() => window.localStorage, () => crypto.randomUUID())

/**
 * Minimal typing for the Web Speech API (SpeechRecognition), which is
 * not part of the standard TS DOM lib. We only model the few fields we
 * touch. Browser support is Chrome/Edge/Safari; Firefox lacks it, so
 * the mic button is hidden when the constructor is absent.
 */
type SpeechResultLike = { 0: { transcript: string }; isFinal: boolean }
type SpeechEventLike = {
  resultIndex: number
  results: { length: number; [i: number]: SpeechResultLike }
}
type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((e: SpeechEventLike) => void) | null
  onend: (() => void) | null
  onerror: ((event: { error?: string }) => void) | null
  start: () => void
  stop: () => void
}

function getSpeechRecognition(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike
    webkitSpeechRecognition?: new () => SpeechRecognitionLike
  }
  return w.SpeechRecognition || w.webkitSpeechRecognition || null
}

function AskInner() {
  const searchParams = useSearchParams()
  const hostParam = searchParams.get('host')
  const galleryWork = hostParam === 'zaria' ? galleryWorkSlug(searchParams.get('work')) : null
  const requestedChat = HOSTS.find(host => host.id === hostParam)
  const requestedRoomHost = roomDirectoryHost(hostParam)
  const [roomTextHosts, setRoomTextHosts] = useState<RoomTextHostId[] | null>(null)
  const [roomHostCheckFailed, setRoomHostCheckFailed] = useState(false)
  const [roomHostCheckRevision, setRoomHostCheckRevision] = useState(0)
  const [pickedHostForParam, setPickedHostForParam] = useState<string | null>(null)
  const needsHostChoice = hostParam !== null && (!requestedChat ||
    (isRoomTextHost(requestedChat.id) && !roomTextHosts?.includes(requestedChat.id))) && pickedHostForParam !== hostParam
  const initialHost: HostId = requestedChat?.id ?? 'laviche'

  const [activeHost, setActiveHost] = useState<HostId>(initialHost)
  // Room text hosts retain the registry gate. Zaria alone has a separate, server-authorized live voice pilot.
  const legacyVoiceHost = isRoomTextHost(activeHost) ? null : activeHost
  const voiceHost = activeHost === 'zaria' && zariaChatEnabled() ? 'zaria' : legacyVoiceHost
  const [messages, setMessages] = useState<Message[]>([])
  const [galleryLinks, setGalleryLinks] = useState<{label:string;path:string}[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [liveActive, setLiveActive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rateLimited, setRateLimited] = useState<string | null>(null)
  const [isSignedIn, setIsSignedIn] = useState<boolean | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)

  // Voice — layered on top of the text concierge, fully optional.
  const [portraitFailures,setPortraitFailures]=useState<Record<string,boolean>>({})
  const [voiceMode, setVoiceMode] = useState(false) // speak replies aloud
  const [voiceSupported, setVoiceSupported] = useState(true) // server TTS (flips off on 503)
  const [sttSupported, setSttSupported] = useState(false) // browser speech-to-text
  const [listening, setListening] = useState(false) // mic actively capturing
  const [speakingTs, setSpeakingTs] = useState<number | null>(null) // which reply is playing

  const sessionIdRef = useRef<string>('')
  const conversationIdRef = useRef<string | null>(null)
  const requesterRef = useRef('')
  const activeHostRef = useRef(activeHost)
  activeHostRef.current = activeHost
  const requestAbortRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const sendingRef = useRef(false)
  const voiceTurnRef = useRef(0)
  const mountedRef = useRef(true)
  const resumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const audioDoneRef = useRef<(() => void) | null>(null)
  const sendRef = useRef<(text:string)=>Promise<void>>(async()=>{})
  const listenRef = useRef<()=>void>(()=>{})
  const voiceModeRef = useRef(false) // mirror of voiceMode for async sendMessage

  // Initialize session id + auth state on mount
  useEffect(() => {
    mountedRef.current = true
    sessionIdRef.current = chatStorage.sessionId()
    setSttSupported(getSpeechRecognition() !== null)
    const applyIdentity = (user: { id: string; email?: string } | null) => {
      if (!mountedRef.current) return
      const requester = user ? `user:${user.id}` : `guest:${sessionIdRef.current}`
      if (requesterRef.current !== requester) {
        if (requesterRef.current) setInput('')
        requesterRef.current = requester
        conversationIdRef.current = chatStorage.conversationId(activeHostRef.current, requester)
        voiceTurnRef.current++
        setMessages([])
        setGalleryLinks([])
        setError(null)
        setRateLimited(null)
        stopListening()
        stopAudio()
      }
      setIsSignedIn(Boolean(user))
      setUserEmail(user?.email ?? null)
    }
    const supabase = createClient()
    let authRevision = 0
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      authRevision++
      applyIdentity(session?.user ?? null)
    })
    const revision = authRevision
    supabase.auth.getUser().then(({ data }) => {
      if (revision === authRevision) applyIdentity(data.user)
    }).catch(() => {
      if (revision === authRevision) applyIdentity(null)
    })
    return () => subscription.unsubscribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Stop any audio / mic capture when the component unmounts
  useEffect(() => {
    return () => {
      mountedRef.current = false
      requestAbortRef.current?.abort()
      voiceModeRef.current = false
      voiceTurnRef.current++
      if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
      stopListening()
      stopAudio()
    }
  }, [])

  useEffect(() => {
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    const retryDelays = [2000, 5000, 15000]
    async function check() {
      try {
        const res = await fetch('/api/concierge/room-text-hosts', { signal: request.signal, cache: 'no-store' })
        if (!res.ok) throw new Error('Host directory verification unavailable')
        const data = await res.json()
        if (!Array.isArray(data?.hosts)) throw new Error('Host directory response unavailable')
        if (request.signal.aborted) return
        setRoomTextHosts(data.hosts.filter(isRoomTextHost))
        setRoomHostCheckFailed(false)
      } catch {
        if (request.signal.aborted) return
        // Unknown is not the same as confirmed unavailable. Never invent approval.
        setRoomHostCheckFailed(true)
        if (attempts < retryDelays.length) timer = setTimeout(() => { void check() }, retryDelays[attempts++])
      }
    }
    void check()
    return () => { request.abort(); if (timer !== undefined) clearTimeout(timer) }
  }, [roomHostCheckRevision])

  // Host change — clear chat view, load stored conversation id
  useEffect(() => {
    setMessages([])
        setGalleryLinks([])
    setError(null)
    setRateLimited(null)
    conversationIdRef.current = chatStorage.conversationId(activeHost, requesterRef.current)
    voiceTurnRef.current++
    stopListening()
    stopAudio()
    resumeListening()
  }, [activeHost])

  // Pin to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  async function sendMessage(text?: string) {
    const trimmed = (text ?? input).trim()
    if (needsHostChoice || !trimmed || sendingRef.current || liveActive || isSignedIn === null) return
    sendingRef.current = true
    const turn = voiceTurnRef.current
    const requester = requesterRef.current
    const controller = new AbortController()
    requestAbortRef.current = controller
    const timeout = setTimeout(() => controller.abort(), 65000)
    let succeeded = false
    setError(null)
    setRateLimited(null)
    stopListening()
    stopAudio()

    const userMsg: Message = {
      role: 'user',
      content: trimmed,
      timestamp: Date.now(),
    }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setSending(true)

    try {
      const res = await fetch('/api/concierge', {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: activeHost,
          message: trimmed,
          session_id: sessionIdRef.current,
          conversation_id: conversationIdRef.current,
          surface: 'web-chat',
          ...(activeHost === 'zaria' && galleryWork ? { room_id: galleryWork } : {}),
        }),
      })

      const data = await res.json().catch(() => ({}))
      clearTimeout(timeout)
      if (!mountedRef.current || turn !== voiceTurnRef.current) return

      if (res.status === 403 && data?.code === 'conversation_unavailable') {
        conversationIdRef.current = null
        chatStorage.clearConversation(activeHost, requester)
        setError('That conversation has ended or belongs to another session. Send your message again to start a new conversation.')
        return
      }

      if (res.status === 429 && data?.rate_limited) {
        setRateLimited(data.error || 'You have hit the message limit.')
        setSending(false)
        return
      }

      if (res.status === 503 && data?.code === 'not_configured') {
        setError(
          'The concierge is offline right now. Try again in a bit — we\u2019re sorting it out.'
        )
        setSending(false)
        return
      }

      if (!res.ok) {
        setError(data?.error || 'Could not send your message.')
        setSending(false)
        return
      }

      if (typeof data.message !== 'string' || !data.message.trim()) throw new Error('Invalid chat reply')
      if (data.conversation_id) {
        conversationIdRef.current = data.conversation_id
        chatStorage.saveConversation(activeHost, requester, data.conversation_id)
      }

      if (activeHost === 'zaria') setGalleryLinks(Array.isArray(data.gallery_links) ? data.gallery_links.filter((row: any) =>
        typeof row?.label === 'string' && typeof row.path === 'string' && /^\/gallery(?:\/[a-z0-9][a-z0-9-]{0,79})?$/.test(row.path)).slice(0,4) : [])
      const replyMsg: Message = {
        role: 'assistant',
        content: data.message,
        timestamp: Date.now(),
      }
      setMessages((prev) => [...prev, replyMsg])
      if (data.memory_saved === false && typeof data.warning === 'string') setError(data.warning)

      // If voice mode is on, speak the reply. The Send click / suggestion
      // tap is a recent user gesture, so browser autoplay is permitted.
      if (
        voiceModeRef.current &&
        typeof data.message === 'string' &&
        data.message.trim()
      ) {
        await speak(data.message, activeHost, replyMsg.timestamp)
      }
      succeeded = true
    } catch (err) {
      if (!mountedRef.current || turn !== voiceTurnRef.current) return
      console.error('[ask] send failed', err)
      setError(controller.signal.aborted
        ? 'The reply took too long. It may still have been processed; check before sending again.'
        : 'The reply could not be received. Check your connection before sending again.')
    } finally {
      clearTimeout(timeout)
      if (requestAbortRef.current === controller) requestAbortRef.current = null
      if (!succeeded && mountedRef.current && turn === voiceTurnRef.current) {
        setInput(current => current || trimmed)
        setMessages(previous => previous.filter(message => message !== userMsg))
      }
      sendingRef.current = false
      if (mountedRef.current) setSending(false)
      if ((turn === voiceTurnRef.current && succeeded) || (turn !== voiceTurnRef.current && voiceModeRef.current)) resumeListening()
      else if (voiceModeRef.current && !succeeded && turn === voiceTurnRef.current) {
        voiceModeRef.current = false
        setVoiceMode(false)
      }
    }
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  function stopListening() {
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
    resumeTimerRef.current = null
    const rec = recognitionRef.current
    recognitionRef.current = null
    if (rec) { rec.onend = null; rec.onresult = null; rec.onerror = null; rec.stop() }
    if (mountedRef.current) setListening(false)
  }
  function stopAudio() {
    audioRef.current?.pause()
    audioDoneRef.current?.()
    audioDoneRef.current = null
    audioRef.current = null
    if (mountedRef.current) setSpeakingTs(null)
  }
  function resumeListening() {
    if (!voiceModeRef.current || !mountedRef.current) return
    if (resumeTimerRef.current) clearTimeout(resumeTimerRef.current)
    resumeTimerRef.current = setTimeout(() => {
      resumeTimerRef.current = null
      if (voiceModeRef.current && !sendingRef.current && !audioRef.current && mountedRef.current) listenRef.current()
    }, 350)
  }

  // Resolve only when playback finishes, so the microphone never transcribes the host.
  async function speak(text: string, host: HostId, ts: number) {
    if (isRoomTextHost(host) || !voiceSupported || !text.trim()) return
    const turn = voiceTurnRef.current
    const conversational = voiceModeRef.current
    stopListening()
    stopAudio()
    try {
      const res = await fetch('/api/concierge/speak', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, text }),
      })
      if (!mountedRef.current || turn !== voiceTurnRef.current || (conversational && !voiceModeRef.current)) return
      if (!res.ok) throw new Error(res.status === 503 ? 'Voice is temporarily unavailable.' : 'Could not play the host voice. Try again.')
      const blob = await res.blob()
      if (!mountedRef.current || turn !== voiceTurnRef.current || (conversational && !voiceModeRef.current)) return
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      audioRef.current = audio
      setSpeakingTs(ts)
      await new Promise<void>((resolve, reject) => {
        let ended = false
        const cleanup = () => {
          if (ended) return
          ended = true
          URL.revokeObjectURL(url)
          if (audioRef.current === audio) audioRef.current = null
          audioDoneRef.current = null
          if (mountedRef.current) setSpeakingTs(cur => cur === ts ? null : cur)
        }
        audioDoneRef.current = () => { cleanup(); resolve() }
        audio.onended = () => { cleanup(); resolve() }
        audio.onerror = () => { cleanup(); reject(new Error('Audio playback failed.')) }
        audio.play().catch(() => { cleanup(); reject(new Error('Your browser blocked audio. Click the speaker button to play the reply, then enable voice mode again.')) })
      })
      if (!sendingRef.current) resumeListening()
    } catch (e) {
      if (mountedRef.current && turn === voiceTurnRef.current) {
        setError(e instanceof Error ? e.message : 'Voice playback failed.')
        voiceModeRef.current = false
        setVoiceMode(false)
      }
    }
  }

  function startListening() {
    const Ctor = getSpeechRecognition()
    if (needsHostChoice || !Ctor || recognitionRef.current || sendingRef.current || audioRef.current) return
    const rec = new Ctor()
    rec.lang = 'en-US'
    rec.continuous = false
    rec.interimResults = true
    let finalText = ''
    let failed = false
    rec.onresult = e => {
      let interim = ''
      finalText = ''
      for (let i = 0; i < e.results.length; i++) {
        const result = e.results[i]
        if (result.isFinal) finalText += result[0].transcript + ' '
        else interim += result[0].transcript + ' '
      }
      setInput((finalText + interim).trim())
    }
    rec.onend = () => {
      if (recognitionRef.current !== rec) return
      recognitionRef.current = null
      setListening(false)
      if (voiceModeRef.current && !failed) {
        if (finalText.trim()) void sendRef.current(finalText.trim())
        else resumeListening()
      }
    }
    rec.onerror = event => {
      if (event.error === 'no-speech') return
      failed = true
      recognitionRef.current = null
      setListening(false)
      voiceModeRef.current = false
      setVoiceMode(false)
      setError(event.error === 'not-allowed' ? 'Allow microphone access, then enable voice mode again.' : 'Microphone stopped. Enable voice mode to try again.')
    }
    recognitionRef.current = rec
    setListening(true)
    try { rec.start() } catch {
      recognitionRef.current = null
      setListening(false)
      voiceModeRef.current = false
      setVoiceMode(false)
      setError('Could not start the microphone. Try enabling voice mode again.')
    }
  }
  listenRef.current = startListening
  sendRef.current = sendMessage

  function toggleMic() {
    if (recognitionRef.current) {
      // In voice mode, stopping the microphone explicitly pauses the conversation.
      if (voiceModeRef.current) { voiceModeRef.current = false; setVoiceMode(false); stopListening() }
      else recognitionRef.current.stop()
    } else startListening()
  }
  function toggleVoiceMode() {
    const next = !voiceModeRef.current
    voiceModeRef.current = next
    setVoiceMode(next)
    setError(null)
    if (!next) {
      stopListening()
      stopAudio()
    } else {
      if (getSpeechRecognition()) startListening()
      else setError('This browser supports spoken replies, but hands-free microphone input is unavailable. Try Chrome.')
    }
  }

  const voiceRequester = requesterRef.current
  const activeHostMeta = HOSTS.find((h) => h.id === activeHost)!
  const ActiveHostIcon = activeHostMeta.icon

  const hostMark = (size: 'sm' | 'md') => {
    if (activeHostMeta.avatar && !portraitFailures[activeHost]) {
      return (
        <span
          className={cn(
            'inline-flex rounded-full overflow-hidden border border-primary/40 shrink-0',
            size === 'md' ? 'w-6 h-6' : 'w-4 h-4'
          )}
        >
          <Image
            src={activeHostMeta.avatar}
            onError={()=>setPortraitFailures(previous=>({...previous,[activeHost]:true}))}
            unoptimized
            alt=""
            width={24}
            height={24}
            className="w-full h-full object-cover"
          />
        </span>
      )
    }
    return (
      <ActiveHostIcon
        className={cn(size === 'md' ? 'w-5 h-5' : 'w-3 h-3', 'text-primary')}
      />
    )
  }

  const roomHosts = publicRoomHostDirectory()
  const otherChatHosts = HOSTS.filter(host => !roomHosts.some(room => room.hostId === host.id))

  function chooseChatHost(host: HostId) {
    if (isRoomTextHost(host)) {
      if (!roomTextHosts?.includes(host)) return
      voiceModeRef.current = false
      setVoiceMode(false)
      setLiveActive(false)
      stopListening()
      stopAudio()
    }
    setPickedHostForParam(hostParam)
    setActiveHost(host)
    window.requestAnimationFrame?.(() => document.getElementById('host-conversation')?.focus())
  }

  return (
    <div className="pt-24 pb-12 bg-background min-h-screen">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Page header */}
        <div className="mb-8">
          <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold mb-3">
            Ask the house
          </p>
          <h1 className="font-heading text-4xl md:text-5xl font-bold text-foreground leading-tight">
            Talk to one of the hosts.
          </h1>
          <p className="text-base md:text-lg text-muted-foreground font-body mt-4 max-w-2xl leading-relaxed">
            <a href="#room-host-directory" className="font-semibold text-primary underline">Meet the room hosts</a> to visit their rooms or start a chat where offered. <a href="#other-chat-hosts" className="font-semibold text-primary underline">Ask Ginger</a> for travel help.
          </p>
        </div>

        {needsHostChoice && (
          <p role="status" className="mb-6 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            {isRoomTextHost(hostParam) && roomHostCheckFailed ? (
              <>We’re having trouble checking {requestedRoomHost?.name ?? 'this host'}’s availability. We’ll retry automatically. <button type="button" className="font-semibold text-primary underline" onClick={() => setRoomHostCheckRevision(n => n + 1)}>Retry now</button>{requestedRoomHost && <> or <Link href={requestedRoomHost.roomHref} className="text-primary underline">{requestedRoomHost.label}</Link></>}.</>
            ) : isRoomTextHost(hostParam) && roomTextHosts === null ? 'Checking chat setup for this host…' : requestedRoomHost ? (
              <>{requestedRoomHost.name} isn’t available to chat here right now. <Link href={requestedRoomHost.roomHref} className="font-semibold text-primary underline">{requestedRoomHost.label}</Link>, or choose a host below.</>
            ) : 'That host isn’t available to chat here. Choose a host below.'}
          </p>
        )}
        {/* Do not open a different host on an unavailable deep link. */}
        {!needsHostChoice && <section id="host-conversation" tabIndex={-1} aria-label={`Chat with ${activeHostMeta.displayName}`} className="flex flex-col rounded-xl border border-border bg-card min-h-[520px] scroll-mt-24">
          {/* Messages */}
          <div className="flex-1 space-y-4 overflow-y-auto p-6 lg:p-8">
            {messages.length === 0 && !sending && (
              <div className="py-8">
                <div className="flex items-center justify-center gap-2 text-muted-foreground mb-4">
                  {hostMark('md')}
                  <p className="text-sm font-body">
                    Start a conversation with {activeHostMeta.displayName}.
                  </p>
                </div>

                {/* Suggestion chips */}
                <div className="max-w-xl mx-auto space-y-2">
                  <p className="text-xs tracking-widest uppercase text-muted-foreground font-body text-center mb-3">
                    Try asking
                  </p>
                  {activeHostMeta.suggestions.map((s) => (
                    <button
                      key={s}
                      onClick={() => sendMessage(s)}
                      disabled={isSignedIn === null || sending || liveActive}
                      className="group w-full rounded-lg border border-border bg-background/50 px-4 py-2.5 text-left text-sm text-foreground font-body hover:border-primary/40 hover:bg-background transition-colors disabled:opacity-50"
                    >
                      <span className="text-muted-foreground mr-2">“</span>
                      {s}
                      <span className="text-muted-foreground ml-1">”</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, i) => {
              const isUser = m.role === 'user'
              return (
                <div
                  key={i}
                  className={cn('flex', isUser ? 'justify-end' : 'justify-start')}
                >
                  <div
                    className={cn(
                      'max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-6 font-body',
                      isUser
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-background border border-border text-foreground'
                    )}
                  >
                    {!isUser && (
                      <div className="mb-1.5 flex items-center gap-1.5">
                        {hostMark('sm')}
                        <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold">
                          {activeHostMeta.displayName}
                        </p>
                        {legacyVoiceHost && voiceSupported && (
                          <button
                            type="button"
                            disabled={liveActive}
                            onClick={() => speak(m.content, activeHost, m.timestamp)}
                            aria-label={`Play ${activeHostMeta.displayName}'s reply`}
                            className="ml-0.5 text-muted-foreground hover:text-primary transition-colors"
                          >
                            {speakingTs === m.timestamp ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Volume2 className="w-3 h-3" />
                            )}
                          </button>
                        )}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap">{activeHost === 'zaria' && !isUser ? zariaChatDisplay(m.content) : m.content}</p>
                  </div>
                </div>
              )
            })}

            {sending && (
              <div className="flex justify-start">
                <div className="max-w-[85%] rounded-2xl bg-background border border-border px-4 py-3">
                  <div className="mb-1.5 flex items-center gap-1.5">
                    {hostMark('sm')}
                    <p className="text-xs tracking-widest uppercase text-primary font-body font-semibold">
                      {activeHostMeta.displayName}
                    </p>
                  </div>
                  <div className="flex gap-1.5 py-1.5">
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-primary"
                      style={{ animationDelay: '0ms' }}
                    />
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-primary"
                      style={{ animationDelay: '150ms' }}
                    />
                    <span
                      className="h-2 w-2 animate-bounce rounded-full bg-primary"
                      style={{ animationDelay: '300ms' }}
                    />
                  </div>
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Rate-limit banner */}
          {rateLimited && (
            <div className="mx-6 mb-4 rounded-lg border border-primary/40 bg-primary/5 px-4 py-3">
              <div className="flex items-start gap-2">
                <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="text-sm text-foreground font-body">
                  {rateLimited}
                  {!isSignedIn && (
                    <>
                      {' '}
                      <Link
                        href="/auth/signup"
                        className="text-primary underline hover:no-underline font-semibold"
                      >
                        Sign up free
                      </Link>{' '}
                      for a larger allowance.
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {activeHost === 'zaria' && galleryLinks.length > 0 && <nav aria-label="Gallery suggestions" className="flex flex-wrap gap-3 px-6 py-2 text-sm">{galleryLinks.map(link => <Link key={link.path} className="text-primary underline underline-offset-4" href={link.path}>{link.label}</Link>)}</nav>}
          {/* Error banner */}
          {error && (
            <div className="mx-6 mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <p className="text-sm text-foreground font-body">{error}</p>
              </div>
            </div>
          )}

          {voiceHost && <div className="px-4 lg:px-6">
            <LiveVoiceConversation key={voiceHost + ':' + voiceRequester + ':' + (voiceHost === 'zaria' ? galleryWork ?? '' : '')} host={voiceHost} galleryWork={voiceHost === 'zaria' ? galleryWork : null} conversationId={conversationIdRef.current}
              signedIn={Boolean(isSignedIn)} requester={voiceRequester} onActive={setLiveActive}
              onConversation={id => {
                if (!mountedRef.current || activeHostRef.current !== voiceHost || requesterRef.current !== voiceRequester) return false
                conversationIdRef.current = id
                chatStorage.saveConversation(voiceHost, voiceRequester, id)
                return true
              }}
              onStart={() => { if (sendingRef.current) return false; voiceModeRef.current = false; setVoiceMode(false); stopListening(); stopAudio(); return true }} />
          </div>}

          {/* Composer */}
          <div className="border-t border-border p-4 lg:p-6">
            <div className="flex items-end gap-3">
              {legacyVoiceHost && sttSupported && (
                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={liveActive}
                  aria-label={listening ? 'Stop voice input' : 'Speak your message'}
                  className={cn(
                    'shrink-0 h-12 w-12 rounded-lg border flex items-center justify-center transition-colors',
                    listening
                      ? 'border-primary bg-primary/15 text-primary animate-pulse'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground hover:border-primary/40'
                  )}
                >
                  {listening ? (
                    <Square className="w-4 h-4" />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </button>
              )}
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={`Message ${activeHostMeta.displayName}…`}
                rows={1}
                disabled={isSignedIn === null || sending || liveActive}
                className="flex-1 resize-none rounded-lg border border-border bg-background px-4 py-3 text-sm font-body text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-0 disabled:opacity-60"
                style={{ minHeight: '48px', maxHeight: '160px' }}
                onInput={(e) => {
                  // Auto-grow up to max-height
                  const el = e.currentTarget
                  el.style.height = 'auto'
                  el.style.height = Math.min(el.scrollHeight, 160) + 'px'
                }}
              />
              <Button
                onClick={() => sendMessage()}
                disabled={isSignedIn === null || sending || liveActive || !input.trim()}
                size="lg"
                className="shrink-0"
              >
                {sending ? (
                  'Sending…'
                ) : (
                  <>
                    Send
                    <Send className="w-4 h-4 ml-2" />
                  </>
                )}
              </Button>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground font-body">
                {isSignedIn
                  ? `Signed in as ${userEmail}. ${activeHostMeta.displayName} remembers returning guests.`
                  : 'You’re chatting as a guest. Sign in so we can remember you next time.'}
              </p>
              {legacyVoiceHost && voiceSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceMode}
                  disabled={liveActive}
                  aria-pressed={voiceMode}
                  className={cn(
                    'shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-body transition-colors',
                    voiceMode
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:text-foreground hover:border-primary/40'
                  )}
                >
                  {voiceMode ? (
                    <Volume2 className="w-3.5 h-3.5" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5" />
                  )}
                  {voiceMode ? listening ? 'Listening…' : sending ? 'Host replying…' : speakingTs ? 'Speaking…' : 'Voice on' : 'Start voice conversation'}
                </button>
              )}
            </div>
          </div>
        </section>}
        <section aria-labelledby="room-host-directory" className="mt-10">
          <h2 id="room-host-directory" className="mb-2 font-heading text-2xl font-bold scroll-mt-24">Meet the room hosts</h2>
          <p className="mb-4 text-sm text-muted-foreground">Visit a host’s room, or start a chat where offered.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {roomHosts.map(host => {
              const chatHost = HOSTS.find(candidate => candidate.id === host.hostId &&
                (!isRoomTextHost(candidate.id) || roomTextHosts?.includes(candidate.id)))
              const active = chatHost && !needsHostChoice && chatHost.id === activeHost
              return (
                <article key={host.hostId} className="flex items-start gap-3 rounded-xl border border-border bg-card/50 p-4">
                  <Image src={host.image} alt="" width={64} height={48} className="h-12 w-16 shrink-0 rounded-md object-cover object-top" />
                  <div className="min-w-0">
                    <h3 className="font-heading font-bold text-foreground">{host.host}</h3>
                    <p className="text-sm text-muted-foreground">{host.title}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-primary">
                      <Link href={host.roomHref} className="hover:underline focus-visible:underline">
                        {chatHost ? `Visit ${host.title}` : host.label}
                      </Link>
                      {chatHost && (
                        <button key={chatHost.id} type="button" aria-label={`Start chat with ${host.host}`}
                          aria-pressed={active} onClick={() => chooseChatHost(chatHost.id)}
                          className="font-semibold hover:underline focus-visible:underline">
                          {isRoomTextHost(chatHost.id) ? 'Start text chat' : 'Start chat'}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
        <section aria-labelledby="other-chat-hosts" className="mt-8">
          <h2 id="other-chat-hosts" className="mb-3 font-heading text-xl font-bold scroll-mt-24">Travel concierge</h2>
          <div className="mb-6 grid gap-3 sm:grid-cols-2">
            {otherChatHosts.map((h) => {
              const active = !needsHostChoice && h.id === activeHost
              const HostIcon = h.icon
              return (
                <button
                  key={h.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseChatHost(h.id)}
                  className={cn(
                    'group relative rounded-xl border p-4 text-left transition-all',
                    active
                      ? 'border-primary bg-card'
                      : 'border-border bg-card/50 hover:border-primary/40 hover:bg-card'
                  )}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={cn(
                        'w-9 h-9 rounded-full overflow-hidden flex items-center justify-center shrink-0 border',
                        h.avatar
                          ? active
                            ? 'border-primary/70'
                            : 'border-primary/30'
                          : active
                            ? 'bg-primary/10 border-primary/40'
                            : 'bg-muted border-border'
                      )}
                    >
                      {h.avatar && !portraitFailures[h.id] ? (
                        <Image
                          src={h.avatar}
                          onError={()=>setPortraitFailures(previous=>({...previous,[h.id]:true}))}
                          unoptimized
                          alt=""
                          width={36}
                          height={36}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <HostIcon
                          className={cn(
                            'w-4 h-4',
                            active ? 'text-primary' : 'text-muted-foreground'
                          )}
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={cn(
                            'font-heading font-bold',
                            active ? 'text-foreground' : 'text-foreground/90'
                          )}
                        >
                          {h.displayName}
                        </span>
                        <span className="text-xs text-muted-foreground font-body">
                          {h.role}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground font-body mt-1 line-clamp-2">
                        {h.tagline}
                      </p>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}

function AskSkeleton() {
  return (
    <div className="pt-24 pb-12 bg-background min-h-screen">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        <div className="space-y-3">
          <div className="h-4 w-32 bg-muted rounded animate-pulse" />
          <div className="h-12 max-w-lg bg-muted rounded animate-pulse" />
          <div className="h-5 w-3/4 bg-muted/50 rounded animate-pulse" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-20 rounded-xl border border-border bg-card/50 animate-pulse"
            />
          ))}
        </div>
        <div className="h-[520px] rounded-xl border border-border bg-card/50 animate-pulse" />
      </div>
    </div>
  )
}

export default function AskPage() {
  return (
    <Suspense fallback={<AskSkeleton />}>
      <AskInner />
    </Suspense>
  )
}
