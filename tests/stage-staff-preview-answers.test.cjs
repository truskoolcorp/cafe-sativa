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
