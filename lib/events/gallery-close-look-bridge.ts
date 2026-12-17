import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { reserveGallerySpeech, consumeGallerySpeech } from './gallery-close-look-speech.ts'
import { galleryVoiceOccurrence, isGalleryQAWorkerTarget } from './gallery-close-look-dispatch.ts'
import { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'
import { authorizeGalleryWorkerStartup, readGalleryWorkerSpeechBinding, type GalleryWorkerSpeechProof } from './gallery-close-look-worker-startup.ts'
import { galleryModeratorDigest, prepareGalleryQuestionPlan, prepareGalleryUnattendedQuestionPlan, readGalleryReviewedAnswer } from './gallery-close-look-moderation.ts'
import { readGalleryCanonicalCue } from './gallery-close-look-canonical-cues.ts'
import { isCanonicalGalleryArtwork } from './gallery-close-look-grounded-answer.ts'
import { galleryRoomScope } from './gallery-close-look-lifecycle.ts'

// Internal adapter only; deliberately not registered as a Next.js route.
// An isolated preview deployment must provision a distinct 32-byte random
// occurrence key through its normal secret manager and independently wire
// the current operator, roster and capacity readers. Speech comes from
// committed canonical cues or the sealed protected moderation source.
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
type Deps = Omit<SpeechDeps,'readAuthorization'> & BookingDeps & Readonly<{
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
const proof = (v:unknown):v is GalleryWorkerSpeechProof => exact(v,['jobId','startupRef','participantSid','trackSid']) &&
  ref(v.jobId) && ref(v.startupRef) && ref(v.participantSid) && ref(v.trackSid)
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
    if (!deps.startup) return held()
    // Authenticate the exact occurrence and deployment without touching a
    // booking, claim, provider or database. This is reachability only, not
    // operator approval, hosted evidence or permission to join the room.
    if (exact(payload,['action','agentName','agentDeployment']) && payload.action === 'probe') {
      if (!isGalleryQAWorkerTarget(payload.agentName,payload.agentDeployment)||
          payload.agentName!==deps.startup.agentName||payload.agentDeployment!==deps.startup.agentDeployment||!fresh()) return held()
      const output = JSON.stringify({reachable:true})
      const mac = createHmac('sha256',Buffer.from(c.keyHex,'hex'))
        .update(['cs-gallery-speech-response-v1',signature,sha(output)].join('\n')).digest('hex')
      return new Response(output,{status:200,headers:{'Content-Type':'application/json','Cache-Control':'no-store','x-cs-gallery-response':mac}})
    }
    const startup={...deps.startup}, workerScope={...c,agentName:startup.agentName,agentDeployment:startup.agentDeployment}
    const workerDeps={...deps,...startup}
    const openingScope=galleryRoomScope(c,startup.agentName,startup.agentDeployment)
    const scope = {environment:'preview' as const,occurrenceKey:c.occurrenceKey,roomId:c.roomId,
      approvalRef:c.approvalRef,workerVersion:c.workerVersion}
    // Reuse the protected booking / display / voice checks on every operation.
    // Worker data supplies only the requested cue or preceding claim. It never
    // supplies the operator approval, provider receipt, roster or reviewed text.
    const protectedDeps = (p:GalleryWorkerSpeechProof):SpeechDeps => ({db:deps.db,now:deps.now,openingScope,async readAuthorization(cue) {
      const bound=await readGalleryWorkerSpeechBinding(workerScope,p,workerDeps)
      if(!bound||!bound.ready()||!fresh()||!isCanonicalGalleryArtwork(bound.approval))return null
      const reviewed=cue==='question-1'||cue==='question-2'?await readGalleryReviewedAnswer(bound,cue,deps.db):null
      const approvedSpeech=cue==='question-1'||cue==='question-2'?reviewed?.approvedSpeech:
        await readGalleryCanonicalCue(bound,cue,deps.db,deps.now)
      if(!approvedSpeech||!fresh())return null
      const final=await readGalleryWorkerSpeechBinding(workerScope,p,workerDeps)
      if(!final||!final.ready()||!fresh()||final.common.p_binding_sha256!==bound.common.p_binding_sha256||
        final.receiptId!==bound.receiptId||galleryModeratorDigest(final.moderator)!==galleryModeratorDigest(bound.moderator))return null
      return {approvedSpeech,question:reviewed?.question,booking:final.booking,cue,approvalRef:c.approvalRef,roomId:c.roomId,
        workerVersion:c.workerVersion,receiptId:final.receiptId,worker:final.worker}
    }})
    let response: unknown
    if (exact(payload,['action','jobId']) && payload.action === 'join' && ref(payload.jobId)) {
      response = await authorizeGalleryWorkerStartup(workerScope,{action:'join',jobId:payload.jobId},workerDeps)
      if (!response) return held()
    } else if (exact(payload,['action','jobId','startupRef','participantSid']) && payload.action === 'publish' &&
      ref(payload.jobId) && ref(payload.startupRef) && ref(payload.participantSid)) {
      response = await authorizeGalleryWorkerStartup(workerScope,
        {action:'publish',jobId:payload.jobId,startupRef:payload.startupRef,participantSid:payload.participantSid},workerDeps)
      if (!response) return held()
    } else if (exact(payload,['action','worker']) && payload.action==='confirm' && proof(payload.worker)) {
      response=await authorizeGalleryWorkerStartup(workerScope,{action:'confirm',...payload.worker},workerDeps)
      if (!response) return held()
    } else if (exact(payload,['action','worker']) && payload.action==='opening-ready' && proof(payload.worker)) {
      const bound=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if(!bound||!bound.ready()||!fresh()||!isCanonicalGalleryArtwork(bound.approval))return held()
      const {data,error}=await deps.db.rpc('cs_gallery_runtime_opening_speech',{p_scope:openingScope,p_action:'read',p_args:{
        ...bound.common,p_startup_ref:bound.worker.startupRef,p_participant_sid_sha256:bound.worker.participantSidSha256,p_track_sid_sha256:bound.worker.trackSidSha256}})
      if(error||typeof data!=='boolean'||!bound.ready()||!fresh())return held()
      response={ready:data}
    } else if (exact(payload,['action','worker']) && payload.action==='questions' && proof(payload.worker)) {
      const bound=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if (!bound || !bound.ready() || !fresh() || !isCanonicalGalleryArtwork(bound.approval)) return held()
      const inQuestions=()=>deps.now()>=bound.booking.startsAtMs+600000 && deps.now()<bound.booking.startsAtMs+840000
      if (!inQuestions()) return held()
      const worker=payload.worker
      const plan=bound.approval.unattendedQuestionPolicy==='canonical-facts-v1'?
        await prepareGalleryUnattendedQuestionPlan(bound,workerDeps,async()=>fresh()&&inQuestions()?
          await readGalleryWorkerSpeechBinding(workerScope,worker,workerDeps):null):
        await prepareGalleryQuestionPlan(bound,deps.db)
      if (!plan||!fresh()||!inQuestions()) return held()
      const final=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if (!final||!final.ready()||!fresh()||!inQuestions()||
          final.common.p_binding_sha256!==bound.common.p_binding_sha256||final.receiptId!==bound.receiptId||
          galleryModeratorDigest(final.moderator)!==galleryModeratorDigest(bound.moderator)) return held()
      response={cues:[...(plan.compare?['tally']:[]),...(plan.questionCount===0?['question-fallback']:
        plan.questionCount===1?['question-1']:['question-1','question-2'])]}
    } else if (exact(payload,['action','cue','worker']) && payload.action === 'reserve' && isCue(payload.cue) && proof(payload.worker)) {
      response = await reserveGallerySpeech(scope,payload.cue,protectedDeps(payload.worker))
      if (!response) return held()
    } else if (exact(payload,['action','claim','speech','worker']) && payload.action === 'consume' && proof(payload.worker) &&
      exact(payload.claim,['occurrenceKey','cue','claimRef','speechSha256','expiresAtMs']) &&
      isCue(payload.claim.cue) && typeof payload.speech === 'string') {
      if (!await consumeGallerySpeech(scope,payload.claim as Claim,payload.speech,protectedDeps(payload.worker))) return held()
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
