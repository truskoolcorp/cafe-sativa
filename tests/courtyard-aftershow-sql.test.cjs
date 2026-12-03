const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const test = require('node:test')

let PGlite
try { ({ PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite')) } catch (error) {
  if (process.env.PGLITE_MODULE || process.env.REQUIRE_COURTYARD_DB_TEST === '1') throw error
}
const skip = PGlite ? false : 'Install PGlite to run the database fixture'
const migrate = name => readFileSync(join(__dirname, '../supabase/migrations', name), 'utf8')
const [alice, bob, moderator, wrongModerator, excluded] = [1,2,3,4,5].map(i => `31000000-0000-4000-8000-00000000000${i}`)
const [show, another, future, noEnd, closed, canceled] = [1,2,3,4,5,6].map(i => `32000000-0000-4000-8000-00000000000${i}`)

async function setup(fn) {
  const db = new PGlite()
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      grant usage on schema auth to authenticated;
      create table auth.users (id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
      $$;
      create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
      create table public.events (id uuid primary key, starts_at timestamptz not null, ends_at timestamptz, status text not null);
      create view public.my_events_v as select id, starts_at, ends_at, status from public.events;
      grant select on public.my_events_v to authenticated;
    `)
    for (const id of [alice,bob,moderator,wrongModerator,excluded]) await db.query('insert into auth.users values ($1)', [id])
    await db.query(`insert into public.events values
      ($1,now()-interval '2 hours',now()-interval '1 hour','scheduled'),
      ($2,now()-interval '2 hours',now()-interval '1 hour','completed'),
      ($3,now()+interval '1 hour',now()+interval '2 hours','scheduled'),
      ($4,now()-interval '2 hours',null,'scheduled'),
      ($5,now()-interval '4 days',now()-interval '3 days','ended'),
      ($6,now()-interval '2 hours',now()-interval '1 hour','canceled')`, [show,another,future,noEnd,closed,canceled])
    await db.exec(migrate('20261203015549_courtyard_member_pilot.sql'))
    await db.exec(migrate('20261203020442_courtyard_aftershow.sql'))
    assert.deepEqual((await db.query('select * from public.cs_courtyard_discussions')).rows, [])
    for (const id of [alice,bob,moderator,wrongModerator]) await db.query('insert into public.cs_courtyard_members(user_id) values ($1)', [id])
    for (const id of [show,another,future,noEnd,canceled]) await db.query(
      "insert into public.cs_courtyard_discussions values ($1,now()-interval '30 minutes',now()+interval '1 day')", [id])
    await db.query("insert into public.cs_courtyard_discussions values ($1,now()-interval '2 days',now()-interval '1 day')", [closed])
    await db.query("insert into public.cs_courtyard_moderators values ($1,$2,now()+interval '1 hour'), ($3,$4,now()+interval '1 hour')",
      [show,moderator,another,wrongModerator])
    await fn(db)
  } finally { await db.close() }
}

async function viewer(db, id, anonymous = false) {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub:id, is_anonymous:anonymous })])
}
const submit = (db, id, event = show) => db.query(
  "insert into public.cs_courtyard_notes (event_id,author_id,body) values ($1,$2,'A fixture reflection') returning id", [event,id])
const view = (db, id) => db.query('select id,state,decided_by from public.cs_courtyard_notes where id=$1', [id])
const decide = (db, id, state) => db.query('update public.cs_courtyard_notes set state=$2 where id=$1 returning state,decided_by', [id,state])
const report = (db, id, event, who) => db.query(
  "insert into public.cs_courtyard_note_reports (post_id,event_id,reporter_id,reason) values ($1,$2,$3,'privacy')", [id,event,who])

test('only explicit finished-event discussions open; members cannot publish or fake identity; review is scoped', { skip }, () => setup(async db => {
  await db.exec('set role anon')
  await assert.rejects(db.query('select * from public.cs_courtyard_discussions'), /permission denied/)
  await viewer(db, excluded)
  assert.deepEqual((await db.query('select event_id from public.cs_courtyard_discussions')).rows, [])
  await viewer(db, alice, true)
  await assert.rejects(submit(db, alice), /row-level security/)
  await viewer(db, alice)
  assert.deepEqual((await db.query('select event_id from public.cs_courtyard_discussions order by event_id')).rows.map(r => r.event_id), [show,another,closed])
  for (const event of [future,noEnd,closed,canceled]) await assert.rejects(submit(db, alice, event), /row-level security/)
  await assert.rejects(submit(db, bob), /row-level security/)
  await assert.rejects(db.query("insert into public.cs_courtyard_notes (event_id,author_id,body,state) values ($1,$2,'x','visible')",
    [show,alice]), /permission denied/)
  const id = (await submit(db, alice)).rows[0].id
  await assert.rejects(submit(db, alice), /duplicate key/)
  await assert.rejects(decide(db, id, 'visible'), /Invalid Courtyard note decision|row-level security/)
  await viewer(db, bob)
  assert.deepEqual((await view(db,id)).rows, [])
  await assert.rejects(report(db,id,show,bob), /row-level security/)
  await viewer(db, wrongModerator)
  assert.deepEqual((await decide(db,id,'visible')).rows, [])
  await viewer(db, moderator)
  assert.deepEqual((await decide(db,id,'visible')).rows, [{ state:'visible',decided_by:moderator }])
  const own = (await submit(db, moderator)).rows[0].id
  await assert.rejects(decide(db,own,'visible'), /Invalid Courtyard note decision|row-level security/)
  await viewer(db, alice)
  assert.deepEqual((await decide(db,id,'withdrawn')).rows, [{ state:'withdrawn',decided_by:alice }])
  await viewer(db, bob)
  assert.deepEqual((await view(db,id)).rows, [])
}))

test('reports are deduplicated and private, and reciprocal blocks do not expose block lists', { skip }, () => setup(async db => {
  await viewer(db, alice)
  const a = (await submit(db,alice)).rows[0].id
  await viewer(db, bob)
  const b = (await submit(db,bob)).rows[0].id
  await viewer(db, moderator)
  await decide(db,a,'visible')
  await decide(db,b,'visible')
  await viewer(db, bob)
  await assert.rejects(report(db,a,another,bob), /row-level security/)
  await assert.rejects(report(db,b,show,bob), /row-level security/)
  await report(db,a,show,bob)
  await assert.rejects(report(db,a,show,bob), /duplicate key/)
  assert.deepEqual((await db.query('select post_id from public.cs_courtyard_note_reports')).rows, [])
  await viewer(db, wrongModerator)
  assert.deepEqual((await db.query('select post_id from public.cs_courtyard_note_reports')).rows, [])
  await viewer(db, bob)
  await assert.rejects(db.query('select courtyard_internal.is_mutually_blocked($1)',[alice]), /permission denied for schema/)
  await db.query('insert into public.cs_courtyard_blocks values ($1,$2)', [bob,alice])
  assert.deepEqual((await view(db,a)).rows, [])
  await viewer(db, alice)
  assert.deepEqual((await view(db,b)).rows, [])
  assert.deepEqual((await db.query('select * from public.cs_courtyard_blocks')).rows, [])
  await viewer(db, moderator)
  assert.deepEqual((await db.query('select post_id,reason from public.cs_courtyard_note_reports')).rows,
    [{post_id:a,reason:'privacy'}])
  assert.deepEqual((await db.query('update public.cs_courtyard_note_reports set reviewed=true returning reviewed_by')).rows,
    [{reviewed_by:moderator}])
  await decide(db,a,'hidden')
  await viewer(db, bob)
  await db.query('delete from public.cs_courtyard_blocks where blocked_id=$1',[alice])
  assert.deepEqual((await view(db,a)).rows, [])
  await viewer(db, alice)
  assert.equal((await view(db,b)).rows[0].state,'visible')
}))
