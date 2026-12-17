import assert from 'node:assert/strict'
import { test } from 'node:test'
import { galleryVoiceOccurrence } from '../lib/events/gallery-close-look-dispatch.ts'
import { readProtectedGalleryRoomReadiness as read } from '../lib/events/gallery-close-look-roster.ts'

const start = Date.parse('2026-12-19T19:00:00Z')
const booking = { eventId: '339fc640-80d0-472a-9d92-ea2d1bcd8f99', startsAtMs: start, approved: true }
const run = galleryVoiceOccurrence(booking)
const approval = { approvalRef: 'approval-test', eventId: booking.eventId, providerRoomId: run.room,
  startsAtMs: start, doorsAtMs: start - 300000, closesAtMs: start + 900000,
  databaseRef: 'isolated-db-test', deploymentId: 'deployment-test', workerVersion: 'worker-test', siteCommit: 'commit-test' }
const roster = ['mod', 'one', 'two'].map(id => ({ identity: id, sid: 'sid-' + id, state: 2, permission: { canSubscribe: true, canPublish: false, canPublishData: false }, tracks: [], metadata: 'untrusted' }))
const admissions = roster.map(({ identity, sid }) => ({
  approvalRef: approval.approvalRef, occurrenceKey: run.key, roomId: run.room,
  providerIdentity: identity, providerSid: sid, accountRef: 'account-' + identity, sessionRef: 'session-' + identity,
  role: identity === 'mod' ? 'moderator' : 'guest', authenticated: true, verifiedAtMs: start,
  authorizedFromMs: approval.doorsAtMs, authorizedUntilMs: approval.closesAtMs + 1 }))
const capacity = { reservationRef: 'reserved-test', occurrenceKey: run.key, workerVersion: approval.workerVersion,
  reservedUntilMs: approval.closesAtMs + 1, withinExistingAllowance: true, noAdditionalSpend: true }
function setup(opts = {}) {
  let reads = 0
  const deps = { roomService: { listParticipants: async room => {
    assert.equal(room, run.room)
    reads++
    if (opts.fault) throw Error('not found')
    return opts.rosterAt ? opts.rosterAt(reads) : roster
  } }, readAdmissions: async room => { assert.equal(room, run.room); return opts.admissionsAt ? opts.admissionsAt() : admissions },
  readCapacity: async key => { assert.equal(key, run.key); return opts.capacityAt ? opts.capacityAt() : capacity },
  now: () => opts.now?.() ?? start }
  return { deps, reads: () => reads }
}
test('two fresh live roster reads reconcile distinct authenticated sessions without metadata', async () => {
  const f = setup()
  const result = await read(booking, approval, f.deps)
  assert.equal(f.reads(), 2)
  assert.equal(result.moderator.accountRef, 'account-mod')
  assert.equal(result.guests.length, 2)
  assert.equal(result.observedAtMs, start)
  assert.doesNotMatch(JSON.stringify(result), /providerSid|providerIdentity|untrusted/)
})
test('refuses wrong booking, partial roster, provider errors, joining or unknown viewer and reconnect drift', async () => {
  const wrong = setup()
  assert.equal(await read(booking, { ...approval, providerRoomId: 'other' }, wrong.deps), null)
  assert.equal(wrong.reads(), 0)
  for (const opts of [
    { fault: true }, { rosterAt: () => roster.slice(1) },
    { rosterAt: () => [...roster, { ...roster[0], identity: 'unknown', sid: 'unknown' }] },
    { rosterAt: () => roster.map((p, i) => i === 1 ? { ...p, state: 1 } : p) },
    { rosterAt: () => roster.map((p, i) => i === 1 ? { ...p, permission: { canSubscribe: false } } : p) },
    { rosterAt: i => i === 1 ? roster : roster.map((p, j) => j === 1 ? { ...p, sid: 'reconnected' } : p) },
    { rosterAt: () => [...roster, roster[0]] }
  ]) assert.equal(await read(booking, approval, setup(opts).deps), null)
})
test('refuses stale, wrong-room, duplicate, unauthenticated or unstaffed admission records', async () => {
  for (const changed of [
    null, admissions.slice(1), [...admissions, admissions[0]],
    ...[{ authenticated: false }, { verifiedAtMs: start - 1 }, { verifiedAtMs: start + 1 },
      { providerSid: 'wrong' }, { occurrenceKey: 'wrong' }, { approvalRef: 'wrong' }, { roomId: 'wrong' },
      { accountRef: admissions[2].accountRef }, { sessionRef: admissions[2].sessionRef },
      { authorizedUntilMs: approval.closesAtMs }].map(change => admissions.map((p, i) => i === 1 ? { ...p, ...change } : p)),
    admissions.map((p, i) => i === 0 ? { ...p, role: 'guest' } : p),
    admissions.map((p, i) => i === 0 ? { ...p, authorizedFromMs: start } : p),
  ]) assert.equal(await read(booking, approval, setup({ admissionsAt: () => changed }).deps), null)
})
test('does not treat a slow lookup or missing exact included capacity as ready', async () => {
  let ticks = 0
  assert.equal(await read(booking, approval, setup({ now: () => start + (++ticks === 1 ? 0 : 30001) }).deps), null)
  for (const c of [null, { ...capacity, workerVersion: 'old' }, { ...capacity, occurrenceKey: 'different' },
      { ...capacity, noAdditionalSpend: false }, { ...capacity, reservedUntilMs: approval.closesAtMs }]) {
    assert.equal(await read(booking, approval, setup({ capacityAt: () => c }).deps), null)
  }
})


test('any audience publication or publish permission holds both roster observations', async () => {
  for (const change of [{permission:{canSubscribe:true}}, {permission:{canSubscribe:true,canPublish:true,canPublishData:false}},
    {permission:{canSubscribe:true,canPublish:false,canPublishData:true}}, {tracks:[{sid:'TR_rogue'}]}, {tracks:undefined}]) {
    const bad = roster.map((p,i)=>i===1?{...p,...change}:p)
    assert.equal(await read(booking,approval,setup({rosterAt:()=>bad}).deps),null)
    assert.equal(await read(booking,approval,setup({rosterAt:n=>n===1?roster:bad}).deps),null)
  }
})
