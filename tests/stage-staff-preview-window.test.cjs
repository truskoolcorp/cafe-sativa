const assert = require('node:assert/strict')
const fs = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const test = require('node:test')
const vm = require('node:vm')

const load = path => stripTypeScriptTypes(fs.readFileSync(require.resolve(path), 'utf8'))
  .replace(/^import .*\n/gm, '').replace(/^export /gm, '')
const windowFor = vm.runInNewContext(load('../lib/events/stage-lobby.ts') +
  load('../lib/events/stage-staff-preview-window.ts') + '\nstageStaffPreviewWindow')
const start = Date.parse('2030-12-01T06:00:00Z')
const end = start + 100_000
const slot = { start, end, onDemand: false }
const opens = start - 900_000
const closes = end + 900_000
const expires = new Date(closes).toISOString()
const project = 'abcdefghijklmnopqrst'
const env = {
  VERCEL_ENV: 'preview',
  STAGE_STAFF_REHEARSAL_ENABLED: 'true',
  STAGE_STAFF_REHEARSAL_SUPABASE_REF: project,
  NEXT_PUBLIC_SUPABASE_URL: `https://${project}.supabase.co`,
}
const phase = (now, options = env) => windowFor(slot, expires, now, options)?.phase

test('private Stage staff window has half-open before, performance, and after phases', () => {
  assert.equal(phase(opens - 1), 'waiting')
  assert.equal(windowFor(slot, expires, opens - 1, env).next, opens)
  assert.equal(phase(opens), 'before')
  assert.equal(phase(start - 1), 'before')
  assert.equal(phase(start), 'performance')
  assert.equal(phase(end - 1), 'performance')
  assert.equal(phase(end), 'after')
  assert.equal(phase(closes - 1), 'after')
  assert.equal(phase(closes), undefined)
  assert.equal(windowFor(slot, expires, start, env).next, end)
  assert.equal(windowFor(slot, expires, end, env).next, closes)
})

test('production, missing or mismatched isolation, and short invitations all fail closed', () => {
  assert.equal(phase(start, { ...env, VERCEL_ENV: 'production' }), undefined)
  assert.equal(phase(start, { ...env, STAGE_STAFF_REHEARSAL_ENABLED: undefined }), undefined)
  assert.equal(phase(start, { ...env, NEXT_PUBLIC_SUPABASE_URL: 'https://wrong.supabase.co' }), undefined)
  assert.equal(phase(start, { ...env, STAGE_STAFF_REHEARSAL_SUPABASE_REF: 'nwfxvhqbjtfvoopcadff',
    NEXT_PUBLIC_SUPABASE_URL: 'https://nwfxvhqbjtfvoopcadff.supabase.co' }), undefined)
  assert.equal(windowFor(slot, new Date(closes - 1).toISOString(), start, env), null)
  assert.equal(windowFor({ ...slot, onDemand: true }, expires, start, env), null)
  assert.equal(windowFor(slot, 'invalid', start, env), null)
})
