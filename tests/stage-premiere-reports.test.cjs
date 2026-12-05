const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const { stripTypeScriptTypes } = require('node:module')
const vm = require('node:vm')
let PGlite
try { ({ PGlite } = require('@electric-sql/pglite')) } catch (err) {
  if (process.env.REQUIRE_STAGE_REPORT_DB_TEST === '1' || err.code !== 'MODULE_NOT_FOUND') throw err
}

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0')
const active = '2026-12-01T06:00:49Z'
const start = '2026-12-01T06:00:00Z'
const migration = readFileSync(require.resolve('../supabase/migrations/20261128191753_stage_premiere_report_lane.sql'), 'utf8')
const writeGuard = readFileSync(require.resolve('../docs/security/lounge-write-guard.sql'), 'utf8')

function reportHttpFixture(preview = false) {
  const source = [
    '../lib/events/stage-lobby.ts', '../lib/events/ahnika-premiere-window.ts', '../app/api/lounge/stage-reports/route.ts',
  ].map(path => readFileSync(require.resolve(path), 'utf8').replace(/^import .*\n/gm, '').replace(/^export /gm, '')).join('\n')
  const room = id(11), message = id(20), viewer = id(2), moderator = id(4)
  const pending = [{ id: id(23), content: 'Private queue fixture' }]
  const state = { viewer, granted: false, enabled: true, now: Date.parse(active), adminMissing: false, rpcError: null }
  const calls = []
  const env = { get STAGE_PREMIERE_REPORTS_ENABLED() { return !preview && String(state.enabled) },
    get VERCEL_ENV() { return state.production ? 'production' : 'preview' },
    get STAGE_STAFF_REHEARSAL_ENABLED() { return String(state.enabled) } }
  const routes = vm.runInNewContext(`${stripTypeScriptTypes(source)}\n;({ GET, POST, PATCH })`, {
    process: { env }, URL, Array, Date: class extends Date { static now() { return state.now } },
    NextResponse: { json: Response.json.bind(Response) }, PRIVATE_STAGE_REHEARSAL_ROOM: preview ? room : id(99),
    privateStagePlaybackSlot: () => ({ startsAt: start, end: state.slotEnd ?? Date.parse(active) }),
    stageStaffPreviewWindow: () => state.invalidWindow ? null : { phase: 'before', opens: Date.parse(start) },
    createClient() {
      return {
        auth: { getUser: async () => ({ data: { user: state.viewer ? { id: state.viewer } : null } }) },
        from(table) {
          const eq = new Map()
          const chain = { select: () => chain, eq: (key, value) => { eq.set(key, value); return chain },
            neq: () => chain, gte: () => chain, gt: () => chain, is: () => chain,
            maybeSingle: async () => ({ data: {
              lounge_rooms: eq.get('id') === room ? { id: room } : null,
              my_events_v: { starts_at: start, presenter_name: 'Ahnika Merlot', ticket_price_cents: 0, status: 'scheduled' },
              stage_premiere_reply_moderators: state.granted && eq.get('room_id') === room && eq.get('user_id') === moderator ? { user_id: moderator } : null,
              lounge_messages: { id: message },
              stage_rehearsal_invites: state.noInvite ? null : { can_draft: state.granted, expires_at: active },
            }[table] }) }
          return chain
        },
      }
    },
    createAdminClient() {
      if (state.adminMissing) throw Error('private fixture setup details')
      return { rpc: async (name, params) => {
        calls.push([name, { ...params }])
        if (state.rpcError) return { error: state.rpcError }
        if (name === 'stage_premiere_report_state' || params.p_action === 'state') state.afterStateRead?.()
        // Deliberately return pending from the service even for an attendee:
        // the HTTP boundary must independently constrain what it sends back.
        if (name === 'stage_staff_preview_report') return { data: params.p_action === 'state' ? { hidden: [message], pending }
          : params.p_action === 'report' ? 'hidden_by_laviche' : true }
        return { data: { stage_premiere_report_state: { hidden: [message], pending },
          stage_premiere_report_message: 'hidden_by_laviche', stage_premiere_review_report: true }[name] }
      } }
    },
  })
  const origin = 'https://stage-preview.example.invalid'
  const read = () => routes.GET(new Request(`${origin}/api/lounge/stage-reports?roomId=${room}`))
  const write = (method, extra = {}) => routes[method](new Request(`${origin}/api/lounge/stage-reports`, {
    method, headers: { origin }, body: JSON.stringify({ roomId: room, messageId: message, ...extra }),
  }))
  return { read, write, state, calls, room, message, moderator, pending }
}

test('private rehearsal reports use only the server-bound isolated slot and require its invite', async () => {
  const f = reportHttpFixture(true)
  assert.deepEqual(await (await f.read()).json(), { hidden: [f.message] })
  assert.equal((await f.write('PATCH', { action: 'remove' })).status, 404)
  assert.deepEqual(await (await f.write('POST')).json(), { status: 'hidden_by_laviche' })
  assert.equal(f.calls.at(-1)[0], 'stage_staff_preview_report')
  assert.equal(f.calls.at(-1)[1].p_starts_at, start)
  const count = f.calls.length
  f.state.noInvite = true
  assert.equal((await f.read()).status, 404)
  f.state.noInvite = false
  f.state.invalidWindow = true
  assert.equal((await f.read()).status, 404)
  f.state.invalidWindow = false
  f.state.production = true
  assert.equal((await f.read()).status, 404)
  assert.equal(f.calls.length, count)
})

test('report HTTP replies keep the queue private and require the room-scoped moderator to resolve', async () => {
  const f = reportHttpFixture()
  const guest = await f.read()
  assert.equal(guest.status, 200)
  assert.equal(guest.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await guest.json(), { hidden: [f.message] })
  assert.equal((await f.write('PATCH', { action: 'remove' })).status, 404)
  assert.equal(f.calls.length, 1)
  f.state.viewer = f.moderator
  f.state.granted = true
  assert.deepEqual(await (await f.read()).json(), { hidden: [f.message], pending: f.pending })
  assert.deepEqual(await (await f.write('PATCH', { action: 'remove' })).json(), { resolved: true })
  assert.deepEqual(f.calls.at(-1), ['stage_premiere_review_report', { p_room: f.room, p_message: f.message, p_staff: f.moderator, p_action: 'remove' }])
})

test('an in-flight report read cannot deliver the moderation queue after staff access changes', async () => {
  for (const preview of [false, true]) {
    const f = reportHttpFixture(preview)
    f.state.viewer = f.moderator
    f.state.granted = true
    f.state.afterStateRead = () => { f.state.granted = false }
    const downgraded = await f.read()
    assert.equal(downgraded.status, 200)
    assert.deepEqual(await downgraded.json(), { hidden: [f.message] })

    f.state.granted = true
    f.state.afterStateRead = () => { f.state.viewer = id(5) }
    const changedAccount = await f.read()
    assert.equal(changedAccount.status, 404)
    assert.equal((await changedAccount.json()).pending, undefined)

    f.state.viewer = f.moderator
    f.state.afterStateRead = () => {
      if (preview) f.state.invalidWindow = true
      else f.state.now = Date.parse('2026-12-01T06:16:39.700Z')
    }
    const ended = await f.read()
    assert.equal(ended.status, 404)
    assert.equal((await ended.json()).pending, undefined)
  }
})

test('an in-flight private moderation read cannot be handed over to a different slot', async () => {
  const f = reportHttpFixture(true)
  f.state.viewer = f.moderator
  f.state.granted = true
  f.state.afterStateRead = () => { f.state.slotEnd = Date.parse(active) + 60_000 }
  const changedSlot = await f.read()
  assert.equal(changedSlot.status, 404)
  assert.doesNotMatch(await changedSlot.text(), /Private queue fixture/)
})

test('report HTTP writes fail closed without working server access and after the premiere window', async () => {
  const f = reportHttpFixture()
  f.state.adminMissing = true
  const missing = await f.write('POST')
  assert.equal(missing.status, 503)
  assert.equal(missing.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await missing.json(), { error: 'Could not reach Stage moderation. Try again shortly.' })
  f.state.adminMissing = false
  f.state.rpcError = { message: 'fixture RPC denied' }
  assert.equal((await f.write('POST')).status, 503)
  f.state.rpcError = null
  assert.deepEqual(await (await f.write('POST')).json(), { status: 'hidden_by_laviche' })
  const calls = f.calls.length
  f.state.now = Date.parse('2026-12-01T06:16:39.700Z')
  assert.equal((await f.read()).status, 404)
  assert.equal((await f.write('POST')).status, 404)
  f.state.now = Date.parse(active)
  f.state.enabled = false
  assert.equal((await f.write('POST')).status, 404)
  assert.equal(f.calls.length, calls)
})

test('Stage suppression and the pending queue work with the existing Lounge write guard', {
  skip: PGlite ? false : 'The dedicated browser QA workflow installs and requires the isolated PostgreSQL fixture.',
}, async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql
        as 'select nullif(current_setting(''test.actor'',true),'''')::uuid';
      create table public.profiles (id uuid, display_name text, avatar_url text, is_staff boolean, is_admin boolean);
      create table public.memberships (user_id uuid, tier text, status text, current_period_end timestamptz);
      create table public.lounge_rooms (id uuid primary key, slug text not null);
      create table public.lounge_messages (id uuid primary key, room_id uuid, user_id uuid, is_staff boolean,
        content text, created_at timestamptz, deleted_at timestamptz, deleted_by uuid, author_name text, author_tier text);
      create table public.stage_premiere_reply_moderators (room_id uuid, user_id uuid, expires_at timestamptz);
      create table public.stage_host_questions (id uuid primary key, room_id uuid, host text, answer text, answer_source text);
      create function public.test_clock() returns timestamptz language sql
        as 'select current_setting(''test.clock'')::timestamptz';
    `)
    // Substitute only the external clock in this isolated database. All doors,
    // closing times, ACLs and decision logic remain from the actual migration.
    await db.exec(migration.replaceAll('pg_catalog.clock_timestamp()', 'public.test_clock()'))
    for (const n of [1,2,3,4]) await db.query('insert into auth.users values ($1)', [id(n)])
    await db.query("insert into lounge_rooms values ($1,'ahnika-already-gone'), ($2,'other')", [id(11),id(12)])
    await db.query('insert into stage_premiere_reply_moderators values ($1,$2,$3)', [id(11),id(4),'2026-12-01T06:16:39.700Z'])
    for (const [n, room, name] of [[51,11,'ahnika'],[52,11,'ahnika'],[53,11,'laviche'],[54,12,'ahnika']]) {
      await db.query('insert into stage_host_questions values ($1,$2,$3,null,null)', [id(n),id(room),name])
    }
    for (const [n, room, message, staff] of [
      [20,11,'https://example.invalid/spam',false],[21,11,'https://example.invalid/spam',false],[22,11,'https://example.invalid/spam',false],
      [23,11,'I enjoyed the song',false],[24,12,'https://example.invalid/spam',false],[25,11,'Welcome from staff',true],
      [26,11,'https://example.invalid/once',false],[27,11,'Author will delete this',false],
      [28,11,'https://example.invalid/corrected-link',false],[29,11,'https://example.invalid/corrected-link',false],
      [30,11,'https://example.invalid/corrected-link',false],
    ]) await db.query('insert into lounge_messages values ($1,$2,$3,$4,$5,$6,null,null,null,null)', [id(n),id(room),id(1),staff,message,start])
    await db.exec(writeGuard)
    await assert.rejects(db.query('update lounge_messages set deleted_at=now() where id=$1', [id(20)]), /Sign in to write Lounge messages/)
    const clock = value => db.query("select set_config('test.clock',$1,false)", [value])
    const save = async (n, source = 'verified_host') => (await db.query(
      "update stage_host_questions set answer='Reply',answer_source=$2 where id=$1 returning id", [id(n),source])).rows.length
    const report = async (message, reporter = 2, room = 11) => (await db.query(
      'select public.stage_premiere_report_message($1,$2,$3) as result', [id(room),id(message),id(reporter)])).rows[0].result
    const review = async (message, staff, action) => (await db.query(
      'select public.stage_premiere_review_report($1,$2,$3,$4) as result', [id(11),id(message),id(staff),action])).rows[0].result
    const state = async (viewer, room = 11) => (await db.query(
      'select public.stage_premiere_report_state($1,$2) as result', [id(room),id(viewer)])).rows[0].result
    await clock('2026-12-01T05:44:59Z')
    assert.equal(await report(20), 'closed')
    await clock('2026-12-01T05:59:59.999Z')
    assert.equal(await save(51),1)
    await clock('2026-12-01T06:00:00Z')
    assert.equal(await save(52),0)
    assert.equal(await save(53),1)
    assert.equal(await save(54),1)
    assert.equal(await save(52,'moderator'),1)
    await clock('2026-12-01T06:01:39.700Z')
    assert.equal(await save(52),1)
    await clock(active)
    assert.equal(await report(24,2,12), 'closed')
    assert.equal(await report(25), 'closed')
    assert.equal(await report(20,1), 'closed')
    assert.equal(await report(20), 'hidden_by_laviche')
    assert.equal(await report(20), 'hidden_by_laviche')
    assert.equal(await report(23), 'needs_review')
    assert.equal(await report(26), 'needs_review')
    await db.query(`insert into auth.users select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
      from generate_series(100,144) n`)
    await db.query(`insert into public.stage_premiere_message_reports(room_id,message_id,reporter_id,created_at,status)
      select $1,$2,id,$3,'needs_review' from auth.users where id >= $4`, [id(11),id(27),start,id(100)])
    await db.query("select set_config('test.actor',$1,false)", [id(1)])
    await db.query('select public.soft_delete_lounge_message($1)', [id(27)])
    await db.query("select set_config('test.actor','',false)")
    assert.deepEqual((await state(4)).pending.map(row => row.id),[id(23),id(26)])
    assert.equal(Object.hasOwn(await state(3),'pending'),false)
    assert.equal(await state(4,12),null)
    assert.equal(await review(23,3,'remove'), false)
    assert.equal(await review(23,4,'remove'), true)
    assert.equal(await review(26,4,'dismiss'), true)
    assert.equal(await report(26,3), 'dismissed')
    // A corrected link must not auto-hide on the strength of retracted duplicates.
    await db.query("select set_config('test.actor',$1,false)", [id(1)])
    for (const removed of [29,30]) await db.query('select public.soft_delete_lounge_message($1)', [id(removed)])
    await db.query("select set_config('test.actor','',false)")
    assert.equal(await report(28,3), 'needs_review')
    assert.deepEqual((await state(4)).pending.map(row => row.id),[id(28)])
    assert.equal(await review(28,4,'dismiss'), true)
    const evidence = (await db.query('select id, content, deleted_at, deleted_by from lounge_messages order by id')).rows
    assert.deepEqual(evidence.filter(m => m.deleted_at).map(m => [m.id,m.deleted_by]), [[id(27),id(1)],[id(29),id(1)],[id(30),id(1)]])
    assert.deepEqual((await state(2)).hidden.sort(),[id(20),id(23)])
    assert.deepEqual((await state(4)).pending,[])
    assert.match(evidence[0].content, /example.invalid/)
    await clock('2026-12-01T06:16:39.700Z')
    assert.equal(await report(21), 'closed')
    assert.equal(await review(26,4,'remove'), false)
    assert.equal(await state(4),null)
    const acl = (await db.query(`select
      has_table_privilege('authenticated','public.stage_premiere_message_reports','SELECT') as reads_reports,
      has_function_privilege('authenticated','public.stage_premiere_report_message(uuid,uuid,uuid)','EXECUTE') as can_report,
      has_function_privilege('anon','public.stage_premiere_review_report(uuid,uuid,uuid,text)','EXECUTE') as can_review,
      has_function_privilege('authenticated','public.stage_premiere_report_state(uuid,uuid)','EXECUTE') as can_read_state,
      has_function_privilege('service_role','public.stage_premiere_report_message(uuid,uuid,uuid)','EXECUTE') as server_can_report`)).rows[0]
    assert.deepEqual(acl,{ reads_reports:false,can_report:false,can_review:false,can_read_state:false,server_can_report:true })

    await db.exec(`
      create table public.stage_rehearsal_invites (user_id uuid primary key, expires_at timestamptz, can_draft boolean);
      grant select on public.stage_rehearsal_invites to service_role;
      grant select,update on public.lounge_messages to service_role;
    `)
    const isolated = name => readFileSync(require.resolve('../docs/security/' + name), 'utf8')
      .replaceAll('pg_catalog.clock_timestamp()', 'public.test_clock()')
    await db.exec(isolated('stage-staff-preview-answers.sql'))
    await db.exec(isolated('stage-staff-preview-reports.sql'))
    const privateRoom = '5cafe000-0000-4000-8000-000000000001'
    const anchor = Date.now()
    const at = offset => new Date(anchor + offset).toISOString()
    const begins = at(-5_000), ends = at(115_000), closes = at(1_015_000)
    await db.query("insert into lounge_rooms values ($1,'private-rehearsal')", [privateRoom])
    await db.query("select set_config('test.actor',$1,false)", [id(1)])
    for (const [n,content] of [[31,'https://example.invalid/link'],[32,'https://example.invalid/link'],[33,'https://example.invalid/link'],[34,'Great song']]) {
      await db.query('insert into lounge_messages values ($1,$2,$3,false,$4,$5,null,null,null,null)', [id(n),privateRoom,id(1),content,begins])
    }
    for (const n of [2,3,4]) await db.query('insert into stage_rehearsal_invites values ($1,$2,$3)',[id(n),closes,n===4])
    const preview = async (actor, action, message = null, starts = begins) => (await db.query(
      'select public.stage_staff_preview_report($1,$2,$3,$4,$5) as value',
      [id(actor),starts,ends,action,message === null ? null : id(message)])).rows[0].value
    await db.query("select set_config('test.actor','',false)")
    await clock(at(10_000))
    await db.exec('set role service_role')
    assert.equal(await preview(2,'report',31),null,'missing approved binding')
    await db.exec('reset role')
    await db.query('insert into stage_staff_preview.rehearsal_slot values (true,$1,$2)', [begins,ends])
    await db.exec('set role authenticated')
    await assert.rejects(preview(4,'state'),/permission denied/)
    await db.exec('set role service_role')
    assert.equal(await preview(5,'state'),null,'uninvited actor')
    assert.equal(await preview(2,'report',31,ends),null,'wrong slot')
    assert.equal(await preview(2,'report',20),null,'public room message')
    assert.equal(await preview(2,'report',31),'hidden_by_laviche')
    assert.equal(await preview(2,'report',34),'needs_review')
    assert.deepEqual(await preview(2,'state'),{hidden:[id(31)]})
    assert.deepEqual(await preview(3,'state'),{hidden:[id(31)]})
    assert.equal(await preview(3,'remove',34),null)
    assert.deepEqual((await preview(4,'state')).pending,[{id:id(34),content:'Great song'}])
    assert.equal(await preview(4,'dismiss',34),true)
    assert.deepEqual((await preview(4,'state')).pending,[])
    assert.equal((await db.query('select deleted_at from lounge_messages where id=$1',[id(31)])).rows[0].deleted_at,null)
    await clock(closes)
    assert.equal(await preview(4,'state'),null)
  } finally { await db.close() }
})
