const assert = require('node:assert/strict')
const test = require('node:test')

const { courtyardEventPath, courtyardShareUrl, courtyardSeatCommand } = require('../lib/events/courtyard-policy.ts')

test('shares only canonical event URLs, with no tracking, account, or access data', () => {
  assert.equal(courtyardEventPath('acoustic-session-2'), '/events/acoustic-session-2')
  assert.equal(courtyardShareUrl('acoustic-session-2'), 'https://www.cafe-sativa.com/events/acoustic-session-2')
  for (const bad of ['//example.com', '..', 'a/b', 'a%2fb', 'a?user=1', 'a#section', '-a', 'a'.repeat(121)]) {
    assert.equal(courtyardShareUrl(bad), null)
  }
})

test('a seat command accepts only an event ID and a save or remove intent', () => {
  const id = '94aaa94a-e3f1-4efb-9cc4-c6fcb5f26bf4'
  assert.deepEqual(courtyardSeatCommand(id, 'save'), { eventId: id, intent: 'save' })
  assert.deepEqual(courtyardSeatCommand(id, 'remove'), { eventId: id, intent: 'remove' })
  assert.equal(courtyardSeatCommand(id, 'invite-admin'), null)
  assert.equal(courtyardSeatCommand('not-a-uuid', 'save'), null)
  assert.equal(courtyardSeatCommand(null, 'save'), null)
})
