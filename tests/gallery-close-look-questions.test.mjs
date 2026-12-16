import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { claimGalleryCloseLookQuestion } from '../lib/events/gallery-close-look-questions.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const occurrence = galleryVoiceOccurrence(booking)
const text = 'How does the light change the mood?'
const digest = createHash('sha256').update(text).digest('hex')
const question = { questionRef: '339fc640-80d0-472a-9d92-ea2d1bcd8f95', occurrenceKey: occurrence.key,
  roomId: occurrence.room, decision: 'approved-for-room', text, reviewedTextSha256: digest }
function makeDeps(overrides = {}) {
  const calls = []
  const deps = {
    resolveBooking: async () => booking,
    readNextReviewedQuestion: async target => { assert.deepEqual(target, occurrence); return question },
    now: () => start + 600_001,
    db: { rpc: async (name, args) => { calls.push({ name, args }); return { data: 'claimed', error: null } } },
    ...overrides,
  }
  return { deps, calls }
}
test('claim only exact reviewed text and return no author or private handoff metadata', async () => {
  const { deps, calls } = makeDeps({ readNextReviewedQuestion: async () => ({ ...question, accountId: 'private', privateHandoff: 'private' }) })
  assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'ready', text })
  assert.deepEqual(calls, [{ name: 'cs_claim_gallery_close_look_question', args: {
    p_occurrence_key: occurrence.key, p_question_ref: question.questionRef, p_reviewed_text_sha256: digest,
  } }])
})
test('held, rejected, modified, cross-room, malformed and overlong questions never reach the RPC', async () => {
  for (const change of [{ decision: 'held' }, { decision: 'rejected' }, { decision: 'unknown' },
    { roomId: 'other' }, { occurrenceKey: 'other' }, { text: 'Changed text' }, { text: 'x'.repeat(501) },
    { text: ' ' }, { text: 'line\nbreak' }, { questionRef: 'invalid' }, { reviewedTextSha256: undefined }]) {
    const { deps, calls } = makeDeps({ readNextReviewedQuestion: async () => ({ ...question, ...change }) })
    assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'withheld' })
    assert.equal(calls.length, 0)
  }
  const { deps, calls } = makeDeps({ readNextReviewedQuestion: async () => null })
  assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'none-available' })
  assert.equal(calls.length, 0)
})
test('question windows and elapsed time across awaits hold safely', async () => {
  for (const elapsed of [-1, 599999, 840000, 900000]) {
    const { deps, calls } = makeDeps({ now: () => start + elapsed })
    assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'closed' })
    assert.equal(calls.length, 0)
  }
  const clocks = [start + 600001, start + 600002, start + 840000]
  const { deps, calls } = makeDeps({ now: () => clocks.shift() })
  assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'closed' })
  assert.equal(calls.length, 1)
})
test('reconnects, caps, conflicting reviews and ambiguous errors cannot return speech context', async () => {
  for (const state of ['already-claimed', 'limit', 'closed', 'conflict', 'unexpected']) {
    const { deps } = makeDeps({ db: { rpc: async () => ({ data: state, error: null }) } })
    assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: state === 'unexpected' ? 'unavailable' : state })
  }
  let writes = 0
  const { deps } = makeDeps({ db: { rpc: async () => { writes++; throw Error('timeout') } } })
  assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'unavailable' })
  assert.equal(writes, 1)
})

test('the returned question remains the exact reviewed text across the claim await', async () => {
  const mutable = { ...question }
  const { deps } = makeDeps({
    readNextReviewedQuestion: async () => mutable,
    db: { rpc: async () => { mutable.text = 'unreviewed replacement'; return { data: 'claimed', error: null } } },
  })
  assert.deepEqual(await claimGalleryCloseLookQuestion(deps), { status: 'ready', text })
})
