const fs = require('node:fs')
const ts = require('typescript')
const vm = require('node:vm')
const assert = require('node:assert/strict')
const { test } = require('node:test')

function harness({ rows = [], live = true, configured = true, origin = true, admission = true } = {}) {
  let reads = 0
  function load(file) {
    const c = { exports: {}, AbortSignal, process: { env: configured ? { ANTHROPIC_API_KEY: 'test-only' } : {} },
      require(name) {
        if (name === '@/lib/gallery/zaria') return load('lib/gallery/zaria.ts')
        if (name.endsWith('/glyph-live')) return { liveGlyphCharacters: async () => { reads++; return { live, characters: rows } } }
        if (name.endsWith('/host-portraits')) return { PUBLIC_HOST_CHARACTERS: {} }
        if (name.endsWith('/request-origin')) return { conciergeOriginAllowed: () => origin }
        if (name.endsWith('/capability')) return { conciergeCapability: () => ({ text_admissions_enabled: admission }) }
        if (name.endsWith('/concierge-canon')) return load('lib/content/concierge-canon.ts')
        if (name.endsWith('/request')) return load('lib/concierge/request.ts')
        if (name === 'next/server') return { NextResponse: { json: (body, init) => Response.json(body, init) } }
        throw Error(name)
      },
    }
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText, c)
    return c.exports
  }
  const endpoint = load('app/api/concierge/room-text-hosts/route.ts')
  return { get: () => endpoint.GET(new Request('https://www.cafe-sativa.com/api/concierge/room-text-hosts')), reads: () => reads }
}

const row = id => ({ id, production_ready: true, rights_status: 'approved', canonical_context: 'Private context' })

test('only approved live exact identities appear, without context, voice IDs, or an online guarantee', async () => {
  const h = harness({ rows: [row('andromeda-zouganelis'), row('aurelio'), row('zaria-solenne')] })
  const response = await h.get()
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), { hosts: ['andromeda', 'aurelio', 'zaria'] })
  assert.equal(h.reads(), 1)
  const guarded = harness({ rows: [row('aurelio'), row('aurelio'),
    { ...row('zaria-solenne'), rights_status: 'pending' },
    { ...row('andromeda-zouganelis'), canonical_context: ' ' }] })
  assert.deepEqual(await (await guarded.get()).json(), { hosts: [] })
  assert.deepEqual(await (await harness({ live: false, rows: [row('aurelio')] }).get()).json(), { hosts: [] })
})

test('disabled admission, absent model config, and foreign origins do not query the registry', async () => {
  for (const option of [{ configured: false }, { origin: false }, { admission: false }]) {
    const h = harness(option)
    assert.deepEqual(await (await h.get()).json(), { hosts: [] })
    assert.equal(h.reads(), 0)
  }
})
