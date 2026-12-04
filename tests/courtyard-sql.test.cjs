const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const test = require('node:test')

let PGlite
try { ({ PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite')) } catch (error) {
  if (process.env.PGLITE_MODULE || process.env.REQUIRE_COURTYARD_DB_TEST === '1') throw error
}
const skip = PGlite ? false : 'Install PGlite to run the database fixture'
const migration = readFileSync(join(__dirname, '../supabase/migrations/20261203015549_courtyard_member_pilot.sql'), 'utf8')
const [alice, bob, uninvited] = [1, 2, 3].map(i => `10000000-0000-4000-8000-00000000000${i}`)
const [upcoming, ended, canceled, hidden, elapsed] = [1, 2, 3, 4, 5].map(i => `20000000-0000-4000-8000-00000000000${i}`)

async function fixture(fn) {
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
      create function auth.uid() returns uuid language sql stable as $$
        select (auth.jwt()->>'sub')::uuid
      $$;
      create table public.events (
        id uuid primary key, starts_at timestamptz not null, status text not null, visible boolean not null
      );
      create view public.my_events_v as select id, starts_at, status from public.events where visible;
      grant select on public.my_events_v to authenticated;
    `)
    for (const id of [alice, bob, uninvited]) await db.query('insert into auth.users values ($1)', [id])
    await db.query(`
      insert into public.events values
      ($1, now() + interval '1 day', 'scheduled', true),
      ($2, now() - interval '1 day', 'ended', true),
      ($3, now() + interval '1 day', 'canceled', true),
      ($4, now() + interval '1 day', 'scheduled', false),
      ($5, now() - interval '1 day', 'scheduled', true)
    `, [upcoming, ended, canceled, hidden, elapsed])
    await db.exec(migration)
    assert.deepEqual((await db.query('select user_id from public.cs_courtyard_members')).rows, [])
    await db.query('insert into public.cs_courtyard_members (user_id) values ($1), ($2)', [alice, bob])
    await fn(db)
  } finally { await db.close() }
}

async function member(db, id, anonymous = false) {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: id, is_anonymous: anonymous })])
}

const insertSeat = (db, userId, eventId) => db.query(
  'insert into public.cs_courtyard_seats (user_id, event_id) values ($1, $2)', [userId, eventId])
const ownSeats = async db => (await db.query('select event_id from public.cs_courtyard_seats')).rows

test('only invited non-anonymous accounts can read enrollment or write their own saved plans', { skip }, () => fixture(async db => {
  await db.exec('set role anon')
  await assert.rejects(ownSeats(db), /permission denied/)
  await member(db, uninvited)
  await assert.rejects(insertSeat(db, uninvited, upcoming), /row-level security/)
  await assert.rejects(db.query('insert into public.cs_courtyard_members (user_id) values ($1)', [uninvited]), /permission denied/)
  await member(db, alice, true)
  await assert.rejects(insertSeat(db, alice, upcoming), /row-level security/)
  await member(db, alice)
  assert.deepEqual((await db.query('select user_id from public.cs_courtyard_members')).rows, [{ user_id: alice }])
  await assert.rejects(insertSeat(db, bob, upcoming), /row-level security/)
  await insertSeat(db, alice, upcoming)
  assert.deepEqual(await ownSeats(db), [{ event_id: upcoming }])
  await member(db, bob)
  assert.deepEqual(await ownSeats(db), [])
  assert.equal((await db.query('delete from public.cs_courtyard_seats where user_id = $1', [alice])).affectedRows, 0)
  await member(db, alice)
  assert.deepEqual(await ownSeats(db), [{ event_id: upcoming }])
  assert.equal((await db.query('delete from public.cs_courtyard_seats where event_id = $1', [upcoming])).affectedRows, 1)
  assert.deepEqual(await ownSeats(db), [])
}))

test('an invite does not allow saving hidden, canceled, or elapsed events or duplicating a seat', { skip }, () => fixture(async db => {
  await member(db, alice)
  for (const id of [ended, canceled, hidden, elapsed]) await assert.rejects(insertSeat(db, alice, id), /row-level security/)
  await insertSeat(db, alice, upcoming)
  await assert.rejects(insertSeat(db, alice, upcoming), /duplicate key/)
  await assert.rejects(db.query('update public.cs_courtyard_seats set created_at = now()'), /permission denied/)
  assert.deepEqual(await ownSeats(db), [{ event_id: upcoming }])
  await db.exec('reset role')
  await db.query('update public.cs_courtyard_members set revoked_at = now() where user_id = $1', [alice])
  await member(db, alice)
  assert.deepEqual(await ownSeats(db), [])
  await assert.rejects(insertSeat(db, alice, upcoming), /row-level security/)
}))
