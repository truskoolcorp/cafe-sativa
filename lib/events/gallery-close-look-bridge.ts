import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { reserveGallerySpeech, consumeGallerySpeech } from './gallery-close-look-speech.ts'
import { galleryVoiceOccurrence } from './gallery-close-look-dispatch.ts'
import { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'
import { authorizeGalleryWorkerStartup, readGalleryWorkerSpeechBinding, type GalleryWorkerSpeechProof } from './gallery-close-look-worker-startup.ts'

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
type Reviewed = Omit<NonNullable<Awaited<ReturnType<SpeechDeps['readAuthorization']>>>,'worker'>
type QuestionReview = Readonly<{
  occurrenceKey:string; roomId:string; approvalRef:string; receiptId:string;
  verifiedAtMs:number; complete:true; reviewRef:string;
  moderatorAccountRef:string; moderatorSessionRef:string;
  // Complete scoped moderation review, not a count inferred from failure.
  // The protected moderation reader verifies the complete scoped decision
  // and returns only selected room-approved text, never private handoffs.
  questions:readonly {ref:string;reviewedTextSha256:string;decision:'approved-for-room';text:string}[]
}>
type Deps = Omit<SpeechDeps,'readAuthorization'> & BookingDeps & Readonly<{
  readApproval: () => Promise<Approval | null>
  readAuthorization: (cue:Cue) => Promise<Reviewed|null>
  readQuestionReview?: () => Promise<QuestionReview|null>
  // Configured by the protected deployment, not by worker requests.
  startup?: Pick<StartupDeps,'dispatchService'|'roomService'|'readAdmissions'|'readCapacity'> &
    Pick<Parameters<typeof authorizeGalleryWorkerStartup>[0],'agentName'|'agentDeployment'>
}>
const ref = (v: unknown): v is string => typeof v === 'string' && /^[\x21-\x7e]{1,256}$/.test(v)
const sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex')
const cues = ['first-look','guided-look','second-look','tally','question-1','question-2','question-fallback','close']
const isCue = (v: unknown): v is Cue => typeof v === 'string' && cues.includes(v)
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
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
    const startup={...deps.startup}, workerScope={...c,agentName:startup.agentName,agentDeployment:startup.agentDeployment}
    const workerDeps={...deps,...startup}
    const scope = {environment:'preview' as const,occurrenceKey:c.occurrenceKey,roomId:c.roomId,
      approvalRef:c.approvalRef,workerVersion:c.workerVersion}
    // Reuse the protected booking / display / voice checks on every operation.
    // Worker data supplies only the requested cue or preceding claim. It never
    // supplies the operator approval, provider receipt, roster or reviewed text.
    const protectedDeps = (p:GalleryWorkerSpeechProof):SpeechDeps => ({db:deps.db,now:deps.now,async readAuthorization(cue) {
      const reviewed = await deps.readAuthorization(cue)
      if (!reviewed || !fresh()) return null
      const read = {...reviewed,question:reviewed.question ? {...reviewed.question} : undefined}
      const bound=await readGalleryWorkerSpeechBinding(workerScope,p,workerDeps)
      if (!bound || !bound.ready() || !fresh() || read.receiptId!==bound.receiptId ||
          read.booking.eventId!==bound.booking.eventId || read.booking.startsAtMs!==bound.booking.startsAtMs ||
          read.booking.approved!==true) return null
      return {...read,booking:bound.booking,worker:bound.worker}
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
    } else if (exact(payload,['action','worker']) && payload.action==='questions' && proof(payload.worker)) {
      const bound=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if (!bound || !bound.ready() || !fresh() || !deps.readQuestionReview) return held()
      const inQuestions=()=>deps.now()>=bound.booking.startsAtMs+600000 && deps.now()<bound.booking.startsAtMs+840000
      if (!inQuestions()) return held()
      const review=await deps.readQuestionReview()
      const verifiedAtMs=review?.verifiedAtMs
      const reviewFresh=()=>typeof verifiedAtMs==='number' && Number.isSafeInteger(verifiedAtMs) &&
        verifiedAtMs>=bound.booking.startsAtMs+600000 &&
        verifiedAtMs<=deps.now() && deps.now()-verifiedAtMs<=30000
      if (!review || review.complete!==true || review.occurrenceKey!==c.occurrenceKey || review.roomId!==c.roomId ||
          review.approvalRef!==c.approvalRef || review.receiptId!==bound.receiptId || !reviewFresh() ||
          typeof review.reviewRef!=='string' || !UUID.test(review.reviewRef) ||
          review.moderatorAccountRef!==bound.moderator.accountRef ||
          review.moderatorSessionRef!==bound.moderator.sessionRef ||
          !Array.isArray(review.questions) || review.questions.length>2 || !review.questions.every(q=>
            q && typeof q.ref==='string' && UUID.test(q.ref) && typeof q.reviewedTextSha256==='string' &&
            HEX.test(q.reviewedTextSha256) && q.decision==='approved-for-room' &&
            typeof q.text==='string' && q.text.length>0 && q.text.length<=500 &&
            q.text.trim()===q.text && !/[\x00-\x1f\x7f]/.test(q.text) && sha(q.text)===q.reviewedTextSha256) ||
          new Set(review.questions.map(q=>q.ref)).size!==review.questions.length || !inQuestions() || !fresh()) return held()
      const questions=review.questions.map(q=>({ref:q.ref,sha:q.reviewedTextSha256}))
      const moderatorDigest=sha(JSON.stringify([review.moderatorAccountRef,review.moderatorSessionRef]))
      const reviewRef=review.reviewRef
      // Reread the independent roster after the moderation read; a vanished
      // or replaced moderator may not authorize a durable room plan.
      const current=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if (!current || !current.ready() || !fresh() || !inQuestions() || !reviewFresh() ||
          current.common.p_binding_sha256!==bound.common.p_binding_sha256 || current.receiptId!==bound.receiptId ||
          sha(JSON.stringify([current.moderator.accountRef,current.moderator.sessionRef]))!==moderatorDigest) return held()
      // Atomically seal votes and selected question refs/digests. No partial
      // plan or renewed authorization after an uncertain response.
      const {data,error}=await deps.db.rpc('cs_seal_gallery_worker_question_review',{
        ...bound.common,p_startup_ref:bound.worker.startupRef,p_participant_sid_sha256:bound.worker.participantSidSha256,
        p_track_sid_sha256:bound.worker.trackSidSha256,p_questions:questions,
        p_review_ref:reviewRef,p_moderator_sha256:moderatorDigest,p_reviewed_at_ms:verifiedAtMs,
      })
      if (error || !exact(data,['compare','questionCount']) || typeof data.compare!=='boolean' ||
          data.questionCount!==questions.length || !inQuestions() || !fresh() || !reviewFresh()) return held()
      // Never send raw questions, IDs, counts or rationale to the worker.
      const final=await readGalleryWorkerSpeechBinding(workerScope,payload.worker,workerDeps)
      if (!final || !final.ready() || !fresh() || !inQuestions() || !reviewFresh() ||
          final.common.p_binding_sha256!==bound.common.p_binding_sha256 || final.receiptId!==bound.receiptId ||
          sha(JSON.stringify([final.moderator.accountRef,final.moderator.sessionRef]))!==moderatorDigest) return held()
      response={cues:[...(data.compare?['tally']:[]),...(questions.length===0?['question-fallback']:
        questions.length===1?['question-1']:['question-1','question-2'])]}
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
