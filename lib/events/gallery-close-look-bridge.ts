import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { reserveGallerySpeech, consumeGallerySpeech } from './gallery-close-look-speech.ts'
import { galleryVoiceOccurrence } from './gallery-close-look-dispatch.ts'
import { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'
import { authorizeGalleryWorkerStartup } from './gallery-close-look-worker-startup.ts'

// Internal adapter only; deliberately not registered as a Next.js route.
// An isolated preview deployment must provision a distinct 32-byte random
// occurrence key through its normal secret manager and independently wire
// the current operator, roster, capacity and exact reviewed speech readers.
const PATH = '/api/internal/gallery/voice-speech'
const HEX = /^[0-9a-f]{64}$/
const MAX_BODY = 8192
const MAX_SKEW_MS = 15_000
type ProtectedScope = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[0]
type Approval = NonNullable<Parameters<typeof resolveProtectedGalleryCloseLookBooking>[1]>
type SpeechDeps = Parameters<typeof reserveGallerySpeech>[2]
type BookingDeps = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[2]
type Cue = Parameters<typeof reserveGallerySpeech>[1]
type Claim = Parameters<typeof consumeGallerySpeech>[1]
export type GalleryBridgeConfig = ProtectedScope & Readonly<{
  origin: string; occurrenceKey: string; roomId: string; approvalRef: string; keyHex: string
}>
type StartupDeps = Parameters<typeof authorizeGalleryWorkerStartup>[2]
type Deps = SpeechDeps & BookingDeps & Readonly<{
  readApproval: () => Promise<Approval | null>
  // Configured by the protected deployment, not by worker requests.
  startup?: Pick<StartupDeps,'dispatchService'|'roomService'|'readAdmissions'|'readCapacity'> &
    Pick<Parameters<typeof authorizeGalleryWorkerStartup>[0],'agentName'|'agentDeployment'>
}>
const ref = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{1,256}$/.test(v)
const sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex')
const cues = ['first-look','guided-look','second-look','tally','question-1','question-2','question-fallback','close']
const isCue = (v: unknown): v is Cue => typeof v === 'string' && cues.includes(v)
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k))
const held = () => new Response(null, {status:404, headers:{'Cache-Control':'no-store'}})

function validConfig(c: GalleryBridgeConfig) {
  const occurrence = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-([0-9]{1,16})$/.exec(c.occurrenceKey)
  if (!occurrence) return false
  const start = Number(occurrence[2])
  const canonical = galleryVoiceOccurrence({eventId:occurrence[1], startsAtMs:start, approved:true})
  return c.environment === 'preview' && c.enabled === true &&
    /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(c.origin) &&
    /^[a-z0-9]{20}$/.test(c.approvedDatabaseRef) && c.approvedDatabaseRef !== 'nwfxvhqbjtfvoopcadff' &&
    c.databaseUrl === `https://${c.approvedDatabaseRef}.supabase.co` &&
    /^[0-9a-f]{40}$/.test(c.siteCommit) && ref(c.deploymentId) && ref(c.workerVersion) && ref(c.approvalRef) &&
    canonical?.key === c.occurrenceKey && canonical.room === c.roomId && HEX.test(c.keyHex)
}

function signedBytes(c: GalleryBridgeConfig, timestamp: string, nonce: string, body: Uint8Array) {
  return ['cs-gallery-speech-v1','POST',c.origin+PATH,c.deploymentId,c.siteCommit,
    c.approvedDatabaseRef,c.occurrenceKey,c.roomId,c.workerVersion,c.approvalRef,timestamp,nonce,sha(body)].join('\n')
}

async function readBody(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return null
  const reader = request.body.getReader()
  try {
    const chunks: Uint8Array[] = []; let size = 0
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY) { void reader.cancel().catch(()=>{}); return null }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  } finally { reader.releaseLock() }
}

export async function handleGallerySpeechBridge(request: Request, config: GalleryBridgeConfig, deps: Deps) {
  try {
    const c = {...config}
    if (!validConfig(c) || request.method !== 'POST' || request.url !== c.origin+PATH ||
        request.headers.get('content-type') !== 'application/json') return held()
    const timestamp = request.headers.get('x-cs-gallery-time') ?? ''
    const nonce = request.headers.get('x-cs-gallery-nonce') ?? ''
    const signature = request.headers.get('x-cs-gallery-signature') ?? ''
    const fresh = () => /^[0-9]{13}$/.test(timestamp) && Number.isSafeInteger(deps.now()) &&
      Math.abs(deps.now() - Number(timestamp)) <= MAX_SKEW_MS
    if (!HEX.test(signature) || !/^[0-9a-f]{32}$/.test(nonce) || !fresh()) return held()
    const body = await readBody(request)
    if (!body || !fresh()) return held()
    const expected = createHmac('sha256',Buffer.from(c.keyHex,'hex')).update(signedBytes(c,timestamp,nonce,body)).digest()
    if (!timingSafeEqual(expected,Buffer.from(signature,'hex'))) return held()
    const payload: unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body))
    const scope = {environment:'preview' as const,occurrenceKey:c.occurrenceKey,roomId:c.roomId,
      approvalRef:c.approvalRef,workerVersion:c.workerVersion}
    // Reuse the protected booking / display / voice checks on every operation.
    // Worker data supplies only the requested cue or preceding claim. It never
    // supplies the operator approval, provider receipt, roster or reviewed text.
    const protectedDeps: SpeechDeps = {db:deps.db,now:deps.now,async readAuthorization(cue) {
      const current = await deps.readApproval()
      if (!current || current.approvalRef !== c.approvalRef) return null
      const approval = {...current}
      const booking = await resolveProtectedGalleryCloseLookBooking(c,approval,deps)
      const occurrence = booking && galleryVoiceOccurrence(booking)
      if (!booking || occurrence?.key !== c.occurrenceKey || occurrence.room !== c.roomId) return null
      const reviewed = await deps.readAuthorization(cue)
      if (!reviewed || reviewed.booking.eventId !== booking.eventId || reviewed.booking.startsAtMs !== booking.startsAtMs ||
          reviewed.booking.approved !== true || !fresh()) return null
      const read = {...reviewed,question:reviewed.question ? {...reviewed.question} : undefined}
      const result = await deps.db.from('cs_gallery_voice_dispatches').select('provider_receipt_id')
        .eq('occurrence_key',c.occurrenceKey).maybeSingle()
      if (result.error || !result.data || result.data.provider_receipt_id !== read.receiptId || !fresh()) return null
      const final = await deps.readApproval()
      if (!final || !Object.keys(approval).every(k => final[k as keyof Approval] === approval[k as keyof Approval]) || !fresh()) return null
      return {...read,booking}
    }}
    let response: unknown
    if (deps.startup && exact(payload,['action','jobId']) && payload.action === 'join' && ref(payload.jobId)) {
      response = await authorizeGalleryWorkerStartup({...c,agentName:deps.startup.agentName,agentDeployment:deps.startup.agentDeployment},
        {action:'join',jobId:payload.jobId},{...deps,...deps.startup})
      if (!response) return held()
    } else if (deps.startup && exact(payload,['action','jobId','startupRef','participantSid']) && payload.action === 'publish' &&
      ref(payload.jobId) && ref(payload.startupRef) && ref(payload.participantSid)) {
      response = await authorizeGalleryWorkerStartup({...c,agentName:deps.startup.agentName,agentDeployment:deps.startup.agentDeployment},
        {action:'publish',jobId:payload.jobId,startupRef:payload.startupRef,participantSid:payload.participantSid},{...deps,...deps.startup})
      if (!response) return held()
    } else if (exact(payload,['action','cue']) && payload.action === 'reserve' && isCue(payload.cue)) {
      response = await reserveGallerySpeech(scope,payload.cue,protectedDeps)
      if (!response) return held()
    } else if (exact(payload,['action','claim','speech']) && payload.action === 'consume' &&
      exact(payload.claim,['occurrenceKey','cue','claimRef','speechSha256','expiresAtMs']) &&
      isCue(payload.claim.cue) && typeof payload.speech === 'string') {
      if (!await consumeGallerySpeech(scope,payload.claim as Claim,payload.speech,protectedDeps)) return held()
      response = {consumed:true}
    } else return held()
    // No success after an expired/ambiguous response. DB holds remain intact.
    if (!fresh()) return held()
    const output = JSON.stringify(response)
    const mac = createHmac('sha256',Buffer.from(c.keyHex,'hex'))
      .update(['cs-gallery-speech-response-v1',signature,sha(output)].join('\n')).digest('hex')
    return new Response(output,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-cs-gallery-response':mac}})
  } catch { return held() }
}
