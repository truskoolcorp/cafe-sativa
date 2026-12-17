import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import type { GalleryRoomScope } from './gallery-close-look-lifecycle.ts'

const WINDOWS = {
  'first-look': [0,120000], 'guided-look': [120000,360000], 'second-look': [360000,600000],
  tally: [600000,840000], 'question-1': [600000,840000], 'question-2': [600000,840000],
  'question-fallback': [600000,840000], close: [840000,900000],
} as const
type Cue = keyof typeof WINDOWS
export type GalleryWorkerBinding = Readonly<{startupRef:string;bindingSha256:string;participantSidSha256:string;trackSidSha256:string}>
type Authorization = Readonly<{
  booking: GalleryVoiceBooking
  approvalRef: string
  roomId: string
  workerVersion: string
  receiptId: string
  cue: Cue
  approvedSpeech: string
  worker: GalleryWorkerBinding
  question?: { ref: string; reviewedTextSha256: string }
}>
type Claim = Readonly<{
  occurrenceKey: string
  cue: Cue
  claimRef: string
  speechSha256: string
  expiresAtMs: number
}>
type Scope = Readonly<{
  environment: 'preview'
  occurrenceKey: string
  roomId: string
  workerVersion: string
  approvalRef: string
}>
type Dependencies = Readonly<{
  db: Pick<SupabaseClient, 'rpc'>
  now: () => number
  // The protected bridge always supplies this exact scope. First-look
  // readiness and the speech mutation execute in one DB transaction.
  openingScope?: GalleryRoomScope
  // A trusted protected reader must independently authenticate the exact
  // worker, current isolated booking, authorization, moderator, allowance,
  // receipt and reviewed question/output. Never use an audience body as this
  // reader. Missing/revoked/changed approvals must return null.
  readAuthorization: (cue: Cue) => Promise<Authorization | null>
}>
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const SHA = /^[0-9a-f]{64}$/
const ref = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 256 && v.trim() === v
const cueValid = (v: unknown): v is Cue => typeof v === 'string' && Object.hasOwn(WINDOWS, v)
const speechValid = (v: unknown): v is string => typeof v === 'string' && v.trim() === v && v.length > 0 && v.length <= 600 && !/[\x00-\x1f\x7f]/.test(v)
const digest = (speech: string) => createHash('sha256').update(speech, 'utf8').digest('hex')

function readBinding(scope: Scope, cue: Cue, read: Authorization | null, now: number) {
  if (!read || scope.environment !== 'preview' || !cueValid(cue) || !Number.isSafeInteger(now) ||
      !ref(scope.workerVersion) || !ref(scope.approvalRef) || read.approvalRef !== scope.approvalRef ||
      read.workerVersion !== scope.workerVersion || read.cue !== cue ||
      !ref(read.receiptId) || !speechValid(read.approvedSpeech)) return null
  const occurrence = galleryVoiceOccurrence(read.booking)
  if (!occurrence || occurrence.key !== scope.occurrenceKey || occurrence.room !== scope.roomId ||
      read.roomId !== occurrence.room) return null
  const [opens, closes] = WINDOWS[cue]
  const expiresAtMs = occurrence.startsAtMs + closes
  if (!Number.isSafeInteger(expiresAtMs) || now < occurrence.startsAtMs + opens || now >= expiresAtMs) return null
  const question = read.question
  if (cue === 'question-1' || cue === 'question-2') {
    if (!question || typeof question.ref !== 'string' || !UUID.test(question.ref) ||
        typeof question.reviewedTextSha256 !== 'string' || !SHA.test(question.reviewedTextSha256)) return null
  } else if (question !== undefined) return null
  const worker=read.worker
  if (!worker || !UUID.test(worker.startupRef) || !SHA.test(worker.bindingSha256) ||
      !SHA.test(worker.participantSidSha256) || !SHA.test(worker.trackSidSha256)) return null
  return { occurrenceKey: occurrence.key, receiptId: read.receiptId, speech: read.approvedSpeech,
    speechSha256: digest(read.approvedSpeech), expiresAtMs, questionRef: question?.ref ?? null,
    questionSha256: question?.reviewedTextSha256 ?? null, worker:{...worker} }
}
const workerArgs=(worker:GalleryWorkerBinding)=>({p_startup_ref:worker.startupRef,p_binding_sha256:worker.bindingSha256,
  p_participant_sid_sha256:worker.participantSidSha256,p_track_sid_sha256:worker.trackSidSha256})

// Prepared output contains no audience identity, raw review text or provider
// credentials. A failed or ambiguous reserve is held; do not call it again
// to recover a claim. No provider call or endpoint exists in this module.
export async function reserveGallerySpeech(scope: Scope, cue: Cue, deps: Dependencies) {
  try {
    const pinned = { ...scope }
    if (pinned.environment !== 'preview' || !cueValid(cue)) return null
    const b = readBinding(pinned, cue, await deps.readAuthorization(cue), deps.now())
    if (!b) return null
    const args = {
      p_occurrence_key: b.occurrenceKey, p_receipt_id: b.receiptId, p_cue: cue,
      ...workerArgs(b.worker),
      p_speech_sha256: b.speechSha256, p_question_ref: b.questionRef, p_question_sha256: b.questionSha256,
    }
    const { data, error } = cue==='first-look'&&deps.openingScope?
      await deps.db.rpc('cs_gallery_runtime_opening_speech',{p_scope:deps.openingScope,p_action:'reserve',p_args:args}):
      await deps.db.rpc('cs_claim_gallery_worker_speech',args)
    if (error || !data || data.occurrenceKey !== b.occurrenceKey || data.cue !== cue ||
        typeof data.claimRef !== 'string' || !UUID.test(data.claimRef) ||
        data.speechSha256 !== b.speechSha256 || data.expiresAtMs !== b.expiresAtMs ||
        !Number.isSafeInteger(deps.now()) || deps.now() >= b.expiresAtMs) return null
    const claim: Claim = { occurrenceKey: b.occurrenceKey, cue, claimRef: data.claimRef,
      speechSha256: b.speechSha256, expiresAtMs: b.expiresAtMs }
    return { claim, speech: b.speech }
  } catch { return null }
}

// Re-read current approval and exact text before a one-time database consume.
// Return true only on the definitive DB result. The authenticated bridge and
// worker must verify the exact same UTF-8 speech hash before the TTS dial.
export async function consumeGallerySpeech(scope: Scope, claim: Claim, speech: string, deps: Dependencies) {
  try {
    const pinned = { ...scope }
    const c = { ...claim }
    if (pinned.environment !== 'preview' || !cueValid(c.cue) || c.occurrenceKey !== pinned.occurrenceKey ||
        typeof c.claimRef !== 'string' || !UUID.test(c.claimRef) || !speechValid(speech) ||
        digest(speech) !== c.speechSha256) return false
    const b = readBinding(pinned, c.cue, await deps.readAuthorization(c.cue), deps.now())
    if (!b || b.speech !== speech || b.speechSha256 !== c.speechSha256 || b.expiresAtMs !== c.expiresAtMs) return false
    const args = {
      p_occurrence_key: b.occurrenceKey, p_receipt_id: b.receiptId, p_cue: c.cue,
      ...workerArgs(b.worker),
      p_claim_ref: c.claimRef, p_speech_sha256: b.speechSha256,
      p_question_ref: b.questionRef, p_question_sha256: b.questionSha256,
    }
    const { data, error } = c.cue==='first-look'&&deps.openingScope?
      await deps.db.rpc('cs_gallery_runtime_opening_speech',{p_scope:deps.openingScope,p_action:'consume',p_args:args}):
      await deps.db.rpc('cs_consume_gallery_worker_speech',args)
    return !error && data === true && Number.isSafeInteger(deps.now()) && deps.now() < b.expiresAtMs
  } catch { return false }
}
