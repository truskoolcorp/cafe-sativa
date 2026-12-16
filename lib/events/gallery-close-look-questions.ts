import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence, type GalleryVoiceBooking } from './gallery-close-look-dispatch.ts'
import { closeLookState } from './gallery-close-look.ts'

type Occurrence = NonNullable<ReturnType<typeof galleryVoiceOccurrence>>
type ReviewedQuestion = Readonly<{
  questionRef: string
  occurrenceKey: string
  roomId: string
  decision: 'approved-for-room' | 'held' | 'rejected'
  text: string
  reviewedTextSha256: string
}>
type Dependencies = Readonly<{
  // Trusted protected server readers only. The review source must establish
  // current scoped moderation authorization and visibility of the exact text.
  resolveBooking: () => Promise<GalleryVoiceBooking | null>
  readNextReviewedQuestion: (occurrence: Occurrence) => Promise<ReviewedQuestion | null>
  db: Pick<SupabaseClient, 'rpc'>
  now: () => number
}>
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

// A one-time claim, not a speech dispatch or proof that the guest heard a
// reply. A missing, sensitive, contested or unreviewed question never reaches
// the voice context. On ambiguity hold the claim; never re-speak automatically.
export async function claimGalleryCloseLookQuestion(deps: Dependencies) {
  try {
    const booking = await deps.resolveBooking()
    const occurrence = booking && galleryVoiceOccurrence(booking)
    if (!occurrence) return { status: 'unavailable' } as const
    const open = () => closeLookState(occurrence.startsAtMs, deps.now()).phase === 'questions'
    if (!open()) return { status: 'closed' } as const

    const question = await deps.readNextReviewedQuestion(occurrence)
    if (!question) return { status: 'none-available' } as const
    if (!open()) return { status: 'closed' } as const
    if (question.decision !== 'approved-for-room' ||
        question.occurrenceKey !== occurrence.key || question.roomId !== occurrence.room ||
        typeof question.questionRef !== 'string' || !UUID.test(question.questionRef) ||
        typeof question.text !== 'string' || question.text.length === 0 ||
        question.text.length > 500 || !question.text.trim() || question.text !== question.text.trim() ||
        /[\x00-\x1f\x7f]/.test(question.text)) return { status: 'withheld' } as const
    const reviewedText = question.text
    const digest = createHash('sha256').update(reviewedText, 'utf8').digest('hex')
    if (digest !== question.reviewedTextSha256) return { status: 'withheld' } as const

    const { data, error } = await deps.db.rpc('cs_claim_gallery_close_look_question', {
      p_occurrence_key: occurrence.key, p_question_ref: question.questionRef,
      p_reviewed_text_sha256: digest,
    })
    if (error) return { status: 'unavailable' } as const
    if (!open()) return { status: 'closed' } as const
    if (data === 'claimed') return { status: 'ready', text: reviewedText } as const
    if (data === 'already-claimed' || data === 'limit' || data === 'closed' || data === 'conflict') {
      return { status: data } as const
    }
    return { status: 'unavailable' } as const
  } catch {
    return { status: 'unavailable' } as const
  }
}
