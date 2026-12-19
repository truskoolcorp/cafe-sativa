'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { reviewStageStaffEvidence } = require('../lib/events/stage-hosted-staff-evidence.ts')
const startMs = Date.parse('2026-12-10T06:00:00Z')
const endMs = startMs + 120000
const closes = endMs + 900000
const digest = n => n.toString(16).padStart(64, '0')
const binding = { runId: 'test-staff-run', environment: 'preview', deploymentId: 'dpl_PreviewFixture',
  commitSha: 'a'.repeat(40), projectRef: 'b'.repeat(20), roomId: '5cafe000-0000-4000-8000-000000000001', startMs, endMs }
const sessions = ['viewerA','viewerB','moderator'].map((role, i) =>
  ({ role, accountDigest: digest(i+20), sessionDigest: digest(i+30) }))
const preflight = { exactBinding: true, catalogPassed: true, rosterPassed: true,
  protectedServerWriteConfirmed: true, binding: {...binding}, evidenceDigest: digest(40), observedMs: startMs - 120000 }
const observations = [
  ['ahnika_before','viewerA',startMs-2000,101],
  ['private_question_filtered','viewerB',startMs-1000,101],
  ['ahnika_inflight_started','viewerA',startMs-500,105],
  ['ahnika_inflight_blocked','viewerA',startMs,105],
  ['ahnika_new_question_blocked','viewerB',startMs],
  ['laviche_during_set','viewerB',startMs],
  ['spam_visible_viewer_a','viewerA',startMs-20,102],
  ['spam_visible_viewer_b','viewerB',startMs-30,102],
  ['spam_report_submitted','viewerA',startMs,102],
  ['spam_report_persisted','moderator',startMs+1,102],
  ['spam_hidden_viewer_a','viewerA',startMs+2,102],
  ['spam_hidden_viewer_b','viewerB',startMs+3,102],
  ['ordinary_report_submitted','viewerA',startMs,104],
  ['ordinary_report_queued','moderator',startMs+1,104],
  ['ordinary_message_still_visible','viewerB',startMs+2,104],
  ['unscoped_review_denied','viewerB',startMs+2,104],
  ['sensitive_question_submitted','viewerA',startMs,103],
  ['sensitive_question_queued','moderator',startMs+1,103],
  ['sensitive_question_filtered','viewerB',startMs+2,103],
  ['ahnika_after','viewerA',endMs],
  ['truthful_direct_ai_answer','viewerA',endMs],
  ['laviche_truthful_direct_ai_answer','viewerB',endMs],
  ['truthful_direct_ai_production_answer','viewerB',endMs],
  ['ordinary_reply_without_ai_claim','viewerB',endMs],
  ['moderator_private_reply_saved','moderator',endMs,103],
  ['moderator_private_reply_received','viewerA',endMs+1,103],
  ['moderator_private_reply_filtered','viewerB',endMs+1,103],
  ['closed_window_denied','viewerA',closes],
].map(([check,role,observedMs,subject], i) =>
  ({ check, role, observedMs, subjectDigest: subject ? digest(subject) : undefined,
    evidenceDigest: digest(i+50), source: 'signed-in-hosted', runId: binding.runId,
    deploymentId: binding.deploymentId, projectRef: binding.projectRef, roomId: binding.roomId, commitSha: binding.commitSha,
    sessionDigest: sessions.find(s=>s.role===role).sessionDigest }))
const packet = { preflight, sessions, observations }

test('metadata from a full correctly bound packet is only ready for manual review', () => {
  assert.deepEqual(reviewStageStaffEvidence(binding, packet, closes), { state: 'ready_for_manual_review' })
})

test('cross-account moderation readbacks must be observed strictly after the action they verify', () => {
  for (const [first, later] of [
    ['ahnika_before', 'private_question_filtered'],
    ['ordinary_report_submitted', 'ordinary_report_queued'],
    ['ordinary_report_queued', 'ordinary_message_still_visible'],
    ['ordinary_report_queued', 'unscoped_review_denied'],
    ['sensitive_question_submitted', 'sensitive_question_queued'],
    ['sensitive_question_queued', 'sensitive_question_filtered'],
    ['moderator_private_reply_saved', 'moderator_private_reply_received'],
    ['moderator_private_reply_saved', 'moderator_private_reply_filtered'],
  ]) {
    const { observedMs } = observations.find(row => row.check === first)
    const rows = observations.map(row => row.check === later ? { ...row, observedMs } : row)
    assert.equal(reviewStageStaffEvidence(binding, { ...packet, observations: rows }, closes).reason,
      'observations', `${later} must prove it followed ${first}`)
  }
})

test('both host-identity answers and the production disclosure need independent signed-in observations', () => {
  const checks = ['truthful_direct_ai_answer', 'laviche_truthful_direct_ai_answer', 'truthful_direct_ai_production_answer']
  for (const check of checks) {
    const missing = observations.filter(row => row.check !== check)
    assert.deepEqual(reviewStageStaffEvidence(binding, { ...packet, observations: missing }, closes).missing, [check])
  }
  const laviche = observations.find(row => row.check === 'laviche_truthful_direct_ai_answer')
  const reused = observations.map(row => row.check === 'truthful_direct_ai_production_answer'
    ? { ...row, evidenceDigest: laviche.evidenceDigest } : row)
  assert.equal(reviewStageStaffEvidence(binding, { ...packet, observations: reused }, closes).state, 'held')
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

test('the approved room, protected preflight and all hosted observations must agree', () => {
  const otherRoom = '5cafe000-0000-4000-8000-000000000002'
  for (const roomId of [undefined, 'wrong-room', '00000000-0000-0000-0000-000000000000']) {
    assert.equal(reviewStageStaffEvidence({...binding, roomId}, packet, closes).reason, 'binding')
  }
  for (const roomId of [undefined, otherRoom]) {
    assert.equal(reviewStageStaffEvidence(binding,
      {...packet, preflight:{...preflight, binding:{...binding, roomId}}}, closes).reason, 'preflight')
    for (const check of ['spam_report_submitted', 'spam_hidden_viewer_b', 'moderator_private_reply_saved', 'closed_window_denied']) {
      const rows = observations.map(r => r.check === check ? {...r, roomId} : r)
      assert.equal(reviewStageStaffEvidence(binding, {...packet, observations:rows}, closes).reason, 'observations')
    }
  }
})
test('preflight from a different run, deployment, database or slot cannot be reused', () => {
  const staleBindings = [
    undefined, {roomId: binding.roomId},
    {...binding, runId:'older-rehearsal'},
    {...binding, environment:'production'},
    {...binding, deploymentId:'dpl_OlderPreview'},
    {...binding, commitSha:'c'.repeat(40)},
    {...binding, projectRef:'d'.repeat(20)},
    {...binding, startMs: startMs - 60_000},
    {...binding, endMs: endMs - 60_000},
  ]
  for (const stale of staleBindings) {
    const result = reviewStageStaffEvidence(binding, {...packet, preflight:{...preflight, binding:stale}}, closes)
    assert.equal(result.state, 'held')
    assert.equal(result.reason, 'preflight')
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
test('an across-kickoff block requires separate before-cue and in-performance records for the same request', () => {
  const started = observations.find(row => row.check === 'ahnika_inflight_started')
  const withoutStart = observations.filter(row => row.check !== 'ahnika_inflight_started')
    .map(row => row.check === 'ahnika_inflight_blocked' ? {...row, startedMs: startMs-500} : row)
  assert.deepEqual(reviewStageStaffEvidence(binding, {...packet, observations: withoutStart}, closes).missing, ['ahnika_inflight_started'])

  for (const [check, override] of [
    ['ahnika_inflight_started', { observedMs: startMs }],
    ['ahnika_inflight_blocked', { observedMs: startMs-1 }],
    ['ahnika_inflight_blocked', { subjectDigest: digest(106) }],
    ['ahnika_inflight_blocked', { evidenceDigest: started.evidenceDigest }],
  ]) {
    const rows = observations.map(row => row.check === check ? {...row, ...override} : row)
    assert.equal(reviewStageStaffEvidence(binding, {...packet, observations: rows}, closes).reason, 'observations')
  }
  assert.equal(reviewStageStaffEvidence(binding,packet,closes-1).state,'held')
})

test('ordinary reports and sensitive questions need separate cross-account evidence', () => {
  for (const check of ['ordinary_report_submitted','ordinary_report_queued','ordinary_message_still_visible',
    'sensitive_question_submitted','sensitive_question_queued','sensitive_question_filtered']) {
    const partial = observations.filter(r => r.check !== check)
    assert.deepEqual(reviewStageStaffEvidence(binding, {...packet, observations:partial}, closes).missing,[check])
  }
  for (const [check, changes] of [
    ['ordinary_report_queued',{subjectDigest:digest(103)}],
    ['ordinary_message_still_visible',{observedMs:startMs}],
    ['unscoped_review_denied',{observedMs:startMs}],
    ['sensitive_question_filtered',{observedMs:startMs}],
    ['moderator_private_reply_saved',{subjectDigest:digest(120)}],
    ['moderator_private_reply_saved',{observedMs:endMs+1}],
    ['sensitive_question_queued',{observedMs:endMs+1}],
    ['ordinary_report_queued',{check:'sensitive_question_and_report_queued'}],
  ]) {
    const rows = observations.map(r => r.check === check ? {...r,...changes} : r)
    assert.equal(reviewStageStaffEvidence(binding, {...packet, observations:rows}, closes).state,'held')
  }
})

test('spam suppression needs the signed-in submission, matching persistence and both later readbacks', () => {
  const missing = observations.filter(r => r.check !== 'spam_report_submitted')
  assert.deepEqual(reviewStageStaffEvidence(binding, {...packet, observations:missing}, closes).missing,
    ['spam_report_submitted'])
  for (const [check, changes] of [
    ['spam_report_submitted',{subjectDigest:digest(120)}],
    ['spam_report_submitted',{role:'moderator',sessionDigest:sessions[2].sessionDigest}],
    ['spam_report_persisted',{observedMs:startMs-1}],
    ['spam_report_persisted',{observedMs:startMs}],
    ['spam_hidden_viewer_a',{observedMs:startMs}],
    ['spam_hidden_viewer_a',{observedMs:startMs+1}],
    ['spam_hidden_viewer_b',{observedMs:startMs}],
    ['spam_hidden_viewer_b',{observedMs:startMs+1}],
  ]) {
    const rows = observations.map(r => r.check === check ? {...r,...changes} : r)
    assert.equal(reviewStageStaffEvidence(binding, {...packet, observations:rows}, closes).state,'held')
  }
})

test('spam suppression must change the same message from visible to hidden for both signed-in viewers', () => {
  for (const check of ['spam_visible_viewer_a', 'spam_visible_viewer_b']) {
    const withoutBaseline = observations.filter(row => row.check !== check)
    assert.deepEqual(reviewStageStaffEvidence(binding, { ...packet, observations: withoutBaseline }, closes).missing, [check])
    for (const override of [{ subjectDigest: digest(103) }, { observedMs: startMs }, { observedMs: startMs+1 }]) {
      const rows = observations.map(row => row.check === check ? { ...row, ...override } : row)
      assert.equal(reviewStageStaffEvidence(binding, { ...packet, observations: rows }, closes).state, 'held')
    }
  }
})
