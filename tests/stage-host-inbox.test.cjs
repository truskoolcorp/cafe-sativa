const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { stripTypeScriptTypes } = require('node:module')
const { test } = require('node:test')
const vm = require('node:vm')
const { decideStageAutoReply } = require('../lib/events/stage-auto-reply.ts')
const { safeStageConversationText, stageDisclosureAnswer } = require('../lib/events/stage-conversation-policy.ts')

const room = '5cafe000-0000-4000-8000-000000000001'
const premiereRoom = '5cafe000-0000-4000-8000-000000000002'
const doors = Date.parse('2026-12-01T05:45:00Z')
const id = '5cafe000-0000-4000-8000-000000000009'
const rowFields = ['id', 'host', 'question', 'answer', 'answer_source', 'created_at']
const src = stripTypeScriptTypes(readFileSync(`${__dirname}/../app/api/lounge/stage-questions/route.ts`, 'utf8')
  .replace(/^import .*\n/gm, '')).replace(/export /g, '')

function fixture() {
  const rows = [], session = { id: 'guest-a', moderator: false, invited: true, ended: false, performing: false,
    premierePhase: 'waiting', validPremiere: true, premiereGrant: false, budget: true }
  const env = { STAGE_HOST_INBOX_ENABLED: 'true', STAGE_AUTO_TEXT_REPLIES_ENABLED: 'true' }
  const observed = { admin: 0, canon: 0, serviceCalls: 0, reservations: 0, conversations: [], directUpdates: 0 }
  let answerDuring = () => 'A warm, substantive reply from the fixture host.'
  let canonical = true
  let serviceGrant = false
  function builders(table, user = false) {
    const filter = {}, actions = {}, ranges = []
    const apply = () => {
      if (user) {
        const data = table === 'lounge_rooms' && filter.id === room ? { id: room, slug: 'private-rehearsal' }
          : table === 'lounge_rooms' && filter.id === premiereRoom && filter.slug === 'ahnika-already-gone' ? { id: premiereRoom }
          : table === 'my_events_v' && session.validPremiere ? { starts_at: '2026-12-01T06:00:00Z' }
          : table === 'stage_premiere_reply_moderators' && session.premiereGrant ? { user_id: session.id }
          : table === 'stage_rehearsal_invites' && session.invited ? { can_draft: session.moderator, expires_at: 'test' } : null
        return { data, error: null }
      }
      assert.equal(table, 'stage_host_questions')
      let matched = rows.filter(row => Object.entries(filter).every(([key, value]) => row[key] === value))
      matched = matched.filter(row => ranges.every(([key, compare, value]) => compare === 'lt' ? row[key] < value : row[key] >= value))
      if (actions.upsert) {
        if (rows.some(row => row.id === actions.upsert.id)) matched = []
        else {
          const base = actions.upsert.room_id === premiereRoom ? doors : Date.parse('2026-11-22T20:04:00Z')
          rows.push({ ...actions.upsert, created_at: new Date(base + (rows.length + 1) * 1000).toISOString() })
          matched = [rows.at(-1)]
        }
      }
      if (actions.update) matched.forEach(row => Object.assign(row, actions.update))
      const data = matched.map(row => Object.fromEntries(rowFields.filter(key => key in row).map(key => [key, row[key]])))
      return { data, error: null }
    }
    const builder = {
      select(){return this}, eq(k,v){filter[k]=v;return this}, gt(){return this}, is(k,v){filter[k]=v;return this}, order(){return this},
      gte(k,v){ranges.push([k,'gte',v]);return this}, lt(k,v){ranges.push([k,'lt',v]);return this},
      upsert(v){actions.upsert=v;return this}, update(v){observed.directUpdates++;actions.update=v;return this},
      limit:async()=>{
        const result=apply()
        if (!user && 'answer' in filter && filter.answer === null) session.afterPendingRead?.()
        return result
      },
      maybeSingle:async()=>{ const r=apply(); return { data:Array.isArray(r.data)?r.data[0]??null:r.data, error:r.error } },
    }
    return builder
  }
  const context = vm.createContext({ URL, Date, AbortSignal, process: { env }, NextResponse: { json:(body,opts)=>({body,status:opts.status}) },
    PRIVATE_STAGE_REHEARSAL_ROOM: room, AHNIKA_PREMIERE_SLUG: 'ahnika-already-gone',
    AHNIKA_AUDIENCE_SCHEDULE: { doors }, ahnikaAudiencePhase:()=>session.premierePhase,
    privateStagePlaybackSlot:()=>({ onDemand:true, startsAt:'2026-11-22T20:03:00Z', start:0, end:session.ended ? 0 : 8e15 }), rehearsalInviteCoversCut:()=>true,
    stageStaffPreviewWindow:()=>session.staffPreviewPhase ? { phase:session.staffPreviewPhase, opens:0 } : null,
    soloStageHostTest:(slot, id, e)=>e.VERCEL_ENV==='production' && slot.onDemand && slot.startsAt===e.STAGE_PRIVATE_SOLO_HOST_STARTS_AT && id===e.STAGE_PRIVATE_SOLO_HOST_USER_ID,
    getHost:id=>({id,system_prompt:`Persona for ${id}`}), decideStageAutoReply, safeStageConversationText, stageDisclosureAnswer,
    stageHostIsPerforming:host=>host==='ahnika' && session.performing, STAGE_HOST_ON_STAGE:'Ahnika is on The Stage.',
    answerStageQuestion:async input=>{observed.conversations.push(input);return answerDuring(input)},
    canonicalConciergeHost:async()=>{observed.canon++;return canonical ? {id:'verified'} : null},
    createClient:()=>({auth:{getUser:async()=>({data:{user:session.id?{id:session.id}:null}})},from:table=>builders(table,true)}),
    createAdminClient:()=>{observed.admin++;return {from:table=>builders(table),rpc:async(name,args)=>{
      if (name==='save_stage_staff_preview_moderator_answer') {
        assert.equal(args.p_actor,session.id)
        assert.equal(args.p_starts_at,'2026-11-22T20:03:00Z')
        assert.equal(args.p_ends_at,new Date(8e15).toISOString())
        const question=rows.find(row=>row.id===args.p_question && !row.answer)
        if (session.failModeratorWriter) return {error:{message:'private dependency error'},data:null}
        if (!session.allowModeratorWrite || !question) return {data:false}
        Object.assign(question,{answer:args.p_answer,answer_source:'moderator'})
        return {data:true}
      }
      if (name==='save_stage_staff_preview_answer') {
        assert.equal(args.p_attendee,session.id)
        assert.equal(args.p_starts_at,'2026-11-22T20:03:00Z')
        const question=rows.find(row=>row.id===args.p_question && row.attendee_id===session.id && row.host===args.p_host)
        if (!session.allowStaffPreviewWrite || !question || question.answer) return {data:false}
        question.answer=args.p_answer
        question.answer_source='verified_host'
        return {data:true}
      }
      if (name==='claim_stage_premiere_conversation') {
        observed.reservations++
        assert.equal(args.p_room_id,premiereRoom)
        assert.equal(args.p_attendee_id,session.id)
        return { data: session.budget }
      }
      observed.serviceCalls++
      assert.equal(name,'stage_resolve_laviche_question')
      assert.equal(args.p_room_id,room)
      assert.equal(args.p_attendee_id,session.id)
      assert.equal(args.p_show_starts_at,'2026-11-22T20:03:00Z')
      const row=rows.find(candidate=>candidate.id===args.p_question_id)
      if (!serviceGrant || !row || row.answer) return {data:null,error:null}
      row.answer='From the floor: The show starts at 2:03 PM Central.';row.answer_source='verified_host'
      return {data:row.answer,error:null}
    }}},
  })
  vm.runInContext(src+';this.handlers={GET,POST,PATCH};',context)
  function call(method, data = {}, origin = 'https://cafe.example') {
    return context.handlers[method]({ url: `https://cafe.example/api/lounge/stage-questions?roomId=${data.roomId ?? room}`,
      headers:{get:()=>origin}, json: async()=>({roomId:room,id,host:'laviche',...data}) })
  }
  return { call, session, observed, env, disableCanonical:()=>{canonical=false}, setServiceGrant:()=>{serviceGrant=true},
    setAnswer: fn => { answerDuring = fn } }
}

module.exports = { fixture }

if (require.main === module) {
test('protected fallback writes only through the slot-bound database writer and the reply stays private', async () => {
  const f = fixture()
  Object.assign(f.env, { VERCEL_ENV:'preview', STAGE_STAFF_REHEARSAL_ENABLED:'true' })
  f.session.staffPreviewPhase = 'after'
  assert.equal((await f.call('POST',{question:'I have a billing question.'})).status,201)
  f.session.id = 'staff'
  assert.equal((await f.call('PATCH',{answer:'Please use account support.'})).status,403)
  f.session.moderator = true
  assert.equal((await f.call('PATCH',{answer:'Please use account support.'})).status,409)
  f.session.failModeratorWriter = true
  assert.equal((await f.call('PATCH',{answer:'Please use account support.'})).status,503)
  f.session.failModeratorWriter = false
  f.session.allowModeratorWrite = true
  assert.equal((await f.call('PATCH',{answer:'Please use account support.'})).status,200)
  assert.equal((await f.call('PATCH',{answer:'Duplicate'})).status,409)
  assert.equal(f.observed.directUpdates,0)
  f.session.moderator = false
  f.session.id = 'guest-b'
  assert.equal((await f.call('GET')).body.mine.length,0)
  f.session.id = 'guest-a'
  assert.equal((await f.call('GET')).body.mine[0].answer_source,'moderator')
})

test('staff queue returns only the viewer’s own questions when moderator access ends during the read', async () => {
  const f = fixture()
  assert.equal((await f.call('POST', { question:'Private handoff from guest A.' })).status, 201)
  f.session.id = 'guest-b'
  assert.equal((await f.call('POST', { id:'5cafe000-0000-4000-8000-000000000010', question:'Guest B’s own question.' })).status, 201)
  f.session.moderator = true
  assert.equal((await f.call('GET')).body.pending.length, 2)
  f.session.afterPendingRead = () => { f.session.moderator = false }
  const downgraded = await f.call('GET')
  assert.equal(downgraded.status, 200)
  assert.equal(downgraded.body.moderator, false)
  assert.equal(downgraded.body.pending.length, 0)
  assert.equal(downgraded.body.mine.length, 1)
  assert.equal(downgraded.body.mine[0].question, 'Guest B’s own question.')

  f.session.moderator = true
  f.session.afterPendingRead = () => { f.session.ended = true }
  const closed = await f.call('GET')
  assert.equal(closed.status, 404)
  assert.equal(closed.body.pending, undefined)

  f.session.ended = false
  f.session.afterPendingRead = () => { f.session.id = 'guest-c' }
  const changed = await f.call('GET')
  assert.equal(changed.status, 409)
  assert.equal(changed.body.mine, undefined)
  assert.equal(changed.body.pending, undefined)
})

test('protected staff preview gives truthful direct answers without any model call or performance bypass', async () => {
  const f = fixture()
  Object.assign(f.env, { VERCEL_ENV: 'preview', STAGE_STAFF_REHEARSAL_ENABLED: 'true', STAGE_LAVICHE_MODERATOR_ENABLED: 'true' })
  f.session.allowStaffPreviewWrite = true
  f.session.staffPreviewPhase = 'performance'
  assert.equal((await f.call('POST', { host:'ahnika',question:'Are you AI?' })).status,409)
  const during = await f.call('POST', { host:'laviche',question:'Are you AI?' })
  assert.match(during.body.item.answer,/AI-powered.*not a human/)
  f.session.staffPreviewPhase = 'after'
  const after = await f.call('POST', { id:'5cafe000-0000-4000-8000-000000000013',host:'ahnika',question:'Was AI used in the production?' })
  assert.match(after.body.item.answer,/AI-assisted productions/)
  const ordinary = await f.call('POST', { id:'5cafe000-0000-4000-8000-000000000014',host:'ahnika',question:'What was your favorite part?' })
  assert.equal(ordinary.body.item.answer,null)
  assert.equal(f.observed.conversations.length,0)
})

test('protected staff preview gates performer turns but keeps Laviche and the scoped inbox available', async () => {
  const f = fixture()
  Object.assign(f.env, { VERCEL_ENV: 'preview', STAGE_STAFF_REHEARSAL_ENABLED: 'true' })
  f.session.staffPreviewPhase = 'waiting'
  const question = 'What time is kickoff?'
  assert.equal((await f.call('GET')).status, 404)
  assert.equal(f.observed.admin, 0)
  f.session.staffPreviewPhase = 'performance'
  assert.equal((await f.call('POST', { host: 'ahnika', question })).status, 409)
  assert.equal(f.observed.admin, 0)
  assert.equal((await f.call('POST', { host: 'laviche', question })).status, 201)
  f.session.staffPreviewPhase = 'before'
  const before = await f.call('POST', { id: '5cafe000-0000-4000-8000-000000000010', host: 'ahnika', question })
  assert.equal(before.status, 201)
  assert.equal(before.body.item.answer, null)
  f.session.staffPreviewPhase = 'after'
  f.session.allowStaffPreviewWrite = true
  const after = await f.call('POST', { id: '5cafe000-0000-4000-8000-000000000011', host: 'ahnika', question })
  assert.equal(after.status, 201)
  assert.equal(after.body.item.answer_source, 'verified_host')
  assert.equal(f.observed.conversations.length, 0)
  f.session.id = 'guest-b'
  assert.equal((await f.call('GET')).body.mine.length, 0)
  assert.equal((await f.call('GET')).body.pending.length, 0)
  f.session.moderator = true
  assert.equal((await f.call('GET')).body.pending.length, 2)
  f.session.staffPreviewPhase = null
  assert.equal((await f.call('GET')).status, 404)
})

test('routine question uses the verified rehearsal time and retries return one receipt', async () => {
  const f=fixture();const question='What time is kickoff?',host='ahnika'
  const result=await f.call('POST',{question,host});assert.equal(result.status,201)
  assert.equal(result.body.item.answer_source,'verified_host');assert.match(result.body.item.answer,/2:03 PM Central/)
  const retry=await f.call('POST',{question,host});assert.equal(retry.status,200);assert.equal(retry.body.item.id,id)
  const mine=await f.call('GET');assert.equal(mine.body.mine.length,1)
})

test('sensitive questions are private, not sent to a host provider, and can be answered only by a moderator', async () => {
  const f=fixture();const question='I have a billing question.'
  const pending=await f.call('POST',{question});assert.equal(pending.body.item.answer,null);assert.equal(f.observed.canon,0)
  f.session.id='guest-b'
  const other=await f.call('GET');assert.equal(other.body.mine.length,0);assert.equal(other.body.pending.length,0)
  assert.equal((await f.call('PATCH',{answer:'Not authorized'})).status,403)
  assert.equal((await f.call('POST',{question})).status,409)
  f.session.moderator=true
  const queue=await f.call('GET');assert.equal(queue.body.pending[0].question,question)
  assert.equal((await f.call('PATCH',{answer:'Please use account support.'})).status,200)
  assert.equal((await f.call('PATCH',{answer:'Duplicate reply'})).status,409)
  f.session.id='guest-a';f.session.moderator=false
  const mine=await f.call('GET');assert.equal(mine.body.mine[0].answer,'Please use account support.');assert.equal(mine.body.mine[0].answer_source,'moderator')
})

test('closed, cross-origin, and uninvited requests do not reach the private table', async () => {
  const f=fixture()
  assert.equal((await f.call('POST',{question:'When does the show start?'},'https://other.example')).status,403)
  assert.equal((await f.call('GET',{roomId:id})).status,404)
  f.session.ended=true;assert.equal((await f.call('GET')).status,404);f.session.ended=false
  f.session.invited=false;assert.equal((await f.call('GET')).status,404)
  f.env.STAGE_HOST_INBOX_ENABLED='false';assert.equal((await f.call('GET')).status,404)
  assert.equal(f.observed.admin,0)
})

test('missing approved persona context leaves a reviewable question instead of an automatic answer', async () => {
  const f=fixture();f.disableCanonical()
  const result=await f.call('POST',{question:'What time is kickoff?',host:'ahnika'})
  assert.equal(result.status,201);assert.equal(result.body.item.answer,null)
})

test('Laviche service needs its own grant, preserves receipts, and cannot be used by Ahnika', async () => {
  const fixtureWithout=fixture();fixtureWithout.env.STAGE_LAVICHE_MODERATOR_ENABLED='true'
  const question='What time is kickoff?'
  const paused=fixture();paused.setServiceGrant()
  assert.equal((await paused.call('POST',{question})).body.item.answer,null)
  assert.equal(paused.observed.serviceCalls,0)
  assert.equal((await fixtureWithout.call('POST',{question})).body.item.answer,null)
  const f=fixture();f.env.STAGE_LAVICHE_MODERATOR_ENABLED='true';f.setServiceGrant()
  const receipt=await f.call('POST',{question})
  assert.match(receipt.body.item.answer,/2:03 PM Central/)
  assert.equal((await f.call('POST',{question})).body.item.answer,receipt.body.item.answer)
  assert.equal(f.observed.serviceCalls,1)
  const ahnika=await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000010',question,host:'ahnika'})
  assert.equal(ahnika.body.item.answer_source,'verified_host')
  assert.equal(f.observed.serviceCalls,1)
  const sensitive=await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000011',question:'Can you check my payment?'})
  assert.equal(sensitive.body.item.answer,null)
  assert.equal(f.observed.serviceCalls,1)
})

test('solo chat uses the selected persona, same-host history, idempotent delivery, and no moderator powers', async () => {
  const f=fixture()
  f.env.VERCEL_ENV='production'
  assert.equal((await f.call('GET')).status,404)
  f.env.STAGE_PRIVATE_SOLO_HOST_USER_ID='guest-a'
  f.env.STAGE_PRIVATE_SOLO_HOST_STARTS_AT='2026-11-22T20:03:00Z'
  f.session.moderator=true
  const laviche=await f.call('POST',{question:'How does the rehearsal player work?'})
  assert.match(laviche.body.item.answer,/substantive reply/)
  assert.equal(f.observed.conversations[0].persona,'Persona for laviche')
  assert.equal((await f.call('POST',{question:'How does the rehearsal player work?'})).status,200)
  assert.equal(f.observed.conversations.length,1)
  assert.equal(f.observed.serviceCalls,0)
  const ahnika=await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000010',host:'ahnika',question:'What are you performing?'})
  assert.match(ahnika.body.item.answer,/substantive reply/)
  assert.equal(f.observed.conversations[1].history.length,0)
  const follow=await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000012',question:'Can I restart it?'})
  assert.equal(follow.status,201)
  assert.equal(f.observed.conversations[2].history.length,2)
  assert.equal(f.observed.conversations[2].history[0].content,'How does the rehearsal player work?')
  const pending=await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000011',question:'Can you check my payment?'})
  assert.equal(pending.body.item.answer,null)
  assert.equal(f.observed.conversations.length,3)
  assert.equal(f.observed.canon,0)
  assert.equal((await f.call('PATCH',{answer:'not authorized'})).status,403)
  f.session.id='guest-b'; assert.equal((await f.call('GET')).status,404)
  f.session.id='guest-a'; f.session.ended=true; assert.equal((await f.call('GET')).status,404)
})

test('solo reply fails closed when the model declines or a performer quiet period starts', async () => {
  const f=fixture()
  Object.assign(f.env,{VERCEL_ENV:'production',STAGE_PRIVATE_SOLO_HOST_USER_ID:'guest-a',
    STAGE_PRIVATE_SOLO_HOST_STARTS_AT:'2026-11-22T20:03:00Z'})
  f.setAnswer(()=>null)
  assert.equal((await f.call('POST',{question:'What is the room like?'})).body.item.answer,null)
  f.session.performing=true
  assert.equal((await f.call('POST',{host:'ahnika',question:'What song is next?'})).status,409)
  assert.equal(f.observed.conversations.length,1)
  f.session.performing=false
  f.setAnswer(()=>{f.session.performing=true;return 'A reply that arrived after the set started.'})
  assert.equal((await f.call('POST',{id:'5cafe000-0000-4000-8000-000000000013',host:'ahnika',question:'What song is next?'})).body.item.answer,null)
})

test('public premiere: flag, canonical event, audience hours, budget and quiet period are enforced', async () => {
  const f=fixture(), publicRoom={roomId:premiereRoom}
  f.env.VERCEL_ENV='production'
  assert.equal((await f.call('GET',publicRoom)).status,404)
  f.env.STAGE_PREMIERE_HOST_CHAT_ENABLED='true'
  assert.equal((await f.call('GET',publicRoom)).status,404)
  f.session.premierePhase='mingling';f.session.validPremiere=false
  assert.equal((await f.call('GET',publicRoom)).status,404)
  f.session.validPremiere=true
  assert.equal((await f.call('GET',{roomId:id})).status,404)
  f.session.id=null;assert.equal((await f.call('GET',publicRoom)).status,401);f.session.id='guest-a'
  const question={...publicRoom,question:'What time is the premiere?'}
  assert.match((await f.call('POST',question)).body.item.answer,/substantive/)
  assert.equal(f.observed.conversations[0].publicPremiere,true)
  assert.equal((await f.call('POST',question)).status,200)
  assert.equal(f.observed.reservations,1)
  const follow={...question,id:'5cafe000-0000-4000-8000-000000000020',host:'ahnika'}
  f.session.premierePhase='hosted';f.session.performing=true
  assert.equal((await f.call('POST',follow)).status,409)
  f.session.performing=false
  f.session.budget=false
  assert.equal((await f.call('POST',follow)).body.item.answer,null)
  assert.equal(f.observed.conversations.length,1)
  f.session.premierePhase='closed'
  assert.equal((await f.call('GET',publicRoom)).status,404)
})

test('premiere review: an ordinary guest cannot see or resolve another guest’s held message', async () => {
  const f=fixture(), roomId=premiereRoom
  f.env.STAGE_PREMIERE_HOST_CHAT_ENABLED='true';f.session.premierePhase='hosted'
  const held=await f.call('POST',{roomId,question:'Can you check my payment?'})
  assert.equal(held.body.item.answer,null)
  assert.equal(f.observed.reservations,0)
  f.session.id='guest-b'
  assert.equal((await f.call('GET',{roomId})).body.pending.length,0)
  assert.equal((await f.call('PATCH',{roomId,answer:'No access'})).status,403)
  f.session.premiereGrant=true
  assert.equal((await f.call('GET',{roomId})).body.pending.length,1)
  assert.equal((await f.call('PATCH',{roomId,answer:'Please use the account support channel.'})).status,200)
  f.session.id='guest-a';f.session.premiereGrant=false
  assert.equal((await f.call('GET',{roomId})).body.mine[0].answer_source,'moderator')
})
}

test('premiere: Ahnika answers before and after, drops an answer crossing kickoff, and Laviche stays available', async () => {
  const f=fixture(), roomId=premiereRoom
  f.env.STAGE_PREMIERE_HOST_CHAT_ENABLED='true'
  f.session.premierePhase='mingling'
  const ask=(suffix, host='ahnika')=>f.call('POST',{roomId,host,id:'5cafe000-0000-4000-8000-0000000000'+suffix,question:'Tell me about tonight’s show.'})
  f.setAnswer(()=> 'Welcome to The Stage.')
  assert.equal((await ask('31')).body.item.answer,'Welcome to The Stage.')
  f.setAnswer(()=>{f.session.premierePhase='hosted';f.session.performing=true;return 'This reply crossed kickoff.'})
  assert.equal((await ask('32')).body.item.answer,null)
  assert.equal((await ask('33')).status,409)
  f.setAnswer(()=> 'I’m here if you need anything.')
  assert.equal((await ask('34','laviche')).body.item.answer,'I’m here if you need anything.')
  f.session.performing=false
  f.setAnswer(()=> 'Thanks for listening to the set.')
  assert.equal((await ask('35')).body.item.answer,'Thanks for listening to the set.')
  assert.equal(f.observed.conversations.length,4)
})
