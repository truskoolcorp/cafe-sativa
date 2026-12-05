const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const ts = require('typescript')
const vm = require('node:vm')

const source = fs.readFileSync('lib/events/stage-program.ts', 'utf8')
const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const scope = { exports: {}, URL }
vm.runInNewContext(output, scope)
const { validStageProgram, validStageProgramCta, stageProgramStatusLabel } = scope.exports
const { toStageCanaryView } = require('../lib/events/stage-canary-view.ts')

const program = {
  id: 'artist-show-canary', slug: 'artist-show', title: 'Artist — Song', subtitle: 'A Stage performance', performer: 'Artist',
  format: 'concert', state: 'preview', prerecorded: true,
  media: { video: '/api/video', poster: '/api/poster', accessibleLabel: 'Artist performing' },
  lobby: { accessibility: 'Captioned performance.', chatRules: ['Be welcoming.'] },
  interaction: { mode: 'local_rehearsal', reactions: ['Encore'] },
  ctas: [{ id: 'listen', kind: 'music', label: 'Listen', verification: 'held', heldReason: 'Exact destination not verified.' }],
  replay: { status: 'not_started' }, disclosure: 'AI-assisted production.',
}

test('generic preview program passes without inventing a destination', () => {
  assert.equal(validStageProgram(program), true)
  assert.equal(stageProgramStatusLabel(program), 'Private canary preview')
})

test('held CTA fails closed and verified CTA requires HTTPS evidence', () => {
  assert.equal(validStageProgramCta({ id: 'listen', kind: 'music', label: 'Listen', verification: 'held', heldReason: 'Not verified.' }), true)
  assert.equal(validStageProgramCta({ id: 'listen', kind: 'music', label: 'Listen', verification: 'held', destination: 'https://example.com', heldReason: 'Not verified.' }), false)
  assert.equal(validStageProgramCta({ id: 'listen', kind: 'music', label: 'Listen', verification: 'verified', destination: 'http://example.com', verificationEvidence: 'owner:approved' }), false)
  assert.equal(validStageProgramCta({ id: 'listen', kind: 'music', label: 'Listen', verification: 'verified', destination: 'https://example.com', verificationEvidence: 'owner:approved' }), true)
})

test('a prerecorded feed cannot be labeled live', () => {
  assert.equal(validStageProgram({ ...program, state: 'live' }), false)
  assert.equal(validStageProgram({ ...program, state: 'premiere' }), true)
})

test('projected local preview exposes only display fields, not the trivia answer or evidence', () => {
  const withPrivateFields = {
    ...program,
    media: { ...program.media, approvalRef: 'private-asset-approval' },
    lobby: { ...program.lobby, startsAt: '2026-12-01T06:00:00Z' },
    interaction: { ...program.interaction, activityPlan: {
      doorsAtMs: -1000, roomClosesAtMs: 5000,
      cues: [{ id: 'trivia', kind: 'trivia', prompt: 'Which item?', opensAtMs: 0, closesAtMs: 1000, revealsAtMs: 2000,
        options: [{ id: 'secret-answer', label: 'A' }, { id: 'other', label: 'B' }], correctOptionId: 'secret-answer' }],
    } },
    ctas: [{ ...program.ctas[0], heldReason: 'internal-hold-reason' },
      { id: 'track', label: 'Official track', kind: 'music', verification: 'verified',
        destination: 'https://example.com/track/verified', verificationEvidence: 'private-destination-reference' }],
    replay: { status: 'ready', href: '/private/replay' },
  }
  const view = toStageCanaryView(withPrivateFields)
  assert.deepEqual(view.links, [{ id: 'track', label: 'Official track', href: 'https://example.com/track/verified' }])
  assert.deepEqual(view.heldLinks, [{ id: 'listen', label: 'Listen' }])
  assert.equal(view.lobby.hasBoundStart, true)
  assert.equal(view.hasReplay, true)
  assert.doesNotMatch(JSON.stringify(view), /activityPlan|secret-answer|internal-hold|private-|2026-12-01/)
})

test('uncertain link or non-local program cannot pass the private canary projection', () => {
  assert.equal(toStageCanaryView({ ...program, state: 'scheduled' }), null)
  assert.equal(toStageCanaryView({ ...program, interaction: { ...program.interaction, mode: 'moderated_live' } }), null)
  assert.equal(toStageCanaryView({ ...program, ctas: [{ ...program.ctas[0], destination: 'https://example.com/unverified' }] }), null)
})
