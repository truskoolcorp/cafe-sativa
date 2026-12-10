const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
let PGlite
try { ({ PGlite } = require('@electric-sql/pglite')) } catch (err) {
  if (process.env.REQUIRE_STAGE_REPORT_DB_TEST === '1' || err.code !== 'MODULE_NOT_FOUND') throw err
}

test('preview database writes fail closed at kickoff, across the set, outside the slot, and for guests', { skip: !PGlite }, async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.stage_host_questions (
        id uuid primary key, room_id uuid, attendee_id uuid, host text,
        answer text, answer_source text, created_at timestamptz
      );
      create table public.stage_rehearsal_invites (user_id uuid primary key, expires_at timestamptz);
      grant select, update on public.stage_host_questions to service_role;
      grant select on public.stage_rehearsal_invites to service_role;
      create function public.test_staff_clock() returns timestamptz language sql
        as 'select current_setting(''test.staff_clock'')::timestamptz';
    `)
    const sql = readFileSync(require.resolve('../docs/security/stage-staff-preview-answers.sql'), 'utf8')
    await db.exec(sql.replaceAll('pg_catalog.clock_timestamp()', 'public.test_staff_clock()'))
    const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const room = '5cafe000-0000-4000-8000-000000000001'
    const start = '2030-12-01T06:00:00Z', end = '2030-12-01T06:02:00Z'
    const before = '2030-12-01T05:59:00Z'
    await db.query('insert into stage_rehearsal_invites values ($1,$2)', [id(5), '2030-12-01T06:17:00Z'])
    for (const [n, asked, space] of [[1, before, room], [2, before, room], [3, end, room], [4, end, id(40)], [7, end, room], [8, end, room], [9, start, room]]) {
      await db.query('insert into stage_host_questions values ($1,$2,$3,$4,null,null,$5)', [id(n), space, n === 7 ? id(6) : id(5), n === 9 ? 'laviche' : 'ahnika', asked])
    }
    const clock = value => db.query("select set_config('test.staff_clock',$1,false)", [value])
    const save = async (n, attendee = 5, starts = start, host = 'ahnika') => (await db.query(
      'select public.save_stage_staff_preview_answer($1,$2,$3,$4,$5,$6) as saved',
      [id(n), id(attendee), starts, end, 'A verified reply', host])).rows[0].saved
    await clock(before)
    await db.exec('set role service_role')
    assert.equal(await save(1), false, 'needs a database-confirmed slot')
    await db.exec('reset role')
    await db.query('insert into stage_staff_preview.rehearsal_slot values (true,$1,$2)', [start, end])
    await db.exec('set role authenticated')
    await assert.rejects(save(1), /permission denied/)
    await db.exec('set role service_role')
    assert.equal(await save(1, 6), false)
    assert.equal(await save(1, 5, before), false)
    assert.equal(await save(1), true)
    assert.equal(await save(1), false, 'no overwrite')
    await clock(start)
    assert.equal(await save(2), false, 'kickoff is closed to in-flight replies')
    assert.equal(await save(2,5,start,'laviche'), false, 'host name cannot bypass the stored host')
    assert.equal(await save(9,5,start,'laviche'), true, 'Laviche remains available during playback')
    await clock(end)
    assert.equal(await save(2), false, 'a before-set question cannot surface after the set')
    assert.equal(await save(4), false, 'private rehearsal room only')
    assert.equal(await save(7, 6), false, 'current invitation required')
    assert.equal(await save(3), true, 'post-set question can be answered after the set')
    await clock('2030-12-01T06:17:00Z')
    assert.equal(await save(8), false, 'closing instant is excluded')
  } finally {
    await db.close()
  }
})

test('preview preflight checks effective database permissions and counts separate roles through closing', { skip: !PGlite }, async () => {
  const db = new PGlite()
  try {
    const file = name => readFileSync(require.resolve('../docs/security/' + name + '.sql'), 'utf8')
    const catalog = async () => (await db.query(file('stage-staff-preview-preflight'))).rows[0]
    const roster = async () => (await db.query(file('stage-staff-preview-roster'))).rows[0]
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.stage_rehearsal_invites (user_id uuid primary key, expires_at timestamptz, can_draft boolean);
    `)
    assert.deepEqual(Object.values(await catalog()), [false, false, false, false])
    await db.exec(`
      create table public.stage_host_questions (id uuid);
      create table public.stage_premiere_message_reports (id uuid);
      create table public.lounge_messages (id uuid);
      create table public.lounge_rooms (id uuid primary key);
    `)
    await db.exec(file('stage-staff-preview-answers'))
    await db.exec(file('stage-staff-preview-reports'))
    assert.equal((await catalog()).answer_rpc_server_only, false)
    await db.exec(file('stage-staff-preview-moderator-answer'))
    const ledgers = ['stage_rehearsal_invites', 'stage_host_questions', 'stage_premiere_message_reports']
    assert.equal((await catalog()).rehearsal_ledgers_protected, false, 'table existence alone does not pass')
    for (const table of ledgers) {
      await db.exec(`alter table public.${table} enable row level security`)
    }
    assert.deepEqual(Object.values(await catalog()), [true, true, true, true])
    for (const table of ledgers) {
      await db.exec(`alter table public.${table} disable row level security`)
      assert.equal((await catalog()).rehearsal_ledgers_protected, false, table + ' must have RLS')
      await db.exec(`alter table public.${table} enable row level security`)
    }
    for (const table of ['stage_host_questions', 'stage_premiere_message_reports']) {
      await db.exec(`create policy test_unexpected_policy on public.${table} for select to authenticated using (false)`)
      assert.equal((await catalog()).rehearsal_ledgers_protected, false, table + ' must have no row policies')
      await db.exec(`drop policy test_unexpected_policy on public.${table}`)
    }
    assert.equal((await catalog()).rehearsal_ledgers_protected, true)
    await db.exec('alter role service_role nobypassrls')
    assert.equal((await catalog()).private_slot_readable_by_server, false)
    await db.exec('alter role service_role bypassrls')
    await db.exec('revoke usage on schema stage_staff_preview from service_role')
    assert.equal((await catalog()).private_slot_readable_by_server, false)
    await db.exec('grant usage on schema stage_staff_preview to service_role')
    for (const privilege of ['insert', 'update (starts_at)', 'delete', 'truncate', 'trigger']) {
      await db.exec(`grant ${privilege} on stage_staff_preview.rehearsal_slot to service_role`)
      assert.equal((await catalog()).private_slot_readable_by_server, false, 'schedule binding must not grant ' + privilege)
      await db.exec(`revoke ${privilege} on stage_staff_preview.rehearsal_slot from service_role`)
      assert.equal((await catalog()).private_slot_readable_by_server, true)
    }
    await db.exec('create policy test_slot_policy on stage_staff_preview.rehearsal_slot for select using (false)')
    assert.equal((await catalog()).private_slot_readable_by_server, false, 'the private slot must not have row policies')
    await db.exec('drop policy test_slot_policy on stage_staff_preview.rehearsal_slot')
    assert.equal((await catalog()).private_slot_readable_by_server, true)
    const room = '5cafe000-0000-4000-8000-000000000001'
    assert.equal((await roster()).slot_state, 'missing_room')
    await db.query('insert into public.lounge_rooms values ($1)', [room])
    assert.equal((await roster()).slot_state, 'missing')
    await db.exec(`
      insert into stage_staff_preview.rehearsal_slot values (true, now()+interval '40 minutes', now()+interval '42 minutes');
      insert into public.stage_rehearsal_invites values
        ('00000000-0000-4000-8000-000000000001', now()+interval '60 minutes', false),
        ('00000000-0000-4000-8000-000000000002', now()+interval '56 minutes', false),
        ('00000000-0000-4000-8000-000000000003', now()+interval '60 minutes', true),
        ('00000000-0000-4000-8000-000000000004', now()+interval '60 minutes', null);
    `)
    const pending = await roster()
    assert.equal(pending.room_id, room)
    assert.equal(pending.slot_state, 'before_doors')
    assert.equal(Number(pending.attendee_only_accounts_covering_slot), 1)
    assert.equal(Number(pending.scoped_moderators_covering_slot), 1)
    assert.doesNotMatch(JSON.stringify(pending), /00000000-0000/)
    await db.exec("update public.stage_rehearsal_invites set expires_at=(select ends_at+interval '15 minutes' from stage_staff_preview.rehearsal_slot) where user_id='00000000-0000-4000-8000-000000000002'")
    assert.equal(Number((await roster()).attendee_only_accounts_covering_slot), 2)
    await db.query("update public.lounge_rooms set id = '5cafe000-0000-4000-8000-000000000002' where id = $1", [room])
    const missingRoom = await roster()
    assert.equal(missingRoom.room_id, null)
    assert.equal(missingRoom.slot_state, 'missing_room')
    assert.equal(Number(missingRoom.attendee_only_accounts_covering_slot), 0)
    assert.equal(Number(missingRoom.scoped_moderators_covering_slot), 0)
    await db.query('insert into public.lounge_rooms values ($1)', [room])
    await db.exec("grant execute on function public.stage_staff_preview_report(uuid,timestamptz,timestamptz,text,uuid) to public")
    assert.equal((await catalog()).report_rpc_server_only, false)
    await db.exec("update stage_staff_preview.rehearsal_slot set starts_at=now()-interval '90 minutes', ends_at=now()-interval '88 minutes'")
    assert.equal((await roster()).slot_state, 'closed')
  } finally {
    await db.close()
  }
})

test('moderator writer rechecks the private window and scoped participants at the database write', { skip: !PGlite }, async () => {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table public.stage_host_questions (
        id uuid primary key, room_id uuid, attendee_id uuid, host text, answer text, answer_source text,
        resolved_by uuid, created_at timestamptz
      );
      create table public.stage_rehearsal_invites (user_id uuid primary key, can_draft boolean, expires_at timestamptz);
      grant select, update on public.stage_host_questions to service_role;
      grant select on public.stage_rehearsal_invites to service_role;
      create sequence public.test_clock_steps;
      grant all on sequence public.test_clock_steps to service_role;
      create function public.test_staff_clock() returns timestamptz language sql as
        'select case when nextval(''public.test_clock_steps'') = 1 then
           current_setting(''test.clock_before_lock'')::timestamptz
         else current_setting(''test.clock_after_lock'')::timestamptz end';
    `)
    const file = name => readFileSync(require.resolve('../docs/security/' + name + '.sql'), 'utf8')
    await db.exec(file('stage-staff-preview-answers'))
    const sql = file('stage-staff-preview-moderator-answer')
    await db.exec(sql.replaceAll('pg_catalog.clock_timestamp()', 'public.test_staff_clock()'))
    const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
    const room = '5cafe000-0000-4000-8000-000000000001'
    const start = '2030-12-01T06:00:00Z', end = '2030-12-01T06:02:00Z'
    const close = '2030-12-01T06:17:00Z', nearClose = '2030-12-01T06:16:59Z'
    await db.query('insert into stage_staff_preview.rehearsal_slot values (true,$1,$2)', [start, end])
    await db.query('insert into stage_rehearsal_invites values ($1,false,$4),($2,true,$4),($3,true,$5)',
      [id(5), id(6), id(7), close, nearClose])
    for (const [n, roomId, attendee, asked] of [
      [1, room, 5, end], [2, room, 5, end], [3, id(40), 5, end], [4, room, 8, end],
      [10, room, 5, '2030-12-01T05:44:59Z'],
    ]) await db.query('insert into stage_host_questions values ($1,$2,$3,\'ahnika\',null,null,null,$4)', [id(n), roomId, id(attendee), asked])
    const clock = (before, after = before) => db.query("select set_config('test.clock_before_lock',$1,false), set_config('test.clock_after_lock',$2,false), setval('public.test_clock_steps',1,false)", [before, after])
    const save = async (n, actor = 6, starts = start) => (await db.query(
      'select public.save_stage_staff_preview_moderator_answer($1,$2,$3,$4,$5) as saved',
      [id(n), id(actor), starts, end, 'A private moderator reply'])).rows[0].saved
    await db.exec('set role authenticated')
    await assert.rejects(save(1), /permission denied/)
    await db.exec('set role service_role')
    await clock(nearClose)
    assert.equal(await save(1, 5), false, 'attendee-only account')
    assert.equal(await save(1, 7), false, 'moderator invite ends too early')
    assert.equal(await save(1, 6, '2030-12-01T06:00:01Z'), false, 'different occurrence')
    assert.equal(await save(3), false, 'different room')
    assert.equal(await save(4), false, 'uninvited recipient')
    assert.equal(await save(10), false, 'different occurrence in the same room')
    await clock(nearClose, close)
    assert.equal(await save(1), false, 'closing passes while waiting to resolve')
    await clock(nearClose)
    assert.equal(await save(1), true)
    assert.equal(await save(1), false, 'no overwrite')
    await clock(close)
    assert.equal(await save(2), false, 'exact closing is excluded')
    const { rows } = await db.query('select answer_source,resolved_by from stage_host_questions where id=$1', [id(1)])
    assert.deepEqual(rows,[{answer_source:'moderator',resolved_by:id(6)}])
  } finally {
    await db.close()
  }
})
