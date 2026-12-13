import assert from 'node:assert/strict'
import { test } from 'node:test'
import { reviewGalleryCloseLookRehearsal } from '../lib/events/gallery-close-look-rehearsal.ts'

const binding = {
  runId: 'protected-rehearsal-1', roomId: 'provider-room-1', artwork: 'where-the-brass-meets-the-tide',
  siteCommit: '1'.repeat(40), workerVersion: 'worker-1',
}
const target = { ...binding, approvedVoiceId: 'canonical-voice-fixture' }
const receipt = receiptId => ({ ...binding, receiptId, kind: 'hosted' })
const guest = ref => ({ ...receipt(`guest-${ref}`), accountRef: `account-${ref}`, sessionRef: `session-${ref}`,
  heardOpening: true, heardGuestReply: true, heardSecondLook: true, heardWrap: true })
const evidence = {
  voice: { ...receipt('voice'), voiceId: target.approvedVoiceId, model: 'eleven_v4', guestQuestionAnswered: true, usedApprovedArtworkContext: true },
  guests: [guest('first'), guest('second')],
  moderation: { ...receipt('moderation'), accountRef: 'account-moderator', roomScopeVerified: true, privateHandoffVerified: true },
  flow: { ...receipt('flow'), timedStart: true, bothVotes: true, lateJoinResumed: true, hardClose: true, noResponsePath: true },
  recovery: { ...receipt('recovery'), timeoutHeld: true, duplicatePrevented: true, noVoiceSubstitution: true, usageWithinAllowance: true },
}

test('requires all evidence for the same protected run, room, artwork and builds', () => {
  assert.deepEqual(reviewGalleryCloseLookRehearsal(target, evidence), { ready: true, missing: [] })
  for (const key of Object.keys(binding)) {
    const stale = { ...evidence.flow, [key]: 'wrong' }
    assert.deepEqual(reviewGalleryCloseLookRehearsal(target, { ...evidence, flow: stale }).missing, ['timed-audience-flow'])
  }
  assert.deepEqual(reviewGalleryCloseLookRehearsal({ ...target, approvedVoiceId: '' }, evidence).missing, ['target-binding'])
})

test('different accounts, sessions and receipts are required, with no moderator substitution', () => {
  const [first, second] = evidence.guests
  for (const invalid of [
    { accountRef: first.accountRef }, { sessionRef: first.sessionRef }, { receiptId: first.receiptId },
    { receiptId: evidence.voice.receiptId }, { accountRef: evidence.moderation.accountRef },
    { kind: 'fixture' }, { heardGuestReply: false }, { roomId: 'different-room' },
  ]) {
    assert.deepEqual(reviewGalleryCloseLookRehearsal(target, { ...evidence, guests: [first, { ...second, ...invalid }] }).missing,
      ['two-independent-guests'])
  }
})

test('submission alone, alternate voice, reused evidence and unsafe close cannot pass', () => {
  const result = reviewGalleryCloseLookRehearsal(target, { ...evidence,
    voice: { ...evidence.voice, model: 'other-model', guestQuestionAnswered: false },
    flow: { ...evidence.flow, hardClose: false }, recovery: { ...evidence.recovery, receiptId: evidence.moderation.receiptId },
  })
  assert.deepEqual(result, { ready: false, missing: ['approved-interactive-voice', 'timed-audience-flow', 'failure-and-usage-controls'] })
  assert.equal(reviewGalleryCloseLookRehearsal(target, {}).ready, false)
})
