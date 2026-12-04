const assert = require('node:assert/strict')
const test = require('node:test')
const { createReplaySelection } = require('../lib/events/vip-replay-selection.ts')

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

test('an older recording can never replace a newer selection', async () => {
  const selection = createReplaySelection(), old = deferred(), next = deferred(), displayed = []
  let oldSignal
  const fail = () => assert.fail('Unexpected playback failure')
  const first = selection.select(signal => { oldSignal = signal; return old.promise }, value => displayed.push(value), fail)
  const second = selection.select(() => next.promise, value => displayed.push(value), fail)
  assert.equal(oldSignal.aborted, true)
  next.resolve({ id: 'second', url: 'second-url' })
  await second
  old.resolve({ id: 'first', url: 'first-url' })
  await first
  assert.deepEqual(displayed, [{ id: 'second', url: 'second-url' }])
})

test('a superseded error is ignored while a current failure is reported', async () => {
  const selection = createReplaySelection(), old = deferred(), next = deferred(), failures = []
  const ok = () => assert.fail('Unexpected playback success')
  const first = selection.select(() => old.promise, ok, error => failures.push(error.message))
  const second = selection.select(() => next.promise, ok, error => failures.push(error.message))
  old.reject(Error('superseded'))
  next.reject(Error('current'))
  await Promise.all([first, second])
  assert.deepEqual(failures, ['current'])
})

test('leaving the replay page aborts and invalidates in-flight results', async () => {
  const selection = createReplaySelection(), pending = deferred()
  let signal
  const ignored = () => assert.fail('Unmounted request updated playback')
  const result = selection.select(value => { signal = value; return pending.promise }, ignored, ignored)
  selection.cancel()
  assert.equal(signal.aborted, true)
  pending.resolve('late')
  await result
})
