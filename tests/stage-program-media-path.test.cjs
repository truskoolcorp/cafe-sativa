const test = require('node:test')
const assert = require('node:assert/strict')
const { validStageProgram } = require('../lib/events/stage-program.ts')
const { toStageCanaryView } = require('../lib/events/stage-canary-view.ts')

const program = {
  id: 'next-show', slug: 'next-show', title: 'Next show', subtitle: 'Private review', performer: 'Artist',
  format: 'concert', state: 'preview', prerecorded: true,
  media: { video: '/api/preview/stage?asset=video', poster: '/api/preview/stage?asset=poster', accessibleLabel: 'Performance' },
  lobby: { accessibility: 'Captions', chatRules: ['Be welcoming'] },
  interaction: { mode: 'local_rehearsal', reactions: ['Encore'] },
  ctas: [{ id: 'listen', kind: 'music', label: 'Listen', verification: 'held', heldReason: 'Unverified' }],
  replay: { status: 'not_started' }, disclosure: 'Private review',
}

test('local media relay, canonical file path, and exact query survive private projection', () => {
  assert.equal(validStageProgram(program), true)
  assert.deepEqual(toStageCanaryView(program).media, program.media)
  assert.equal(validStageProgram({ ...program, media: { ...program.media, video: '/media/show%20one.mp4' } }), true)
})

test('ambiguous and external media paths hold on both video and poster before projection', () => {
  const bad = ['//evil.example/video', '/\\evil.example/video', '/\t/evil.example/video',
    'https://evil.example/video', 'javascript:alert(1)', '/a/../video', '/a/%2e%2e/video',
    '/%2f%2fevil.example/video', '/%5cevil.example/video', '/%252fvideo', '/%00video',
    '/video#fragment', '/video%ZZ', '/', '/video name.mp4', null, {}]
  for (const path of bad) for (const field of ['video','poster']) {
    const candidate = { ...program, media: { ...program.media, [field]: path } }
    assert.equal(validStageProgram(candidate), false, `${field}: ${String(path)}`)
    assert.equal(toStageCanaryView(candidate), null)
  }
})

test('ambiguous occurrence identifiers and duplicate card identifiers hold', () => {
  for (const id of ['next-show\n', '', 123, 'a'.repeat(65)]) {
    assert.equal(validStageProgram({ ...program, id }), false)
    assert.equal(validStageProgram({ ...program, slug: id }), false)
  }
  assert.equal(toStageCanaryView({ ...program, ctas: [program.ctas[0], program.ctas[0]] }), null)
  assert.equal(toStageCanaryView({ ...program, ctas: Array(1) }), null)
})
