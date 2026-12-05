'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { reviewStageStaffEvidence } = require('../lib/events/stage-hosted-staff-evidence.ts')
const startMs = Date.parse('2026-12-10T06:00:00Z')
const endMs = startMs + 120000
const closes = endMs + 900000
const digest = n => n.toString(16).padStart(64, '0')
const binding = { runId: 'test-staff-run', environment: 'preview', deploymentId: 'dpl_PreviewFixture',
  commitSha: 'a'.repeat(40), projectRef: 'b'.repeat(20), startMs, endMs }
const sessions = ['viewerA','viewerB','moderator'].map((role, i) =>
  ({ role, accountDigest: digest(i+20), sessionDigest: digest(i+30) }))
const preflight = { exactBinding: true, catalogPassed: true, rosterPassed: true,
  protectedServerWriteConfirmed: true, evidenceDigest: digest(40), observedMs: startMs - 120000 }
const observations = [
  ['ahnika_before','viewerA',startMs-2000,101],
  ['private_question_filtered','viewerB',startMs-1000,101],
  ['ahnika_inflight_blocked','viewerA',startMs,0,startMs-500],
  ['ahnika_new_question_blocked','viewerB',startMs],
  ['laviche_during_set','viewerB',startMs],
  ['spam_report_persisted','moderator',startMs,102],
  ['spam_hidden_viewer_a','viewerA',startMs,102],
  ['spam_hidden_viewer_b','viewerB',startMs,102],
  ['sensitive_question_and_report_queued','moderator',startMs],
  ['unscoped_review_denied','viewerB',startMs],
  ['ahnika_after','viewerA',endMs],
  ['truthful_direct_ai_answer','viewerA',endMs],
  ['ordinary_reply_without_ai_claim','viewerB',endMs],
  ['moderator_private_reply_saved','moderator',endMs,103],
  ['moderator_private_reply_received','viewerA',endMs,103],
  ['moderator_private_reply_filtered','viewerB',endMs,103],
  ['closed_window_denied','viewerA',closes],
].map(([check,role,observedMs,subject,startedMs], i) =>
  ({ check, role, observedMs, startedMs, subjectDigest: subject ? digest(subject) : undefined,
    evidenceDigest: digest(i+50), source: 'signed-in-hosted', runId: binding.runId,
    deploymentId: binding.deploymentId, projectRef: binding.projectRef, commitSha: binding.commitSha,
    sessionDigest: sessions.find(s=>s.role===role).sessionDigest }))
const packet = { preflight, sessions, observations }

test('metadata from a full correctly bound packet is only ready for manual review', () => {
  assert.deepEqual(reviewStageStaffEvidence(binding, packet, closes), { state: 'ready_for_manual_review' })
})
test('production, missing server proof, or reused identities and sessions stay held', () => {
  assert.equal(reviewStageStaffEvidence({...binding, environment:'production'}, packet, closes).reason, 'binding')
  const prod = {...binding, projectRef:'nwfxvhqbjtfvoopcadff'}
  assert.equal(reviewStageStaffEvidence(prod, packet, closes).reason, 'binding')
  const noWrite = {...packet, preflight:{...preflight, protectedServerWriteConfirmed:false}}
  assert.equal(reviewStageStaffEvidence(binding, noWrite, closes).reason, 'preflight')
  for (const key of ['accountDigest','sessionDigest']) {
    const reused = [sessions[0],{...sessions[1],[key]:sessions[0][key]},sessions[2]]
    assert.equal(reviewStageStaffEvidence(binding, {...packet,sessions:reused}, closes).reason, 'sessions')
  }
})
test('hosted evidence from a different build, mocked source or phase stays held', () => {
  for (const change of [
    { deploymentId:'dpl_OtherFixture' }, { commitSha:'c'.repeat(40) }, { source:'fixture' },
    { observedMs:startMs }, { sessionDigest:sessions[1].sessionDigest }, { runId:'other-run' },
    { projectRef:'d'.repeat(20) }, { evidenceDigest:preflight.evidenceDigest }
  ]) {
    const rows=[{...observations[0],...change},...observations.slice(1)]
    assert.equal(reviewStageStaffEvidence(binding, {...packet,observations:rows}, closes).state,'held')
  }
})
test('missing, duplicate or unrelated observations cannot complete combined checks', () => {
  const missing=observations.filter(r=>r.check!=='spam_hidden_viewer_b')
  assert.deepEqual(reviewStageStaffEvidence(binding,{...packet,observations:missing},closes).missing,['spam_hidden_viewer_b'])
  const duplicate=[...observations,observations[0]]
  assert.equal(reviewStageStaffEvidence(binding,{...packet,observations:duplicate},closes).state,'held')
  for (const check of ['spam_hidden_viewer_b','private_question_filtered','moderator_private_reply_received']) {
    const unrelated=observations.map(r=>r.check===check?{...r,subjectDigest:digest(104)}:r)
    assert.equal(reviewStageStaffEvidence(binding,{...packet,observations:unrelated},closes).state,'held')
  }
  const early=observations.map(r=>r.check==='spam_hidden_viewer_a'?{...r,observedMs:startMs-1}:r)
  assert.equal(reviewStageStaffEvidence(binding,{...packet,observations:early},closes).state,'held')
  assert.equal(reviewStageStaffEvidence(binding,{...packet,observations:[...observations].reverse()},closes).state,'ready_for_manual_review')
})
test('a request that starts during the performance is not an across-kickoff observation', () => {
  const rows=observations.map(r=>r.check==='ahnika_inflight_blocked'?{...r,startedMs:startMs}:r)
  assert.equal(reviewStageStaffEvidence(binding,{...packet,observations:rows},closes).state,'held')
  assert.equal(reviewStageStaffEvidence(binding,packet,closes-1).state,'held')
})
