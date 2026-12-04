const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const vm = require('node:vm')

const text = readFileSync(join(__dirname, '../app/lounge/LoungeRoom.tsx'), 'utf8')
const roomEffect = text.slice(text.indexOf('  useEffect(() => {\n    // A private inbox'), text.indexOf('  async function sendPrivateQuestion('))
const tick = () => new Promise(resolve => setImmediate(resolve))

async function setup() {
  const inbox = {}
  const own = [{ id: 'mine' }], pending = [{ id: 'private' }]
  let response = async () => ({ ok: true, json: async () => ({ mine: own, pending, moderator: true }) })
  let refresh, visibility
  const document = { hidden: false, addEventListener: (_, cb) => { visibility = cb }, removeEventListener() {} }
  vm.runInNewContext(roomEffect, {
    useEffect: fn => fn(), setInterval: fn => { refresh = fn }, clearInterval() {},
    document, AbortSignal, AbortController, fetch: (...args) => response(...args),
    inboxRevision: { current: 0 }, roomId: 'room', userId: 'moderator', stageHostInbox: true,
    setOwnQuestions: v => { inbox.mine = v }, setPendingQuestions: v => { inbox.pending = v },
    setInboxModerator: v => { inbox.moderator = v }, setReviewId: v => { inbox.reviewId = v }, setReviewText: v => { inbox.reviewText = v },
  })
  await tick()
  assert.equal(inbox.moderator, true)
  assert.equal(inbox.pending[0].id, 'private')
  inbox.reviewId = 'private'
  inbox.reviewText = 'draft'
  return { inbox, own, pending, refresh: async () => { refresh(); await tick() }, document, visibility, set response(value) { response = value } }
}
function assertPrivateReviewCleared(inbox) {
  assert.equal(inbox.moderator, false)
  assert.equal(inbox.pending.length, 0)
  assert.equal(inbox.reviewId, null)
  assert.equal(inbox.reviewText, '')
}

test('clears the private inbox if the room closes or verification fails', async () => {
  for (const response of [async () => ({ ok: false, status: 404 }), async () => { throw Error('offline') }]) {
    const f = await setup()
    f.response = response
    await f.refresh()
    assert.equal(f.inbox.mine.length, 0)
    assertPrivateReviewCleared(f.inbox)
  }
})

test('keeps only the viewer own receipts after a moderator downgrade', async () => {
  const f = await setup()
  f.response = async () => ({ ok: true, json: async () => ({ mine: f.own, pending: f.pending, moderator: false }) })
  await f.refresh()
  assert.equal(f.inbox.mine[0].id, 'mine')
  assertPrivateReviewCleared(f.inbox)
})

test('ignores an in-flight queue refresh after the tab becomes hidden', async () => {
  const f = await setup()
  let finish
  f.response = () => new Promise(resolve => { finish = resolve })
  const refreshing = f.refresh()
  f.document.hidden = true
  f.visibility()
  finish({ ok: true, json: async () => ({ mine: f.own, pending: f.pending, moderator: true }) })
  await refreshing
  assert.equal(f.inbox.mine.length, 0)
  assertPrivateReviewCleared(f.inbox)
})
