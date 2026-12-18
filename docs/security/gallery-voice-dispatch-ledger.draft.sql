-- Review fixture only: not an automatically applied migration.
-- Validate on isolated PostgreSQL, then promote through the normal migration flow.
create table public.cs_gallery_voice_dispatches (
  occurrence_key text primary key check (
    occurrence_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
  ),
  reserved_at timestamptz not null default now(),
  provider_receipt_id text check (
    provider_receipt_id is null or
    (length(provider_receipt_id) between 1 and 256 and btrim(provider_receipt_id) = provider_receipt_id)
  )
);

alter table public.cs_gallery_voice_dispatches enable row level security;
revoke all on table public.cs_gallery_voice_dispatches from public, anon, authenticated, service_role;
grant select, insert (occurrence_key), update (provider_receipt_id)
  on table public.cs_gallery_voice_dispatches to service_role;

-- The adapter's compare-and-set protects ordinary writes. Enforce the same
-- write-once guarantee in PostgreSQL so another privileged writer cannot
-- clear a completed receipt and accidentally reclassify it as a pending hold.
create function public.cs_gallery_voice_receipt_write_once()
returns trigger
language plpgsql
set search_path = pg_catalog
as $receipt$
begin
  if old.provider_receipt_id is not null and
    new.provider_receipt_id is distinct from old.provider_receipt_id then
    raise exception 'Gallery dispatch receipt cannot be replaced or cleared'
      using errcode = '23514';
  end if;
  return new;
end;
$receipt$;

create trigger cs_gallery_voice_receipt_write_once
before update of provider_receipt_id on public.cs_gallery_voice_dispatches
for each row execute function public.cs_gallery_voice_receipt_write_once();
revoke all on function public.cs_gallery_voice_receipt_write_once()
  from public, anon, authenticated, service_role;

-- No audience policy, automatic lease expiry, deletion permission, or retry RPC.
-- A reserved row without a receipt is a reconciliation hold, not permission to retry.

-- Draft ballot store. The server must first authenticate an admitted guest,
-- verify the authoritative booking and derive guest_ref from that session.
-- These are opaque account IDs, never display names or caller-provided IDs.
create table public.cs_gallery_close_look_ballots (
  occurrence_key text not null references public.cs_gallery_voice_dispatches(occurrence_key),
  guest_ref uuid not null,
  round text not null check (round in ('first', 'second')),
  choice text not null check (choice in ('saxophone', 'sunset', 'something-else')),
  accepted_at_ms bigint not null check (accepted_at_ms > 0),
  primary key (occurrence_key, guest_ref, round)
);
alter table public.cs_gallery_close_look_ballots enable row level security;
revoke all on table public.cs_gallery_close_look_ballots from public, anon, authenticated, service_role;
grant select on table public.cs_gallery_close_look_ballots to service_role;

-- A single immutable aggregate snapshot, sealed after the second round.
-- No audience or service_role table writes: only the scoped definer may seal.
create table public.cs_gallery_close_look_ballot_seals (
  occurrence_key text primary key references public.cs_gallery_voice_dispatches(occurrence_key),
  sealed_at_ms bigint not null check (sealed_at_ms > 0),
  counts jsonb not null
);
alter table public.cs_gallery_close_look_ballot_seals enable row level security;
revoke all on table public.cs_gallery_close_look_ballot_seals from public, anon, authenticated, service_role;

-- The database owns the clock and round selection. A server writer cannot
-- manufacture an earlier acceptance time, replace a ballot or reopen voting.
-- A provider submission receipt is necessary, but does not prove room audio.
create function public.cs_record_gallery_close_look_ballot(
  p_occurrence_key text,
  p_guest_ref uuid,
  p_expected_round text,
  p_choice text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $ballot$
declare
  accepted_ms bigint;
  elapsed_ms bigint;
  vote_round text;
  prior_choice text;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
     or p_guest_ref is null or p_expected_round is null or p_expected_round not in ('first', 'second')
     or p_choice is null or p_choice not in ('saxophone', 'sunset', 'something-else') then
    return 'invalid';
  end if;
  -- Serialize admission against the sealing transaction for this occurrence.
  -- Recheck the database clock after the lock, not before a possible wait.
  perform 1 from public.cs_gallery_voice_dispatches
    where occurrence_key = p_occurrence_key and provider_receipt_id is not null for update;
  if not found then return 'unavailable'; end if;
  if exists (select 1 from public.cs_gallery_close_look_ballot_seals
             where occurrence_key = p_occurrence_key) then return 'closed'; end if;

  accepted_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  elapsed_ms := accepted_ms - substring(p_occurrence_key from 38)::bigint;
  if elapsed_ms >= 0 and elapsed_ms < 120000 then
    vote_round := 'first';
  elsif elapsed_ms >= 360000 and elapsed_ms < 600000 then
    vote_round := 'second';
  else
    return 'closed';
  end if;

  -- Never reinterpret a delayed first-round request as a second-round vote.
  if vote_round <> p_expected_round then return 'closed'; end if;

  insert into public.cs_gallery_close_look_ballots
    (occurrence_key, guest_ref, round, choice, accepted_at_ms)
    values (p_occurrence_key, p_guest_ref, vote_round, p_choice, accepted_ms)
    on conflict (occurrence_key, guest_ref, round) do nothing;
  if found then return 'accepted'; end if;

  select choice into prior_choice from public.cs_gallery_close_look_ballots
    where occurrence_key = p_occurrence_key and guest_ref = p_guest_ref and round = vote_round;
  if not found then return 'unavailable'; end if;
  if prior_choice = p_choice then return 'already-recorded'; end if;
  return 'conflict';
end;
$ballot$;

revoke all on function public.cs_record_gallery_close_look_ballot(text, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.cs_record_gallery_close_look_ballot(text, uuid, text, text) to service_role;

-- Seal and return only aggregate totals. Both this and the ballot writer use
-- the same occurrence row lock. A pre-close ballot transaction must finish
-- before sealing; a writer that waits behind the seal cannot reopen voting.
-- The sealed record survives worker restarts without exposing guest IDs.
create function public.cs_seal_gallery_close_look_ballots(p_occurrence_key text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $seal$
declare
  current_ms bigint;
  elapsed_ms bigint;
  sealed_ms bigint;
  aggregate_counts jsonb;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$' then
    return null;
  end if;
  perform 1 from public.cs_gallery_voice_dispatches
    where occurrence_key = p_occurrence_key and provider_receipt_id is not null for update;
  if not found then return null; end if;
  current_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  elapsed_ms := current_ms - substring(p_occurrence_key from 38)::bigint;
  if elapsed_ms < 600000 or elapsed_ms >= 900000 then return null; end if;

  select sealed_at_ms, counts into sealed_ms, aggregate_counts
    from public.cs_gallery_close_look_ballot_seals where occurrence_key = p_occurrence_key;
  if not found then
    -- A complete, empty round has zero counts; a missing/failed read is null.
    select jsonb_build_object(
      'first', jsonb_build_object(
        'saxophone', count(*) filter (where round = 'first' and choice = 'saxophone'),
        'sunset', count(*) filter (where round = 'first' and choice = 'sunset'),
        'something-else', count(*) filter (where round = 'first' and choice = 'something-else')),
      'second', jsonb_build_object(
        'saxophone', count(*) filter (where round = 'second' and choice = 'saxophone'),
        'sunset', count(*) filter (where round = 'second' and choice = 'sunset'),
        'something-else', count(*) filter (where round = 'second' and choice = 'something-else')))
      into aggregate_counts
      from public.cs_gallery_close_look_ballots where occurrence_key = p_occurrence_key;
    sealed_ms := current_ms;
    insert into public.cs_gallery_close_look_ballot_seals (occurrence_key, sealed_at_ms, counts)
      values (p_occurrence_key, sealed_ms, aggregate_counts);
  end if;

  return jsonb_build_object('occurrenceKey', p_occurrence_key, 'sealedAtMs', sealed_ms, 'counts', aggregate_counts);
end;
$seal$;

revoke all on function public.cs_seal_gallery_close_look_ballots(text)
  from public, anon, authenticated, service_role;
grant execute on function public.cs_seal_gallery_close_look_ballots(text) to service_role;

-- Reviewed audience question claims. Only a trusted server reader may present
-- a room-scoped moderation decision to this service-role-only RPC. Keep
-- question text, author identity and private handoff details out of the ledger.
create table public.cs_gallery_close_look_question_claims (
  occurrence_key text not null references public.cs_gallery_voice_dispatches(occurrence_key),
  question_ref uuid not null,
  reviewed_text_sha256 text not null check (reviewed_text_sha256 ~ '^[0-9a-f]{64}$'),
  claimed_at_ms bigint not null check (claimed_at_ms > 0),
  primary key (occurrence_key, question_ref)
);
alter table public.cs_gallery_close_look_question_claims enable row level security;
revoke all on table public.cs_gallery_close_look_question_claims from public, anon, authenticated, service_role;

-- At most two claims in the questions phase, including ambiguous submissions
-- and failures. A claimant must never retry speech after an ambiguous result.
create function public.cs_claim_gallery_close_look_question(
  p_occurrence_key text,
  p_question_ref uuid,
  p_reviewed_text_sha256 text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $question$
declare
  current_ms bigint;
  elapsed_ms bigint;
  prior_hash text;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
     or p_question_ref is null or p_reviewed_text_sha256 is null
     or p_reviewed_text_sha256 !~ '^[0-9a-f]{64}$' then return 'invalid'; end if;
  perform 1 from public.cs_gallery_voice_dispatches
    where occurrence_key = p_occurrence_key and provider_receipt_id is not null for update;
  if not found then return 'unavailable'; end if;
  current_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  elapsed_ms := current_ms - substring(p_occurrence_key from 38)::bigint;
  if elapsed_ms < 600000 or elapsed_ms >= 840000 then return 'closed'; end if;

  select reviewed_text_sha256 into prior_hash
    from public.cs_gallery_close_look_question_claims
    where occurrence_key = p_occurrence_key and question_ref = p_question_ref;
  if found then
    if prior_hash = p_reviewed_text_sha256 then return 'already-claimed'; end if;
    return 'conflict';
  end if;
  if (select count(*) from public.cs_gallery_close_look_question_claims
      where occurrence_key = p_occurrence_key) >= 2 then return 'limit'; end if;

  insert into public.cs_gallery_close_look_question_claims
    (occurrence_key, question_ref, reviewed_text_sha256, claimed_at_ms)
    values (p_occurrence_key, p_question_ref, p_reviewed_text_sha256, current_ms);
  return 'claimed';
end;
$question$;

revoke all on function public.cs_claim_gallery_close_look_question(text, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.cs_claim_gallery_close_look_question(text, uuid, text) to service_role;

-- Protected shared-speech ledger. This extends the disposable draft only.
-- One authorization per cue, bound to the exact dispatch and approved text.
create table public.cs_gallery_close_look_speech_claims (
  occurrence_key text not null references public.cs_gallery_voice_dispatches(occurrence_key),
  cue text not null check (cue in ('first-look','guided-look','second-look','tally','question-1','question-2','question-fallback','close')),
  claim_ref uuid not null unique default gen_random_uuid(),
  provider_receipt_id text not null check (length(provider_receipt_id) between 1 and 256),
  speech_sha256 text not null check (speech_sha256 ~ '^[0-9a-f]{64}$'),
  question_ref uuid,
  question_sha256 text,
  claimed_at_ms bigint not null,
  expires_at_ms bigint not null,
  consumed_at_ms bigint,
  primary key (occurrence_key, cue),
  unique (occurrence_key, question_ref),
  foreign key (occurrence_key, question_ref)
    references public.cs_gallery_close_look_question_claims(occurrence_key, question_ref),
  check (expires_at_ms > claimed_at_ms),
  check (consumed_at_ms is null or (consumed_at_ms >= claimed_at_ms and consumed_at_ms < expires_at_ms)),
  check ((cue in ('question-1','question-2') and question_ref is not null and question_sha256 is not null
          and question_sha256 ~ '^[0-9a-f]{64}$')
      or (cue not in ('question-1','question-2') and question_ref is null and question_sha256 is null))
);
alter table public.cs_gallery_close_look_speech_claims enable row level security;
revoke all on table public.cs_gallery_close_look_speech_claims from public, anon, authenticated, service_role;

-- Neither RPC authenticates a worker or verifies canonical text on its own.
-- The protected server must independently verify the scope, approved output,
-- current moderation and exact worker before each call. No guest endpoint.
create function public.cs_claim_gallery_close_look_speech(
  p_occurrence_key text, p_receipt_id text, p_cue text, p_speech_sha256 text,
  p_question_ref uuid, p_question_sha256 text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $speech$
declare
  current_ms bigint;
  start_ms bigint;
  opens_ms bigint;
  closes_ms bigint;
  claimed_ref uuid;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
     or p_receipt_id is null or length(p_receipt_id) not between 1 and 256 or btrim(p_receipt_id) <> p_receipt_id
     or p_speech_sha256 is null or p_speech_sha256 !~ '^[0-9a-f]{64}$'
     or p_cue is null or p_cue not in ('first-look','guided-look','second-look','tally','question-1','question-2','question-fallback','close')
     then return null; end if;
  -- Serialize across competing workers and all cues for the occurrence.
  perform 1 from public.cs_gallery_voice_dispatches
   where occurrence_key = p_occurrence_key and provider_receipt_id = p_receipt_id for update;
  if not found then return null; end if;
  current_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  start_ms := substring(p_occurrence_key from 38)::bigint;
  select a,b into opens_ms,closes_ms from (values
      ('first-look',0,120000),('guided-look',120000,360000),('second-look',360000,600000),
      ('tally',600000,840000),('question-1',600000,840000),('question-2',600000,840000),
      ('question-fallback',600000,840000),('close',840000,900000)
  ) as windows(cue,a,b) where cue=p_cue;
  if current_ms < start_ms+opens_ms or current_ms >= start_ms+closes_ms then return null; end if;
  if p_cue in ('question-1','question-2') then
    if p_question_ref is null or p_question_sha256 is null or p_question_sha256 !~ '^[0-9a-f]{64}$'
       or not exists (select 1 from public.cs_gallery_close_look_question_claims
          where occurrence_key=p_occurrence_key and question_ref=p_question_ref and reviewed_text_sha256=p_question_sha256)
       or exists (select 1 from public.cs_gallery_close_look_speech_claims
          where occurrence_key=p_occurrence_key and (cue='question-fallback' or question_ref=p_question_ref))
       or (p_cue='question-2' and not exists (select 1 from public.cs_gallery_close_look_speech_claims
          where occurrence_key=p_occurrence_key and cue='question-1' and consumed_at_ms is not null))
       then return null; end if;
  else
    if p_question_ref is not null or p_question_sha256 is not null then return null; end if;
    -- A reserved reviewed question or answer cannot be replaced by a fallback.
    if p_cue='question-fallback' and (exists (select 1 from public.cs_gallery_close_look_question_claims
           where occurrence_key=p_occurrence_key)
        or exists (select 1 from public.cs_gallery_close_look_speech_claims
           where occurrence_key=p_occurrence_key and cue in ('question-1','question-2')))
       then return null; end if;
    if p_cue='tally' and not exists (select 1 from public.cs_gallery_close_look_ballot_seals
           where occurrence_key=p_occurrence_key) then return null; end if;
  end if;
  insert into public.cs_gallery_close_look_speech_claims
    (occurrence_key,cue,provider_receipt_id,speech_sha256,question_ref,question_sha256,claimed_at_ms,expires_at_ms)
    values(p_occurrence_key,p_cue,p_receipt_id,p_speech_sha256,p_question_ref,p_question_sha256,current_ms,start_ms+closes_ms)
    on conflict (occurrence_key,cue) do nothing returning claim_ref into claimed_ref;
  -- Never return an old claim to a retry or a second worker.
  if not found then return null; end if;
  return jsonb_build_object('occurrenceKey',p_occurrence_key,'cue',p_cue,'claimRef',claimed_ref,
    'speechSha256',p_speech_sha256,'expiresAtMs',start_ms+closes_ms);
end;
$speech$;
revoke all on function public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text)
 from public, anon, authenticated, service_role;
grant execute on function public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text) to service_role;

-- Consume before synthesizing. An ambiguous response, crash or expired claim
-- is not renewable. Never use this boolean as an audible-playback receipt.
create function public.cs_consume_gallery_close_look_speech(
  p_occurrence_key text, p_receipt_id text, p_cue text, p_claim_ref uuid, p_speech_sha256 text,
  p_question_ref uuid, p_question_sha256 text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $consume$
declare
  current_ms bigint;
begin
  perform 1 from public.cs_gallery_voice_dispatches
   where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  current_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  update public.cs_gallery_close_look_speech_claims set consumed_at_ms=current_ms
   where occurrence_key=p_occurrence_key and cue=p_cue and claim_ref=p_claim_ref
     and provider_receipt_id=p_receipt_id and speech_sha256=p_speech_sha256
     and question_ref is not distinct from p_question_ref and question_sha256 is not distinct from p_question_sha256
     and consumed_at_ms is null and claimed_at_ms<=current_ms and current_ms<expires_at_ms;
  return found;
end;
$consume$;
revoke all on function public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text)
 from public, anon, authenticated, service_role;
grant execute on function public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text) to service_role;


-- Protected startup claim: one join permit and one track publish permit for
-- the exact provider job, isolated worker and reserved capacity per occurrence.
-- This remains a disposable draft, never a production migration.
create table public.cs_gallery_worker_startups (
  occurrence_key text primary key references public.cs_gallery_voice_dispatches(occurrence_key),
  provider_receipt_id text not null check (length(provider_receipt_id) between 1 and 256),
  binding_sha256 text not null check (binding_sha256 ~ '^[0-9a-f]{64}$'),
  startup_ref uuid not null unique default gen_random_uuid(),
  claimed_at_ms bigint not null,
  expires_at_ms bigint not null,
  published_permit_at_ms bigint,
  participant_sid_sha256 text,
  check (expires_at_ms>claimed_at_ms),
  check ((published_permit_at_ms is null and participant_sid_sha256 is null) or
      (published_permit_at_ms is not null and participant_sid_sha256 is not null and
       participant_sid_sha256 ~ '^[0-9a-f]{64}$' and
       published_permit_at_ms>=claimed_at_ms and published_permit_at_ms<expires_at_ms))
);
alter table public.cs_gallery_worker_startups enable row level security;
revoke all on table public.cs_gallery_worker_startups from public, anon, authenticated, service_role;

create function public.cs_claim_gallery_worker_startup(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text)
returns uuid language plpgsql security definer set search_path=pg_catalog as $start$
declare now_ms bigint; start_ms bigint; new_ref uuid;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
    or p_receipt_id is null or length(p_receipt_id) not between 1 and 256 or btrim(p_receipt_id)<>p_receipt_id
    or p_binding_sha256 is null or p_binding_sha256 !~ '^[0-9a-f]{64}$' then return null; end if;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return null; end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  start_ms:=substring(p_occurrence_key from 38)::bigint;
  if now_ms<start_ms or now_ms>=start_ms+120000 then return null; end if;
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms)
    values(p_occurrence_key,p_receipt_id,p_binding_sha256,now_ms,start_ms+120000)
    on conflict(occurrence_key) do nothing returning startup_ref into new_ref;
  return new_ref;
end;
$start$;
revoke all on function public.cs_claim_gallery_worker_startup(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_claim_gallery_worker_startup(text,text,text) to service_role;

create function public.cs_consume_gallery_worker_startup(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $publish$
declare now_ms bigint;
begin
  if p_startup_ref is null or p_participant_sid_sha256 is null or p_participant_sid_sha256 !~ '^[0-9a-f]{64}$' then return false; end if;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.cs_gallery_worker_startups set published_permit_at_ms=now_ms,participant_sid_sha256=p_participant_sid_sha256
   where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id and binding_sha256=p_binding_sha256
     and startup_ref=p_startup_ref and published_permit_at_ms is null and claimed_at_ms<=now_ms and now_ms<expires_at_ms;
  return found;
end;
$publish$;
revoke all on function public.cs_consume_gallery_worker_startup(text,text,text,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_consume_gallery_worker_startup(text,text,text,uuid,text) to service_role;


-- Seal the actual track once, after the single publish permit. Never recover
-- or overwrite an uncertain startup, and never expose raw provider SIDs.
alter table public.cs_gallery_worker_startups
  add column track_sid_sha256 text,
  add column track_confirmed_at_ms bigint,
  add constraint cs_gallery_worker_track_confirmation check (
    (track_sid_sha256 is null and track_confirmed_at_ms is null) or
    (track_sid_sha256 is not null and track_sid_sha256 ~ '^[0-9a-f]{64}$' and
     track_confirmed_at_ms is not null and published_permit_at_ms is not null and
     track_confirmed_at_ms>=published_permit_at_ms and track_confirmed_at_ms<expires_at_ms));

create function public.cs_confirm_gallery_worker_track(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $confirm$
declare now_ms bigint;
begin
  if p_track_sid_sha256 is null or p_track_sid_sha256 !~ '^[0-9a-f]{64}$' then return false; end if;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.cs_gallery_worker_startups set track_sid_sha256=p_track_sid_sha256,track_confirmed_at_ms=now_ms
    where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id and binding_sha256=p_binding_sha256
      and startup_ref=p_startup_ref and participant_sid_sha256=p_participant_sid_sha256 and published_permit_at_ms is not null
      and track_confirmed_at_ms is null and published_permit_at_ms<=now_ms and now_ms<expires_at_ms;
  return found;
end;
$confirm$;
revoke all on function public.cs_confirm_gallery_worker_track(text,text,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_confirm_gallery_worker_track(text,text,text,uuid,text,text) to service_role;

-- Internal predicate. The wrapper locks the same immutable occurrence row
-- as startup and speech; no client role may call an unbound speech primitive.
create function public.cs_gallery_worker_has_track(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language sql stable set search_path=pg_catalog as $bound$
  select exists(select 1 from public.cs_gallery_worker_startups where occurrence_key=p_occurrence_key
    and provider_receipt_id=p_receipt_id and binding_sha256=p_binding_sha256 and startup_ref=p_startup_ref
    and participant_sid_sha256=p_participant_sid_sha256 and track_sid_sha256=p_track_sid_sha256
    and published_permit_at_ms is not null and track_confirmed_at_ms is not null);
$bound$;
revoke all on function public.cs_gallery_worker_has_track(text,text,text,uuid,text,text) from public,anon,authenticated,service_role;

create function public.cs_claim_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $reserve$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return null; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  return public.cs_claim_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$reserve$;
revoke all on function public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text) to service_role;

create function public.cs_consume_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_claim_ref uuid,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $consume_bound$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return false; end if;
  return public.cs_consume_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_claim_ref,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$consume_bound$;
revoke all on function public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text) to service_role;

-- No bypass from the old protected service-role speech entrypoints. Preserve
-- their underlying cue/phase/question algorithms as owner-only primitives.
revoke all on function public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text) from service_role;
revoke all on function public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text) from service_role;

-- Protected development only. Apply after gallery-voice-dispatch-ledger.draft.sql
-- in disposable/authorized isolated databases; not a production migration.
-- A read of a complete moderation decision is required by the server adapter;
-- zero rows here alone do not mean the audience had no eligible questions.
create function public.cs_read_gallery_worker_question_plan(
  p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,p_startup_ref uuid,
  p_participant_sid_sha256 text,p_track_sid_sha256 text,p_questions jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $plan$
declare
  current_ms bigint;
  starts_ms bigint;
  tally jsonb;
  question_count integer;
  question jsonb;
  compare_votes boolean;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
     or jsonb_typeof(p_questions) is distinct from 'array' then return null; end if;
  question_count:=jsonb_array_length(p_questions);
  if question_count>2 then return null; end if;
  starts_ms:=substring(p_occurrence_key from 38)::bigint;
  -- The read serializes with the question and speech claim owners so the
  -- selected set cannot come from a partial concurrent snapshot.
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key
    and provider_receipt_id=p_receipt_id for update;
  if not found or not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  current_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if current_ms<starts_ms+600000 or current_ms>=starts_ms+840000 then return null; end if;
  select counts into tally from public.cs_gallery_close_look_ballot_seals where occurrence_key=p_occurrence_key
    and sealed_at_ms>=starts_ms+600000 and sealed_at_ms<=current_ms;
  if not found then return null; end if;
  if (select count(*) from public.cs_gallery_close_look_question_claims where occurrence_key=p_occurrence_key)<>question_count
     or (select count(distinct value->>'ref') from jsonb_array_elements(p_questions))<>question_count then return null; end if;
  for question in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(question) is distinct from 'object' then return null; end if;
    if not (question ? 'ref' and question ? 'sha') or (select count(*) from jsonb_object_keys(question))<>2
       or not exists(select 1 from public.cs_gallery_close_look_question_claims where occurrence_key=p_occurrence_key
         and question_ref::text=question->>'ref' and reviewed_text_sha256=question->>'sha') then return null; end if;
  end loop;
  -- A seal is created only by the existing vetted aggregate RPC. No raw
  -- counts, guest IDs, or question references leave this read boundary.
  compare_votes:=exists(select 1 from jsonb_each_text(tally->'first') where value::bigint>0)
    and exists(select 1 from jsonb_each_text(tally->'second') where value::bigint>0);
  return jsonb_build_object('compare',compare_votes,'questionCount',question_count);
end;
$plan$;
revoke all on function public.cs_read_gallery_worker_question_plan(text,text,text,uuid,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_worker_question_plan(text,text,text,uuid,text,text,jsonb) to service_role;

-- One immutable completed moderation review per protected occurrence. Only
-- the trusted server may seal after verifying the current moderator roster.
-- No raw guest question, identity, session or private handoff is stored.
create table public.cs_gallery_worker_question_reviews (
  occurrence_key text primary key references public.cs_gallery_worker_startups(occurrence_key),
  review_ref uuid not null unique,
  moderator_sha256 text not null check (moderator_sha256 ~ '^[0-9a-f]{64}$'),
  reviewed_at_ms bigint not null,
  sealed_at_ms bigint not null,
  questions jsonb not null check (jsonb_typeof(questions)='array' and jsonb_array_length(questions)<=2),
  check (sealed_at_ms>=reviewed_at_ms and sealed_at_ms-reviewed_at_ms<=30000)
);
alter table public.cs_gallery_worker_question_reviews enable row level security;
revoke all on table public.cs_gallery_worker_question_reviews from public,anon,authenticated,service_role;

-- The dispatch row serializes the tally, all question claims, and the immutable
-- ordered review. An already-started, ambiguous or partial claim holds.
create function public.cs_seal_gallery_worker_question_review(
  p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,p_startup_ref uuid,
  p_participant_sid_sha256 text,p_track_sid_sha256 text,p_questions jsonb,
  p_review_ref uuid,p_moderator_sha256 text,p_reviewed_at_ms bigint
) returns jsonb language plpgsql security definer set search_path=pg_catalog as $review$
declare
  current_ms bigint; starts_ms bigint; question jsonb; plan jsonb;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
    or p_review_ref is null or p_moderator_sha256 is null or p_moderator_sha256 !~ '^[0-9a-f]{64}$'
    or p_reviewed_at_ms is null or jsonb_typeof(p_questions) is distinct from 'array' then return null; end if;
  if jsonb_array_length(p_questions)>2 then return null; end if;
  if (select count(distinct value->>'ref') from jsonb_array_elements(p_questions))<>jsonb_array_length(p_questions) then return null; end if;
  for question in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(question) is distinct from 'object' then return null; end if;
    if (select count(*) from jsonb_object_keys(question))<>2 or
      jsonb_typeof(question->'ref') is distinct from 'string' or
      jsonb_typeof(question->'sha') is distinct from 'string' or
      question->>'ref' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or
      question->>'sha' !~ '^[0-9a-f]{64}$' then return null; end if;
  end loop;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key
    and provider_receipt_id=p_receipt_id for update;
  if not found or not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  current_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts_ms:=substring(p_occurrence_key from 38)::bigint;
  if current_ms<starts_ms+600000 or current_ms>=starts_ms+840000 or
    p_reviewed_at_ms<starts_ms+600000 or p_reviewed_at_ms>current_ms or current_ms-p_reviewed_at_ms>30000 then return null; end if;
  if exists(select 1 from public.cs_gallery_worker_question_reviews where occurrence_key=p_occurrence_key or review_ref=p_review_ref)
    or exists(select 1 from public.cs_gallery_close_look_question_claims where occurrence_key=p_occurrence_key)
    or exists(select 1 from public.cs_gallery_close_look_speech_claims where occurrence_key=p_occurrence_key
      and cue in ('tally','question-1','question-2','question-fallback')) then return null; end if;
  -- Exception aborts the complete transaction; no stranded partial plan.
  if public.cs_seal_gallery_close_look_ballots(p_occurrence_key) is null then return null; end if;
  for question in select value from jsonb_array_elements(p_questions) loop
    if public.cs_claim_gallery_close_look_question(p_occurrence_key,(question->>'ref')::uuid,question->>'sha') is distinct from 'claimed'
      then raise exception 'gallery review claim held'; end if;
  end loop;
  plan:=public.cs_read_gallery_worker_question_plan(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,p_questions);
  if plan is null then raise exception 'gallery review plan held'; end if;
  insert into public.cs_gallery_worker_question_reviews(occurrence_key,review_ref,moderator_sha256,reviewed_at_ms,sealed_at_ms,questions)
    values(p_occurrence_key,p_review_ref,p_moderator_sha256,p_reviewed_at_ms,current_ms,p_questions);
  return plan;
end;
$review$;
revoke all on function public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint) to service_role;

-- Protect a sealed zero-question decision as well as a nonempty one: legacy
-- claim and tally readers cannot append to the immutable selection.
create or replace function public.cs_claim_gallery_close_look_question(
  p_occurrence_key text,
  p_question_ref uuid,
  p_reviewed_text_sha256 text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $question$
declare
  current_ms bigint;
  elapsed_ms bigint;
  prior_hash text;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
     or p_question_ref is null or p_reviewed_text_sha256 is null
     or p_reviewed_text_sha256 !~ '^[0-9a-f]{64}$' then return 'invalid'; end if;
  perform 1 from public.cs_gallery_voice_dispatches
    where occurrence_key = p_occurrence_key and provider_receipt_id is not null for update;
  if not found then return 'unavailable'; end if;
  current_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  elapsed_ms := current_ms - substring(p_occurrence_key from 38)::bigint;
  if elapsed_ms < 600000 or elapsed_ms >= 840000 then return 'closed'; end if;

  if exists(select 1 from public.cs_gallery_worker_question_reviews where occurrence_key=p_occurrence_key) then return 'closed'; end if;

  select reviewed_text_sha256 into prior_hash
    from public.cs_gallery_close_look_question_claims
    where occurrence_key = p_occurrence_key and question_ref = p_question_ref;
  if found then
    if prior_hash = p_reviewed_text_sha256 then return 'already-claimed'; end if;
    return 'conflict';
  end if;
  if (select count(*) from public.cs_gallery_close_look_question_claims
      where occurrence_key = p_occurrence_key) >= 2 then return 'limit'; end if;

  insert into public.cs_gallery_close_look_question_claims
    (occurrence_key, question_ref, reviewed_text_sha256, claimed_at_ms)
    values (p_occurrence_key, p_question_ref, p_reviewed_text_sha256, current_ms);
  return 'claimed';
end;
$question$;

-- Every reserve AND consume checks the sealed ordered selection; a signed
-- worker cannot bypass the plan by requesting a different question or fallback.
create function public.cs_gallery_worker_review_allows(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_cue text,
  p_question_ref uuid,p_question_sha256 text)
returns boolean language plpgsql set search_path=pg_catalog as $allowed$
declare questions jsonb; plan jsonb; selected jsonb;
begin
  if p_cue not in ('tally','question-1','question-2','question-fallback') then return true; end if;
  select r.questions into questions from public.cs_gallery_worker_question_reviews r where r.occurrence_key=p_occurrence_key;
  if not found then return false; end if;
  plan:=public.cs_read_gallery_worker_question_plan(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,questions);
  if plan is null then return false; end if;
  if p_cue='tally' then return (plan->>'compare')::boolean; end if;
  if p_cue='question-fallback' then return jsonb_array_length(questions)=0; end if;
  selected:=questions->(case when p_cue='question-1' then 0 else 1 end);
  return coalesce(selected->>'ref'=p_question_ref::text and selected->>'sha'=p_question_sha256,false);
end;
$allowed$;
revoke all on function public.cs_gallery_worker_review_allows(text,text,text,uuid,text,text,text,uuid,text)
  from public,anon,authenticated,service_role;

create or replace function public.cs_claim_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $reserve$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return null; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  if not public.cs_gallery_worker_review_allows(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,p_cue,p_question_ref,p_question_sha256) then return null; end if;
  return public.cs_claim_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$reserve$;

create or replace function public.cs_consume_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_claim_ref uuid,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $consume_bound$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return false; end if;
  if not public.cs_gallery_worker_review_allows(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,p_cue,p_question_ref,p_question_sha256) then return false; end if;
  return public.cs_consume_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_claim_ref,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$consume_bound$;

-- Protected disposable rehearsal only. Raw question text lives in a private
-- inbox, never in a worker claim or public feed. One submission per account.
create table public.cs_gallery_question_inbox (
  occurrence_key text not null references public.cs_gallery_worker_startups(occurrence_key),
  question_ref uuid not null unique default gen_random_uuid(),
  guest_sha256 text not null check(guest_sha256 ~ '^[0-9a-f]{64}$'),
  question_text text not null check(char_length(question_text) between 1 and 500),
  question_sha256 text not null check(question_sha256 ~ '^[0-9a-f]{64}$'),
  accepted_at_ms bigint not null,
  primary key(occurrence_key,guest_sha256)
);
alter table public.cs_gallery_question_inbox enable row level security;
revoke all on table public.cs_gallery_question_inbox from public,anon,authenticated,service_role;

create table public.cs_gallery_question_inbox_completions (
  occurrence_key text primary key references public.cs_gallery_worker_startups(occurrence_key),
  review_ref uuid not null unique default gen_random_uuid(),
  moderator_sha256 text not null check(moderator_sha256 ~ '^[0-9a-f]{64}$'),
  completed_at_ms bigint not null,
  selected jsonb not null check(jsonb_typeof(selected)='array' and jsonb_array_length(selected)<=2)
);
alter table public.cs_gallery_question_inbox_completions enable row level security;
revoke all on table public.cs_gallery_question_inbox_completions from public,anon,authenticated,service_role;

-- Caller must establish actual protected session, room role and track. Lock
-- the immutable occurrence before checking DB clock, serializing all writes.
create function public.cs_gallery_inbox_lock(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_intake boolean)
returns bigint language plpgsql set search_path=pg_catalog as $lock$
declare now_ms bigint; starts_ms bigint;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
    then return null; end if;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key
    and provider_receipt_id=p_receipt_id for update;
  if not found or not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts_ms:=substring(p_occurrence_key from 38)::bigint;
  if p_intake and now_ms>=starts_ms and now_ms<starts_ms+540000 then return now_ms; end if;
  if not p_intake and now_ms>=starts_ms+540000 and now_ms<starts_ms+840000 then return now_ms; end if;
  return null;
end;
$lock$;
revoke all on function public.cs_gallery_inbox_lock(text,text,text,uuid,text,text,boolean) from public,anon,authenticated,service_role;

create function public.cs_record_gallery_question_submission(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_guest_sha256 text,
  p_question_text text,p_question_sha256 text)
returns text language plpgsql security definer set search_path=pg_catalog as $submit$
declare now_ms bigint; prior public.cs_gallery_question_inbox%rowtype;
begin
  if p_guest_sha256 is null or p_guest_sha256 !~ '^[0-9a-f]{64}$' or p_question_sha256 is null
    or p_question_sha256 !~ '^[0-9a-f]{64}$' or p_question_text is null
    or char_length(p_question_text) not between 1 and 500 or btrim(p_question_text)<>p_question_text
    or p_question_text ~ '[[:cntrl:]]' then return null; end if;
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,true);
  if now_ms is null then return 'closed'; end if;
  select * into prior from public.cs_gallery_question_inbox where occurrence_key=p_occurrence_key and guest_sha256=p_guest_sha256;
  if found then
    if prior.question_text=p_question_text and prior.question_sha256=p_question_sha256 then return 'already-recorded'; end if;
    return 'conflict';
  end if;
  if (select count(*) from public.cs_gallery_question_inbox where occurrence_key=p_occurrence_key)>=500 then return 'closed'; end if;
  insert into public.cs_gallery_question_inbox(occurrence_key,guest_sha256,question_text,question_sha256,accepted_at_ms)
    values(p_occurrence_key,p_guest_sha256,p_question_text,p_question_sha256,now_ms);
  return 'accepted';
end;
$submit$;
revoke all on function public.cs_record_gallery_question_submission(text,text,text,uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_record_gallery_question_submission(text,text,text,uuid,text,text,text,text,text) to service_role;

create function public.cs_read_gallery_question_inbox(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $inbox$
begin
  if public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false) is null then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('ref',question_ref,'sha',question_sha256,'text',question_text)
    order by accepted_at_ms,question_ref),'[]'::jsonb) from public.cs_gallery_question_inbox where occurrence_key=p_occurrence_key);
end;
$inbox$;
revoke all on function public.cs_read_gallery_question_inbox(text,text,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_question_inbox(text,text,text,uuid,text,text) to service_role;

-- A complete decision names every submitted question exactly once. Held
-- sensitive/private matters are never presented to the worker. Only up to
-- two room-approved answers survive in the immutable completion record.
create function public.cs_complete_gallery_question_inbox(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_moderator_sha256 text,p_decisions jsonb)
returns uuid language plpgsql security definer set search_path=pg_catalog as $complete$
declare now_ms bigint; q jsonb; chosen jsonb:='[]'::jsonb; result uuid;
begin
  if p_moderator_sha256 is null or p_moderator_sha256 !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_decisions) is distinct from 'array' then return null; end if;
  if jsonb_array_length(p_decisions)>500 then return null; end if;
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false);
  if now_ms is null or exists(select 1 from public.cs_gallery_question_inbox_completions where occurrence_key=p_occurrence_key)
    or exists(select 1 from public.cs_gallery_worker_question_reviews where occurrence_key=p_occurrence_key)
    or (select count(*) from public.cs_gallery_question_inbox where occurrence_key=p_occurrence_key)<>jsonb_array_length(p_decisions)
    or (select count(distinct value->>'ref') from jsonb_array_elements(p_decisions))<>jsonb_array_length(p_decisions) then return null; end if;
  for q in select value from jsonb_array_elements(p_decisions) loop
    if jsonb_typeof(q) is distinct from 'object' or not exists(select 1 from public.cs_gallery_question_inbox
      where occurrence_key=p_occurrence_key and question_ref::text=q->>'ref' and question_sha256=q->>'sha')
      then return null; end if;
    if q->>'decision'='approved-for-room' then
      if (select count(*) from jsonb_object_keys(q))<>5 or jsonb_typeof(q->'answer') is distinct from 'string'
        or char_length(q->>'answer') not between 1 and 600 or btrim(q->>'answer')<>q->>'answer'
        or q->>'answer' ~ '[[:cntrl:]]' or jsonb_typeof(q->'answerSha') is distinct from 'string'
        or q->>'answerSha' !~ '^[0-9a-f]{64}$' or jsonb_array_length(chosen)>=2 then return null; end if;
      chosen:=chosen||jsonb_build_array(jsonb_build_object('ref',q->>'ref','sha',q->>'sha','answer',q->>'answer','answerSha',q->>'answerSha'));
    elsif q->>'decision' in ('held','rejected') then
      if (select count(*) from jsonb_object_keys(q))<>3 then return null; end if;
    else return null; end if;
  end loop;
  insert into public.cs_gallery_question_inbox_completions(occurrence_key,moderator_sha256,completed_at_ms,selected)
    values(p_occurrence_key,p_moderator_sha256,now_ms,chosen) returning review_ref into result;
  return result;
end;
$complete$;
revoke all on function public.cs_complete_gallery_question_inbox(text,text,text,uuid,text,text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cs_complete_gallery_question_inbox(text,text,text,uuid,text,text,text,jsonb) to service_role;

-- Only the durable inbox completion can now authorize the worker's plan.
-- Legacy primitive is owner-only; service callers cannot synthesize emptiness.
revoke execute on function public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint) from service_role;
create function public.cs_prepare_gallery_worker_question_review(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_moderator_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $prepare$
declare now_ms bigint; source public.cs_gallery_question_inbox_completions%rowtype; qs jsonb;
begin
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false);
  if now_ms is null or now_ms<substring(p_occurrence_key from 38)::bigint+600000 then return null; end if;
  select * into source from public.cs_gallery_question_inbox_completions where occurrence_key=p_occurrence_key
    and moderator_sha256=p_moderator_sha256 and completed_at_ms<=now_ms;
  if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('ref',q.value->>'ref','sha',q.value->>'sha') order by q.ord),'[]'::jsonb)
    into qs from jsonb_array_elements(source.selected) with ordinality as q(value,ord);
  return public.cs_seal_gallery_worker_question_review(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,qs,source.review_ref,p_moderator_sha256,now_ms);
end;
$prepare$;
revoke all on function public.cs_prepare_gallery_worker_question_review(text,text,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_prepare_gallery_worker_question_review(text,text,text,uuid,text,text,text) to service_role;

create function public.cs_read_gallery_worker_question_answer(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_moderator_sha256 text,p_cue text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $answer$
declare now_ms bigint; selected jsonb;
begin
  if p_cue is null or p_cue not in ('question-1','question-2') then return null; end if;
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false);
  if now_ms is null or now_ms<substring(p_occurrence_key from 38)::bigint+600000 then return null; end if;
  select c.selected->(case when p_cue='question-1' then 0 else 1 end) into selected
    from public.cs_gallery_question_inbox_completions c join public.cs_gallery_worker_question_reviews s
    on s.occurrence_key=c.occurrence_key and s.review_ref=c.review_ref and s.moderator_sha256=c.moderator_sha256
    where c.occurrence_key=p_occurrence_key and c.moderator_sha256=p_moderator_sha256;
  if not found or selected is null then return null; end if;
  if not public.cs_gallery_worker_review_allows(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,p_cue,(selected->>'ref')::uuid,selected->>'sha')
    then return null; end if;
  return selected;
end;
$answer$;
revoke all on function public.cs_read_gallery_worker_question_answer(text,text,text,uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_worker_question_answer(text,text,text,uuid,text,text,text,text) to service_role;

-- A different approved-looking utterance cannot bypass the source reader.
create or replace function public.cs_claim_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $reserve$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return null; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  if not public.cs_gallery_worker_review_allows(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,p_cue,p_question_ref,p_question_sha256) then return null; end if;
  if p_cue in ('question-1','question-2') and not exists(
    select 1 from public.cs_gallery_question_inbox_completions c
    join public.cs_gallery_worker_question_reviews s on s.occurrence_key=c.occurrence_key and s.review_ref=c.review_ref
    where c.occurrence_key=p_occurrence_key and
      c.selected->(case when p_cue='question-1' then 0 else 1 end)->>'answerSha'=p_speech_sha256
  ) then return null; end if;
  return public.cs_claim_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$reserve$;

create or replace function public.cs_consume_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_claim_ref uuid,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $consume_bound$
begin
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found then return false; end if;
  if not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return false; end if;
  if not public.cs_gallery_worker_review_allows(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,p_cue,p_question_ref,p_question_sha256) then return false; end if;
  if p_cue in ('question-1','question-2') and not exists(
    select 1 from public.cs_gallery_question_inbox_completions c
    join public.cs_gallery_worker_question_reviews s on s.occurrence_key=c.occurrence_key and s.review_ref=c.review_ref
    where c.occurrence_key=p_occurrence_key and
      c.selected->(case when p_cue='question-1' then 0 else 1 end)->>'answerSha'=p_speech_sha256
  ) then return false; end if;
  return public.cs_consume_gallery_close_look_speech(p_occurrence_key,p_receipt_id,p_cue,p_claim_ref,p_speech_sha256,p_question_ref,p_question_sha256);
end;
$consume_bound$;

-- Read an already sealed aggregate for the current authenticated moderator
-- and confirmed worker. Never create a seal, reopen voting, return raw guest
-- IDs or allow an unavailable/unfinished review to become a fallback.
create function public.cs_read_gallery_worker_question_summary(p_occurrence_key text,p_receipt_id text,p_binding_sha256 text,
  p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_moderator_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $summary$
declare now_ms bigint; starts_ms bigint; qs jsonb; plan jsonb; sealed_ms bigint; aggregate_counts jsonb;
begin
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false);
  if now_ms is null then return null; end if;
  starts_ms:=substring(p_occurrence_key from 38)::bigint;
  if now_ms<starts_ms+600000 then return null; end if;
  select s.questions into qs from public.cs_gallery_question_inbox_completions c
    join public.cs_gallery_worker_question_reviews s on s.occurrence_key=c.occurrence_key
      and s.review_ref=c.review_ref and s.moderator_sha256=c.moderator_sha256
    where c.occurrence_key=p_occurrence_key and c.moderator_sha256=p_moderator_sha256
      and c.completed_at_ms<=s.sealed_at_ms and s.sealed_at_ms<=now_ms;
  if not found then return null; end if;
  plan:=public.cs_read_gallery_worker_question_plan(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,qs);
  if plan is null then return null; end if;
  select sealed_at_ms,counts into sealed_ms,aggregate_counts from public.cs_gallery_close_look_ballot_seals
    where occurrence_key=p_occurrence_key and sealed_at_ms>=starts_ms+600000 and sealed_at_ms<=now_ms;
  if not found then return null; end if;
  return jsonb_build_object('occurrenceKey',p_occurrence_key,'sealedAtMs',sealed_ms,
    'questionCount',(plan->>'questionCount')::integer,'counts',aggregate_counts);
end;
$summary$;
revoke all on function public.cs_read_gallery_worker_question_summary(text,text,text,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_worker_question_summary(text,text,text,uuid,text,text,text) to service_role;

-- Protected opt-in only: an exact moderator binding and a complete,
-- deterministic canonical review. No automatic rejection or raw speech.
alter table public.cs_gallery_question_inbox_completions
  add column review_source text not null default 'manual'
  check(review_source in ('manual','canonical-facts-v1'));

create table public.cs_gallery_question_private_handoffs (
  occurrence_key text not null references public.cs_gallery_question_inbox_completions(occurrence_key),
  question_ref uuid not null references public.cs_gallery_question_inbox(question_ref),
  review_ref uuid not null references public.cs_gallery_question_inbox_completions(review_ref),
  moderator_sha256 text not null check(moderator_sha256 ~ '^[0-9a-f]{64}$'),
  queued_at_ms bigint not null,
  acknowledged_at_ms bigint check(acknowledged_at_ms>=queued_at_ms),
  primary key(occurrence_key,question_ref)
);
alter table public.cs_gallery_question_private_handoffs enable row level security;
revoke all on table public.cs_gallery_question_private_handoffs from public,anon,authenticated,service_role;

create function public.cs_prepare_gallery_unattended_question_review(p_occurrence_key text,p_receipt_id text,
  p_binding_sha256 text,p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,
  p_moderator_sha256 text,p_policy text,p_decisions jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $auto$
declare now_ms bigint; prior public.cs_gallery_question_inbox_completions%rowtype; review uuid; plan jsonb;
begin
  if p_policy is distinct from 'canonical-facts-v1' or p_moderator_sha256 is null
    or p_moderator_sha256 !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_decisions) is distinct from 'array'
    then return null; end if;
  if jsonb_array_length(p_decisions)>500 or exists(select 1 from jsonb_array_elements(p_decisions) q
    where jsonb_typeof(q.value) is distinct from 'object' or coalesce(q.value->>'decision','') not in ('held','approved-for-room'))
    then return null; end if;
  now_ms:=public.cs_gallery_inbox_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256,false);
  if now_ms is null or now_ms<substring(p_occurrence_key from 38)::bigint+600000 then return null; end if;
  select * into prior from public.cs_gallery_question_inbox_completions where occurrence_key=p_occurrence_key;
  if found then
    if prior.moderator_sha256<>p_moderator_sha256 or prior.review_source<>'manual' then return null; end if;
    return public.cs_prepare_gallery_worker_question_review(p_occurrence_key,p_receipt_id,p_binding_sha256,
      p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,p_moderator_sha256);
  end if;
  review:=public.cs_complete_gallery_question_inbox(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,p_moderator_sha256,p_decisions);
  if review is null then return null; end if;
  update public.cs_gallery_question_inbox_completions set review_source='canonical-facts-v1'
    where occurrence_key=p_occurrence_key and review_ref=review;
  insert into public.cs_gallery_question_private_handoffs(occurrence_key,question_ref,review_ref,moderator_sha256,queued_at_ms)
    select p_occurrence_key,i.question_ref,review,p_moderator_sha256,now_ms
    from jsonb_array_elements(p_decisions) q join public.cs_gallery_question_inbox i
      on i.occurrence_key=p_occurrence_key and i.question_ref::text=q.value->>'ref'
    where q.value->>'decision'='held';
  plan:=public.cs_prepare_gallery_worker_question_review(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256,p_moderator_sha256);
  -- Do not leave a partial completion or orphaned queue if sealing fails.
  if plan is null then raise exception 'gallery autonomous review held'; end if;
  return plan;
end;
$auto$;
revoke all on function public.cs_prepare_gallery_unattended_question_review(text,text,text,uuid,text,text,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_prepare_gallery_unattended_question_review(text,text,text,uuid,text,text,text,text,jsonb)
  to service_role;

-- Scope is the actual confirmed track and exact accountable moderator.
-- Pending records survive the cue; never send them to the worker.
create function public.cs_gallery_private_handoff_lock(p_occurrence_key text,p_receipt_id text,
  p_binding_sha256 text,p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns bigint language plpgsql set search_path=pg_catalog as $handofflock$
declare now_ms bigint; starts_ms bigint;
begin
  if p_occurrence_key is null or p_occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
    then return null; end if;
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key
    and provider_receipt_id=p_receipt_id for update;
  if not found or not public.cs_gallery_worker_has_track(p_occurrence_key,p_receipt_id,p_binding_sha256,
    p_startup_ref,p_participant_sid_sha256,p_track_sid_sha256) then return null; end if;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts_ms:=substring(p_occurrence_key from 38)::bigint;
  if now_ms>=starts_ms+600000 and now_ms<starts_ms+900000 then return now_ms; end if;
  return null;
end;
$handofflock$;
revoke all on function public.cs_gallery_private_handoff_lock(text,text,text,uuid,text,text) from public,anon,authenticated,service_role;

create function public.cs_read_gallery_private_question_handoffs(p_occurrence_key text,p_receipt_id text,
  p_binding_sha256 text,p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,p_moderator_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $handoffs$
begin
  if public.cs_gallery_private_handoff_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256) is null or not exists(
      select 1 from public.cs_gallery_question_inbox_completions where occurrence_key=p_occurrence_key
        and moderator_sha256=p_moderator_sha256 and review_source='canonical-facts-v1') then return null; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('ref',i.question_ref,'sha',i.question_sha256,
    'text',i.question_text,'acknowledged',h.acknowledged_at_ms is not null)
    order by h.queued_at_ms,i.question_ref),'[]'::jsonb)
    from public.cs_gallery_question_private_handoffs h join public.cs_gallery_question_inbox i
      on i.occurrence_key=h.occurrence_key and i.question_ref=h.question_ref
    where h.occurrence_key=p_occurrence_key and h.moderator_sha256=p_moderator_sha256);
end;
$handoffs$;
revoke all on function public.cs_read_gallery_private_question_handoffs(text,text,text,uuid,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_private_question_handoffs(text,text,text,uuid,text,text,text) to service_role;

create function public.cs_acknowledge_gallery_private_question_handoff(p_occurrence_key text,p_receipt_id text,
  p_binding_sha256 text,p_startup_ref uuid,p_participant_sid_sha256 text,p_track_sid_sha256 text,
  p_moderator_sha256 text,p_question_ref uuid,p_question_sha256 text)
returns text language plpgsql security definer set search_path=pg_catalog as $ack$
declare now_ms bigint; previous bigint;
begin
  now_ms:=public.cs_gallery_private_handoff_lock(p_occurrence_key,p_receipt_id,p_binding_sha256,p_startup_ref,
    p_participant_sid_sha256,p_track_sid_sha256);
  if now_ms is null then return null; end if;
  select h.acknowledged_at_ms into previous from public.cs_gallery_question_private_handoffs h
    join public.cs_gallery_question_inbox i on i.occurrence_key=h.occurrence_key and i.question_ref=h.question_ref
    where h.occurrence_key=p_occurrence_key and h.question_ref=p_question_ref
      and h.moderator_sha256=p_moderator_sha256 and i.question_sha256=p_question_sha256;
  if not found then return null; end if;
  if previous is not null then return 'already-acknowledged'; end if;
  update public.cs_gallery_question_private_handoffs set acknowledged_at_ms=now_ms
    where occurrence_key=p_occurrence_key and question_ref=p_question_ref and moderator_sha256=p_moderator_sha256;
  return 'acknowledged';
end;
$ack$;
revoke all on function public.cs_acknowledge_gallery_private_question_handoff(text,text,text,uuid,text,text,text,uuid,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_acknowledge_gallery_private_question_handoff(text,text,text,uuid,text,text,text,uuid,text)
  to service_role;

-- Protected runtime input records. These are operator-provisioned only in
-- the separately authorized isolated database, never generated from a
-- request, worker claim, copied production secret, or schedule.
create table public.cs_gallery_runtime_approvals (
  approval_ref text primary key,
  occurrence_key text not null unique,
  room_id text not null,
  database_ref text not null check(database_ref ~ '^[a-z0-9]{20}$' and database_ref<>'nwfxvhqbjtfvoopcadff'),
  deployment_id text not null,
  site_commit text not null check(site_commit ~ '^[0-9a-f]{40}$'),
  worker_version text not null,
  agent_name text not null,
  agent_deployment text not null check(agent_deployment<>'production'),
  approval jsonb not null check(jsonb_typeof(approval)='object'),
  valid_until_ms bigint not null,
  revoked_at_ms bigint
);
create table public.cs_gallery_runtime_readbacks (
  approval_ref text not null references public.cs_gallery_runtime_approvals(approval_ref),
  kind text not null check(kind in ('display','voice','capacity')),
  evidence_ref text not null check(length(btrim(evidence_ref)) between 1 and 256),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  verified_at_ms bigint not null,
  valid_until_ms bigint not null check(valid_until_ms>verified_at_ms),
  revoked_at_ms bigint,
  primary key(approval_ref,kind)
);
create table public.cs_gallery_runtime_admissions (
  approval_ref text not null references public.cs_gallery_runtime_approvals(approval_ref),
  account_id uuid not null,
  session_id uuid not null,
  provider_identity text not null,
  provider_sid text not null,
  role text not null check(role in ('guest','moderator')),
  authorized_from_ms bigint not null,
  authorized_until_ms bigint not null check(authorized_until_ms>authorized_from_ms),
  -- Separate authenticated admission workflow verifies the real session and
  -- provider identity/SID. A stale token or copied account row is not enough.
  session_verified_at_ms bigint not null,
  session_verified_until_ms bigint not null check(session_verified_until_ms>session_verified_at_ms),
  revoked_at_ms bigint,
  primary key(approval_ref,account_id),
  unique(approval_ref,session_id),
  unique(approval_ref,provider_identity),
  unique(approval_ref,provider_sid)
);
alter table public.cs_gallery_runtime_approvals enable row level security;
alter table public.cs_gallery_runtime_readbacks enable row level security;
alter table public.cs_gallery_runtime_admissions enable row level security;
revoke all on table public.cs_gallery_runtime_approvals,public.cs_gallery_runtime_readbacks,public.cs_gallery_runtime_admissions
  from public,anon,authenticated,service_role;

-- Fresh source read, scoped to one exact deployment and worker. The auth
-- schema is only used on the isolated Supabase database. Service callers
-- cannot create or extend an approval, capacity proof, or admission here.
create function public.cs_read_gallery_protected_runtime(p_approval_ref text,p_occurrence_key text,p_room_id text,
  p_database_ref text,p_deployment_id text,p_site_commit text,p_worker_version text,p_agent_name text,p_agent_deployment text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $runtime$
declare now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  control public.cs_gallery_runtime_approvals%rowtype;
  d jsonb; v jsonb; c jsonb; admissions jsonb;
begin
  if p_database_ref is null or p_database_ref='nwfxvhqbjtfvoopcadff' then return null; end if;
  select * into control from public.cs_gallery_runtime_approvals
    where approval_ref=p_approval_ref and occurrence_key=p_occurrence_key and room_id=p_room_id
      and database_ref=p_database_ref and deployment_id=p_deployment_id and site_commit=p_site_commit
      and worker_version=p_worker_version and agent_name=p_agent_name and agent_deployment=p_agent_deployment
      and revoked_at_ms is null and valid_until_ms>now_ms;
  if not found then return null; end if;
  select payload into d from public.cs_gallery_runtime_readbacks
    where approval_ref=p_approval_ref and kind='display' and revoked_at_ms is null and verified_at_ms<=now_ms and valid_until_ms>now_ms;
  select payload into v from public.cs_gallery_runtime_readbacks
    where approval_ref=p_approval_ref and kind='voice' and revoked_at_ms is null and verified_at_ms<=now_ms and valid_until_ms>now_ms;
  select payload into c from public.cs_gallery_runtime_readbacks
    where approval_ref=p_approval_ref and kind='capacity' and revoked_at_ms is null and verified_at_ms<=now_ms and valid_until_ms>now_ms;
  if d is null or v is null or c is null then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'approvalRef',a.approval_ref,'occurrenceKey',control.occurrence_key,'roomId',control.room_id,
    'providerIdentity',a.provider_identity,'providerSid',a.provider_sid,'accountRef',a.account_id,
    'sessionRef',a.session_id,'role',a.role,'authenticated',true,'verifiedAtMs',now_ms,
    'authorizedFromMs',a.authorized_from_ms,'authorizedUntilMs',a.authorized_until_ms)
    order by a.account_id),'[]'::jsonb) into admissions
    from public.cs_gallery_runtime_admissions a
    join auth.sessions s on s.id=a.session_id and s.user_id=a.account_id
    join auth.users u on u.id=a.account_id
    where a.approval_ref=p_approval_ref and a.revoked_at_ms is null
      and a.authorized_from_ms<=now_ms and a.authorized_until_ms>now_ms
      and a.session_verified_at_ms<=now_ms and a.session_verified_until_ms>now_ms
      and (s.not_after is null or s.not_after>clock_timestamp())
      and (u.banned_until is null or u.banned_until<=clock_timestamp());
  if jsonb_array_length(admissions)>500 then return null; end if;
  return jsonb_build_object('approval',control.approval,'display',d,'voice',v,'capacity',c,'admissions',admissions);
end;
$runtime$;
revoke all on function public.cs_read_gallery_protected_runtime(text,text,text,text,text,text,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_protected_runtime(text,text,text,text,text,text,text,text,text) to service_role;


-- Protected, owner-preauthorized admission. A pending row has no provider SID
-- or attendance evidence; it cannot satisfy the opening roster's source read.
alter table public.cs_gallery_runtime_admissions
  alter column provider_sid drop not null,
  alter column session_verified_at_ms drop not null,
  alter column session_verified_until_ms drop not null,
  add column token_claimed_at_ms bigint,
  add column token_expires_at_ms bigint,
  add check ((provider_sid is null and session_verified_at_ms is null and session_verified_until_ms is null)
    or (provider_sid is not null and session_verified_at_ms is not null and session_verified_until_ms is not null)),
  add check ((token_claimed_at_ms is null and token_expires_at_ms is null)
    or (token_claimed_at_ms is not null and token_expires_at_ms>token_claimed_at_ms
      and token_expires_at_ms<=token_claimed_at_ms+90000));

-- The protected route authenticates the JWT against isolated Auth and reads
-- the provider directly before confirming. Browser roles cannot invoke this
-- RPC or change the preauthorized assignment, even with a signed-in JWT.
create function public.cs_gallery_runtime_admission_access(
  p_scope jsonb,p_action text,p_account uuid,p_session uuid,p_jwt_exp_ms bigint,p_provider_sid text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $admission$
declare n bigint; doors bigint; closes bigint; control public.cs_gallery_runtime_approvals%rowtype;
  a public.cs_gallery_runtime_admissions%rowtype;
begin
  if p_action is null or p_action not in ('read','claim','confirm') or p_scope is null
    or p_scope->>'databaseRef'='nwfxvhqbjtfvoopcadff' or p_account is null or p_session is null
    or p_jwt_exp_ms is null or (p_action<>'confirm' and p_provider_sid is not null)
    or (p_action='confirm' and (p_provider_sid is null or p_provider_sid !~ '^PA_[A-Za-z0-9_-]{1,125}$')) then return null; end if;
  select * into control from public.cs_gallery_runtime_approvals
    where approval_ref=p_scope->>'approvalRef' and occurrence_key=p_scope->>'occurrenceKey'
      and room_id=p_scope->>'roomId' and database_ref=p_scope->>'databaseRef'
      and deployment_id=p_scope->>'deploymentId' and site_commit=p_scope->>'siteCommit'
      and worker_version=p_scope->>'workerVersion' and agent_name=p_scope->>'agentName'
      and agent_deployment=p_scope->>'agentDeployment' and revoked_at_ms is null for share;
  if not found then return null; end if;
  if coalesce(control.approval->>'doorsAtMs','') !~ '^[0-9]{1,15}$'
    or coalesce(control.approval->>'closesAtMs','') !~ '^[0-9]{1,15}$' then return null; end if;
  doors:=(control.approval->>'doorsAtMs')::bigint; closes:=(control.approval->>'closesAtMs')::bigint;
  select * into a from public.cs_gallery_runtime_admissions
    where approval_ref=control.approval_ref and account_id=p_account and session_id=p_session
      and revoked_at_ms is null for update;
  if not found then return null; end if;
  n:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if n<doors or n>=closes or p_jwt_exp_ms<=n or control.valid_until_ms<=closes
    or a.authorized_from_ms>n or a.authorized_until_ms<=closes or a.provider_identity !~ '^[A-Za-z0-9_-]{1,128}$'
    or (a.role='moderator' and a.authorized_from_ms>doors) then return null; end if;
  -- Existence, expiry and ban checks use actual isolated Auth rows, not a
  -- caller-submitted session receipt. No control/readback extension is allowed.
  if not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id
    where s.id=p_session and s.user_id=p_account and (s.not_after is null or s.not_after>clock_timestamp())
    and (u.banned_until is null or u.banned_until<=clock_timestamp())) then return null; end if;
  if (select count(*) from public.cs_gallery_runtime_readbacks r where r.approval_ref=control.approval_ref
      and r.revoked_at_ms is null and r.verified_at_ms<=n and r.valid_until_ms>n)<>3 then return null; end if;
  if p_action='claim' then
    if a.token_claimed_at_ms is not null or a.provider_sid is not null
      or least(p_jwt_exp_ms,closes)-n<12000 then return null; end if;
    update public.cs_gallery_runtime_admissions set token_claimed_at_ms=n,
      token_expires_at_ms=least(n+90000,p_jwt_exp_ms,closes)
      where approval_ref=a.approval_ref and account_id=a.account_id returning * into a;
  elsif p_action='confirm' then
    if a.token_claimed_at_ms is null or a.token_claimed_at_ms>n
      or (a.provider_sid is null and a.token_expires_at_ms<=n) then return null; end if;
    -- Initial proof must occur within the ticket's validity. Subsequent
    -- heartbeats only refresh real provider-observed attendance, never grants.
    update public.cs_gallery_runtime_admissions set provider_sid=p_provider_sid,
      session_verified_at_ms=n,session_verified_until_ms=least(n+45000,p_jwt_exp_ms,closes)
      where approval_ref=a.approval_ref and account_id=a.account_id returning * into a;
  end if;
  return jsonb_build_object('identity',a.provider_identity,'claimedAtMs',a.token_claimed_at_ms,
    'expiresAtMs',a.token_expires_at_ms,'authorizedUntilMs',a.authorized_until_ms);
exception when unique_violation then return null;
end;
$admission$;
revoke all on function public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text) to service_role;


-- Owner-only, separately verified provider settings evidence. The bounded
-- receipt must be from the exact isolated project, never an env assertion.
create table public.cs_gallery_runtime_room_policy (
  approval_ref text primary key references public.cs_gallery_runtime_approvals(approval_ref),
  provider_project_id text not null check(provider_project_id='p_3osfgx4izvq'),
  provider_url text not null check(provider_url='wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud'),
  auto_create_enabled boolean not null check(auto_create_enabled=false),
  explicit_dispatch_required boolean not null check(explicit_dispatch_required=true),
  evidence_ref text not null check(length(btrim(evidence_ref)) between 1 and 256),
  verified_at_ms bigint not null,
  valid_until_ms bigint not null check(valid_until_ms>verified_at_ms and valid_until_ms<=verified_at_ms+1800000),
  revoked_at_ms bigint
);
create table public.cs_gallery_runtime_room_lifecycle (
  approval_ref text primary key references public.cs_gallery_runtime_approvals(approval_ref),
  claim_ref uuid not null unique,
  claimed_at_ms bigint not null,
  doors_at_ms bigint not null,
  starts_at_ms bigint not null,
  closes_at_ms bigint not null,
  provider_room_sid text check(provider_room_sid is null or provider_room_sid ~ '^RM_[A-Za-z0-9_-]{1,125}$'),
  close_claimed_at_ms bigint,
  closed_confirmed_at_ms bigint,
  check(doors_at_ms<=starts_at_ms and starts_at_ms-doors_at_ms<=900000 and closes_at_ms-starts_at_ms=900000),
  check(closed_confirmed_at_ms is null or close_claimed_at_ms is not null)
);
alter table public.cs_gallery_runtime_room_policy enable row level security;
alter table public.cs_gallery_runtime_room_lifecycle enable row level security;
revoke all on table public.cs_gallery_runtime_room_policy,public.cs_gallery_runtime_room_lifecycle
  from public,anon,authenticated,service_role;

create function public.cs_gallery_runtime_room_lifecycle_access(p_scope jsonb,p_action text,p_room_sid text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $lifecycle$
declare n bigint; doors bigint; starts bigint; closes bigint;
  c public.cs_gallery_runtime_approvals%rowtype; l public.cs_gallery_runtime_room_lifecycle%rowtype;
  policy_ok boolean; source_ok boolean; closing_due boolean;
begin
  if p_action is null or p_action not in ('read','claim-open','record-open','claim-close','record-closed')
    or p_scope is null or p_scope->>'databaseRef'='nwfxvhqbjtfvoopcadff'
    or (p_action='record-open' and (p_room_sid is null or p_room_sid !~ '^RM_[A-Za-z0-9_-]{1,125}$'))
    or (p_action<>'record-open' and p_room_sid is not null) then return null; end if;
  -- Serialize against admission's existing approval FOR SHARE lock. Only a
  -- unique provider claim winner gets a mutation result; no lease expiry.
  select * into c from public.cs_gallery_runtime_approvals
    where approval_ref=p_scope->>'approvalRef' and occurrence_key=p_scope->>'occurrenceKey'
      and room_id=p_scope->>'roomId' and database_ref=p_scope->>'databaseRef'
      and deployment_id=p_scope->>'deploymentId' and site_commit=p_scope->>'siteCommit'
      and worker_version=p_scope->>'workerVersion' and agent_name=p_scope->>'agentName'
      and agent_deployment=p_scope->>'agentDeployment' for update;
  if not found then return null; end if;
  n:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  select * into l from public.cs_gallery_runtime_room_lifecycle where approval_ref=c.approval_ref for update;
  if l.claim_ref is not null then
    doors:=l.doors_at_ms; starts:=l.starts_at_ms; closes:=l.closes_at_ms;
  else
    if coalesce(c.approval->>'doorsAtMs','') !~ '^[0-9]{1,15}$'
      or coalesce(c.approval->>'startsAtMs','') !~ '^[0-9]{1,15}$'
      or coalesce(c.approval->>'closesAtMs','') !~ '^[0-9]{1,15}$' then return null; end if;
    doors:=(c.approval->>'doorsAtMs')::bigint; starts:=(c.approval->>'startsAtMs')::bigint; closes:=(c.approval->>'closesAtMs')::bigint;
  end if;
  if doors<=0 or doors>starts or starts-doors>900000 or closes-starts<>900000
    or c.occurrence_key !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
    or c.occurrence_key not like ('%-'||starts::text) or c.room_id<>('cs-gallery-close-look-'||c.occurrence_key) then return null; end if;
  closing_due:=n>=closes or c.revoked_at_ms is not null or c.valid_until_ms<=n;
  policy_ok:=exists(select 1 from public.cs_gallery_runtime_room_policy p where p.approval_ref=c.approval_ref
    and p.revoked_at_ms is null and p.verified_at_ms<=n and p.valid_until_ms>greatest(n,closes)
    and p.auto_create_enabled=false and p.explicit_dispatch_required=true);
  source_ok:=c.valid_until_ms>closes and not closing_due
    and coalesce(c.approval->>'doorsAtMs','')=doors::text and coalesce(c.approval->>'startsAtMs','')=starts::text
    and coalesce(c.approval->>'closesAtMs','')=closes::text and (select count(*) from public.cs_gallery_runtime_readbacks r
    where r.approval_ref=c.approval_ref and r.revoked_at_ms is null and r.verified_at_ms<=n and r.valid_until_ms>n)=3;
  closing_due:=closing_due or (l.claim_ref is not null and (not policy_ok or not source_ok));
  if p_action='claim-open' then
    if l.claim_ref is not null or not policy_ok or not source_ok or n<doors or n>=starts then return null; end if;
    insert into public.cs_gallery_runtime_room_lifecycle(approval_ref,claim_ref,claimed_at_ms,doors_at_ms,starts_at_ms,closes_at_ms)
      values(c.approval_ref,gen_random_uuid(),n,doors,starts,closes) returning * into l;
  elsif p_action='record-open' then
    if l.claim_ref is null or l.close_claimed_at_ms is not null or l.closed_confirmed_at_ms is not null
      or (l.provider_room_sid is not null and l.provider_room_sid<>p_room_sid) then return null; end if;
    update public.cs_gallery_runtime_room_lifecycle set provider_room_sid=p_room_sid where approval_ref=c.approval_ref returning * into l;
  elsif p_action='claim-close' then
    if l.claim_ref is null or l.close_claimed_at_ms is not null or not closing_due
      or (l.provider_room_sid is null and n<l.claimed_at_ms+30000) then return null; end if;
    update public.cs_gallery_runtime_room_lifecycle set close_claimed_at_ms=n where approval_ref=c.approval_ref returning * into l;
  elsif p_action='record-closed' then
    if l.close_claimed_at_ms is null then return null; end if;
    update public.cs_gallery_runtime_room_lifecycle set closed_confirmed_at_ms=coalesce(closed_confirmed_at_ms,n)
      where approval_ref=c.approval_ref returning * into l;
  end if;
  return jsonb_build_object('doorsAtMs',doors,'startsAtMs',starts,'closesAtMs',closes,
    'canOpen',source_ok and policy_ok and l.claim_ref is null and n>=doors and n<starts,
    'mustClose',closing_due,'policyVerified',policy_ok,'claimRef',l.claim_ref,'roomSid',l.provider_room_sid,
    'closing',l.close_claimed_at_ms is not null,'closed',l.closed_confirmed_at_ms is not null);
end;
$lifecycle$;
revoke all on function public.cs_gallery_runtime_room_lifecycle_access(jsonb,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_gallery_runtime_room_lifecycle_access(jsonb,text,text) to service_role;

-- Keep admission and closure mutually serialized under the same approval lock.
create function public.cs_gallery_runtime_lifecycle_admission_access(p_scope jsonb,p_action text,p_account uuid,
  p_session uuid,p_jwt_exp_ms bigint,p_provider_sid text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $lifecycle_admission$
declare state jsonb;
begin
  state:=public.cs_gallery_runtime_room_lifecycle_access(p_scope,'read',null);
  if state is null or state->>'roomSid' is null or state->>'policyVerified'<>'true'
    or state->>'mustClose'<>'false' or state->>'closing'<>'false' or state->>'closed'<>'false' then return null; end if;
  return public.cs_gallery_runtime_admission_access(p_scope,p_action,p_account,p_session,p_jwt_exp_ms,p_provider_sid);
end;
$lifecycle_admission$;
revoke all on function public.cs_gallery_runtime_lifecycle_admission_access(jsonb,text,uuid,uuid,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_gallery_runtime_lifecycle_admission_access(jsonb,text,uuid,uuid,bigint,text) to service_role;
-- The bare primitive is intentionally owner-internal after this wrapper is
-- installed; service callers cannot bypass the live room and policy gate.
revoke execute on function public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text) from service_role;


-- Audience interaction boundary. No direct browser RPC, new authorization,
-- room, worker, approval, or provider mutation. The route independently
-- observes the actual room and sealed worker before passing its proof here.
-- Protected playback-eligibility observations are not hosted hearing receipts.
-- No browser role or service-role direct table access; current state is bounded
-- to the exact admission, room incarnation and confirmed worker publication.
create table public.cs_gallery_opening_audio_observations (
  approval_ref text not null,
  account_id uuid not null,
  session_id uuid not null,
  proof jsonb not null,
  observed_at_ms bigint not null,
  valid_until_ms bigint not null check(valid_until_ms>observed_at_ms and valid_until_ms<=observed_at_ms+15000),
  primary key(approval_ref,account_id),
  foreign key(approval_ref,account_id) references public.cs_gallery_runtime_admissions(approval_ref,account_id)
);
alter table public.cs_gallery_opening_audio_observations enable row level security;
revoke all on table public.cs_gallery_opening_audio_observations from public,anon,authenticated,service_role;


create function public.cs_gallery_runtime_interaction_access(p_scope jsonb,p_action text,p_account uuid,
  p_session uuid,p_jwt_exp_ms bigint,p_proof jsonb,p_input jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $interaction$
declare state jsonb; a public.cs_gallery_runtime_admissions%rowtype;
  w public.cs_gallery_worker_startups%rowtype; n bigint; elapsed bigint; o text; result text;
  guest_sha text; moderator_sha text; q text; proof jsonb;
begin
  if p_action is null or p_action not in ('context','state','vote','question','handoff-read','handoff-ack','audio-ready') then return null; end if;
  -- Approval/lifecycle lock also serializes revocation and close claims.
  state:=public.cs_gallery_runtime_room_lifecycle_access(p_scope,'read',null);
  if state is null or state->>'roomSid' is null or state->>'policyVerified' is distinct from 'true'
    or state->>'mustClose' is distinct from 'false' or state->>'closing' is distinct from 'false'
    or state->>'closed' is distinct from 'false' then return null; end if;
  if public.cs_gallery_runtime_admission_access(p_scope,'read',p_account,p_session,p_jwt_exp_ms,null) is null then return null; end if;
  select * into a from public.cs_gallery_runtime_admissions where approval_ref=p_scope->>'approvalRef'
    and account_id=p_account and session_id=p_session and revoked_at_ms is null for update;
  if not found then return null; end if;
  o:=p_scope->>'occurrenceKey';
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=o and provider_receipt_id is not null for update;
  if not found then return null; end if;
  select * into w from public.cs_gallery_worker_startups where occurrence_key=o and track_confirmed_at_ms is not null
    and published_permit_at_ms is not null and provider_receipt_id=(select provider_receipt_id from public.cs_gallery_voice_dispatches where occurrence_key=o);
  if not found then return null; end if;
  n:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  elapsed:=n-(state->>'startsAtMs')::bigint;
  if elapsed<0 or n>=(state->>'closesAtMs')::bigint or n>=p_jwt_exp_ms or a.provider_sid is null
    or a.session_verified_at_ms is null or a.session_verified_at_ms>n
    or a.session_verified_until_ms is null or a.session_verified_until_ms<=n or a.token_claimed_at_ms is null
    or a.token_claimed_at_ms>a.session_verified_at_ms then return null; end if;
  if not exists(select 1 from auth.sessions s join auth.users u on u.id=s.user_id where s.id=p_session and s.user_id=p_account
    and (s.not_after is null or s.not_after>clock_timestamp()) and (u.banned_until is null or u.banned_until<=clock_timestamp())) then return null; end if;
  proof:=jsonb_build_object('identity',a.provider_identity,'sid',a.provider_sid,'role',a.role,
    'roomSid',state->>'roomSid','receiptId',w.provider_receipt_id,'startupRef',w.startup_ref,
    'bindingSha256',w.binding_sha256,'participantSidSha256',w.participant_sid_sha256,'trackSidSha256',w.track_sid_sha256);
  if p_action='context' then return proof; end if;
  if p_proof is distinct from proof then return null; end if;
  if p_action='state' then return jsonb_build_object('role',a.role,
    'round',case when a.role='guest' and elapsed<120000 then 'first' when a.role='guest' and elapsed>=360000 and elapsed<600000 then 'second' else null end,
    'questionOpen',a.role='guest' and elapsed<540000,'handoffOpen',a.role='moderator' and elapsed>=600000,
    'elapsedMs',elapsed,'audioValidForMs',least(25000,a.session_verified_until_ms-n,p_jwt_exp_ms-n,900000-elapsed),
    'validForMs',least(25000,a.session_verified_until_ms-n,p_jwt_exp_ms-n,
      case when elapsed<120000 then 120000-elapsed when elapsed<360000 then 360000-elapsed
        when elapsed<540000 then 540000-elapsed when elapsed<600000 then 600000-elapsed
        when elapsed<840000 then 840000-elapsed else 900000-elapsed end)); end if;
  if p_action='audio-ready' then
    if a.role<>'guest' or elapsed>=120000 or p_input->>'participantSha256' is distinct from w.participant_sid_sha256
      or p_input->>'trackSha256' is distinct from w.track_sid_sha256 then return null; end if;
    insert into public.cs_gallery_opening_audio_observations(approval_ref,account_id,session_id,proof,observed_at_ms,valid_until_ms)
      values(a.approval_ref,a.account_id,a.session_id,proof,n,least(n+15000,a.session_verified_until_ms,p_jwt_exp_ms,(state->>'startsAtMs')::bigint+120000))
      on conflict (approval_ref,account_id) do update set session_id=excluded.session_id,proof=excluded.proof,
        observed_at_ms=excluded.observed_at_ms,valid_until_ms=excluded.valid_until_ms;
    return jsonb_build_object('status','observed');
  end if;
  if p_action='vote' and a.role='guest' then
    result:=public.cs_record_gallery_close_look_ballot(o,p_account,p_input->>'round',p_input->>'choice');
  elsif p_action='question' and a.role='guest' then
    q:=p_input->>'text';
    guest_sha:=encode(sha256(convert_to(to_json(p_account::text)::text,'UTF8')),'hex');
    result:=public.cs_record_gallery_question_submission(o,w.provider_receipt_id,w.binding_sha256,w.startup_ref,
      w.participant_sid_sha256,w.track_sid_sha256,guest_sha,q,encode(sha256(convert_to(q,'UTF8')),'hex'));
  elsif p_action in ('handoff-read','handoff-ack') and a.role='moderator' then
    moderator_sha:=encode(sha256(convert_to('['||to_json(p_account::text)::text||','||to_json(p_session::text)::text||']','UTF8')),'hex');
    if p_action='handoff-read' then return public.cs_read_gallery_private_question_handoffs(o,w.provider_receipt_id,w.binding_sha256,
      w.startup_ref,w.participant_sid_sha256,w.track_sid_sha256,moderator_sha); end if;
    if coalesce(p_input->>'ref','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' or coalesce(p_input->>'sha','') !~ '^[0-9a-f]{64}$' then return null; end if;
    result:=public.cs_acknowledge_gallery_private_question_handoff(o,w.provider_receipt_id,w.binding_sha256,w.startup_ref,
      w.participant_sid_sha256,w.track_sid_sha256,moderator_sha,(p_input->>'ref')::uuid,p_input->>'sha');
  else return null; end if;
  return case when result is null then null else jsonb_build_object('status',result) end;
end;
$interaction$;
revoke all on function public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb) to service_role;

-- Read-only, exact-scope reconciliation after a durable room closure. Counts
-- describe ledger rows, never human attendance, audible playback or acceptance.
create function public.cs_read_gallery_closed_ledger_evidence(p_scope jsonb)
returns jsonb language sql stable security definer set search_path=pg_catalog as $closed_evidence$
  with closed as (
    select c.occurrence_key,l.*,least(l.closes_at_ms,l.close_claimed_at_ms) as cutoff
    from public.cs_gallery_runtime_approvals c join public.cs_gallery_runtime_room_lifecycle l using(approval_ref)
    where c.approval_ref=p_scope->>'approvalRef' and c.occurrence_key=p_scope->>'occurrenceKey'
      and c.room_id=p_scope->>'roomId' and c.database_ref=p_scope->>'databaseRef'
      and c.database_ref<>'nwfxvhqbjtfvoopcadff' and c.deployment_id=p_scope->>'deploymentId'
      and c.site_commit=p_scope->>'siteCommit' and c.worker_version=p_scope->>'workerVersion'
      and c.agent_name=p_scope->>'agentName' and c.agent_deployment=p_scope->>'agentDeployment'
      and l.closed_confirmed_at_ms is not null and l.close_claimed_at_ms is not null
      and l.closed_confirmed_at_ms>=l.close_claimed_at_ms
  )
  select jsonb_build_object('kind','closed-ledger-observation-v1',
    'closeClaimedAtMs',l.close_claimed_at_ms,'closeConfirmedAtMs',l.closed_confirmed_at_ms,
    'roomRecorded',l.provider_room_sid is not null,
    'dispatchRecorded',d.provider_receipt_id is not null,
    'trackRecorded',exists(select 1 from public.cs_gallery_worker_startups w
      where w.occurrence_key=l.occurrence_key and w.provider_receipt_id=d.provider_receipt_id
      and w.track_confirmed_at_ms>=l.starts_at_ms and w.track_confirmed_at_ms<l.cutoff),
    'firstBallots',(select count(*) from public.cs_gallery_close_look_ballots b
      where b.occurrence_key=l.occurrence_key and b.round='first' and b.accepted_at_ms>=l.starts_at_ms and b.accepted_at_ms<least(l.cutoff,l.starts_at_ms+120000)),
    'secondBallots',(select count(*) from public.cs_gallery_close_look_ballots b
      where b.occurrence_key=l.occurrence_key and b.round='second' and b.accepted_at_ms>=l.starts_at_ms+360000 and b.accepted_at_ms<least(l.cutoff,l.starts_at_ms+600000)),
    'tallySealed',exists(select 1 from public.cs_gallery_close_look_ballot_seals b
      where b.occurrence_key=l.occurrence_key and b.sealed_at_ms>=l.starts_at_ms+600000 and b.sealed_at_ms<l.cutoff),
    'questionsRecorded',(select count(*) from public.cs_gallery_question_inbox q
      where q.occurrence_key=l.occurrence_key and q.accepted_at_ms>=l.starts_at_ms and q.accepted_at_ms<least(l.cutoff,l.starts_at_ms+540000)),
    'handoffsQueued',(select count(*) from public.cs_gallery_question_private_handoffs h
      where h.occurrence_key=l.occurrence_key and h.queued_at_ms>=l.starts_at_ms+600000 and h.queued_at_ms<l.cutoff),
    'handoffsAcknowledged',(select count(*) from public.cs_gallery_question_private_handoffs h
      where h.occurrence_key=l.occurrence_key and h.queued_at_ms>=l.starts_at_ms+600000 and h.queued_at_ms<l.cutoff
        and h.acknowledged_at_ms<l.cutoff),
    'speechPermitsConsumed',coalesce((select jsonb_agg(s.cue order by s.cue) from public.cs_gallery_close_look_speech_claims s
      where s.occurrence_key=l.occurrence_key and s.provider_receipt_id=d.provider_receipt_id
      and s.consumed_at_ms>=l.starts_at_ms and s.consumed_at_ms<l.cutoff),'[]'::jsonb),
    'hostedPlaybackVerified',false)
  from closed l left join public.cs_gallery_voice_dispatches d using(occurrence_key);
$closed_evidence$;
revoke all on function public.cs_read_gallery_closed_ledger_evidence(jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cs_read_gallery_closed_ledger_evidence(jsonb) to service_role;

-- First-look has exactly one service-role entry point. Keep the existing track-
-- bound implementation owner-only so direct worker RPCs cannot bypass the
-- lifecycle, independent audio observations, or accountable moderator gate.
alter function public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text) rename to cs_claim_gallery_worker_speech_private;
alter function public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text) rename to cs_consume_gallery_worker_speech_private;
revoke all on function public.cs_claim_gallery_worker_speech_private(text,text,text,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
revoke all on function public.cs_consume_gallery_worker_speech_private(text,text,text,uuid,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;

create function public.cs_claim_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $outside_opening$
begin
  if p_cue is null or p_cue='first-look' then return null; end if;
  -- A confirmed track alone cannot start narration after a missed opening.
  -- Serialize the immutable consumed-opening proof with this occurrence.
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found or not exists(select 1 from public.cs_gallery_close_look_speech_claims
    where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id and cue='first-look'
      and consumed_at_ms is not null) then return null; end if;
  return public.cs_claim_gallery_worker_speech_private(p_occurrence_key,p_receipt_id,p_cue,p_speech_sha256,p_question_ref,p_question_sha256,p_startup_ref,p_binding_sha256,p_participant_sid_sha256,p_track_sid_sha256);
end;
$outside_opening$;
revoke all on function public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text) to service_role;

create function public.cs_consume_gallery_worker_speech(p_occurrence_key text,p_receipt_id text,p_cue text,p_claim_ref uuid,p_speech_sha256 text,
  p_question_ref uuid,p_question_sha256 text,p_startup_ref uuid,p_binding_sha256 text,p_participant_sid_sha256 text,p_track_sid_sha256 text)
returns boolean language plpgsql security definer set search_path=pg_catalog as $outside_opening_consume$
begin
  if p_cue is null or p_cue='first-look' then return false; end if;
  -- A confirmed track alone cannot start narration after a missed opening.
  -- Serialize the immutable consumed-opening proof with this occurrence.
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id for update;
  if not found or not exists(select 1 from public.cs_gallery_close_look_speech_claims
    where occurrence_key=p_occurrence_key and provider_receipt_id=p_receipt_id and cue='first-look'
      and consumed_at_ms is not null) then return false; end if;
  return public.cs_consume_gallery_worker_speech_private(p_occurrence_key,p_receipt_id,p_cue,p_claim_ref,p_speech_sha256,p_question_ref,p_question_sha256,p_startup_ref,p_binding_sha256,p_participant_sid_sha256,p_track_sid_sha256);
end;
$outside_opening_consume$;
revoke all on function public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text) to service_role;

-- Insert this function after the interaction and startup definitions. The
-- lifecycle lock serializes the actual check and first-look reserve/consume
-- with fresh observations, revocation and closure in one transaction.
create function public.cs_gallery_runtime_opening_speech(p_scope jsonb,p_action text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $opening$
declare state jsonb; n bigint; a text; o text; receipt text; binding text; startup uuid; participant text; track text;
  ready_count integer; moderator_count integer; moderator_matches boolean; control jsonb;
begin
  if p_action is null or p_action not in ('read','reserve','consume') or p_args is null then return null; end if;
  state:=public.cs_gallery_runtime_room_lifecycle_access(p_scope,'read',null);
  if state is null or state->>'roomSid' is null or state->>'policyVerified' is distinct from 'true'
    or state->>'mustClose' is distinct from 'false' or state->>'closing' is distinct from 'false'
    or state->>'closed' is distinct from 'false' then return null; end if;
  a:=p_scope->>'approvalRef'; o:=p_scope->>'occurrenceKey'; receipt:=p_args->>'p_receipt_id'; binding:=p_args->>'p_binding_sha256';
  startup:=(p_args->>'p_startup_ref')::uuid; participant:=p_args->>'p_participant_sid_sha256'; track:=p_args->>'p_track_sid_sha256';
  perform 1 from public.cs_gallery_voice_dispatches where occurrence_key=o and provider_receipt_id=receipt for update;
  if not found then return null; end if;
  -- Hold the admitted identities and their actual Auth rows through the
  -- reserve/consume. A provider snapshot cannot grandfather a moderator
  -- revoked while the request was crossing the server/database boundary.
  perform 1 from public.cs_gallery_runtime_admissions g
    join auth.sessions s on s.id=g.session_id and s.user_id=g.account_id
    join auth.users u on u.id=g.account_id
    where g.approval_ref=a order by g.account_id for share of g,s,u;
  select approval into control from public.cs_gallery_runtime_approvals where approval_ref=a;
  n:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if p_args->>'p_occurrence_key' is distinct from o or n<(state->>'startsAtMs')::bigint
    or n>=(state->>'startsAtMs')::bigint+120000 or (p_action<>'read' and p_args->>'p_cue' is distinct from 'first-look')
    or not coalesce(public.cs_gallery_worker_has_track(o,receipt,binding,startup,participant,track),false) then return null; end if;
  select count(*) into ready_count from public.cs_gallery_opening_audio_observations b
    join public.cs_gallery_runtime_admissions g on g.approval_ref=b.approval_ref and g.account_id=b.account_id and g.session_id=b.session_id
    join auth.sessions s on s.id=g.session_id and s.user_id=g.account_id
    join auth.users u on u.id=g.account_id
    where b.approval_ref=a and g.role='guest' and g.revoked_at_ms is null and g.authorized_from_ms<=n
      and g.authorized_until_ms>(state->>'closesAtMs')::bigint and g.session_verified_at_ms<=n and g.session_verified_until_ms>n+2000
      and g.token_claimed_at_ms is not null and g.token_claimed_at_ms<=g.session_verified_at_ms
      and (s.not_after is null or s.not_after>clock_timestamp()) and (u.banned_until is null or u.banned_until<=clock_timestamp())
      and b.observed_at_ms<=n and b.valid_until_ms>n+2000 and b.proof->>'role'='guest'
      and b.proof->>'sid'=g.provider_sid and b.proof->>'identity'=g.provider_identity and b.proof->>'roomSid'=state->>'roomSid'
      and b.proof->>'receiptId'=receipt and b.proof->>'startupRef'=startup::text and b.proof->>'bindingSha256'=binding
      and b.proof->>'participantSidSha256'=participant and b.proof->>'trackSidSha256'=track;
  -- Independently require exactly one current, accountable moderator in
  -- the same approval. If the unattended policy is selected, bind the
  -- moderator to the approved account AND session digest, not just a role.
  select count(*),coalesce(bool_and(case when control ? 'unattendedQuestionPolicy' or control ? 'unattendedModeratorSha256'
    then control->>'unattendedQuestionPolicy'='canonical-facts-v1' and control->>'unattendedModeratorSha256'=
      encode(sha256(convert_to('['||to_json(g.account_id::text)::text||','||to_json(g.session_id::text)::text||']','UTF8')),'hex')
    else true end),false) into moderator_count,moderator_matches
    from public.cs_gallery_runtime_admissions g
    join auth.sessions s on s.id=g.session_id and s.user_id=g.account_id
    join auth.users u on u.id=g.account_id
    where g.approval_ref=a and g.role='moderator' and g.revoked_at_ms is null
      and g.provider_sid ~ '^PA_[A-Za-z0-9_-]{1,125}$' and g.authorized_from_ms<=(state->>'doorsAtMs')::bigint
      and g.authorized_until_ms>(state->>'closesAtMs')::bigint and g.session_verified_at_ms<=n and g.session_verified_until_ms>n+2000
      and g.token_claimed_at_ms is not null and g.token_claimed_at_ms<=g.session_verified_at_ms
      and (s.not_after is null or s.not_after>clock_timestamp()+interval '2 seconds') and (u.banned_until is null or u.banned_until<=clock_timestamp());
  if p_action='read' then return to_jsonb(ready_count=2 and moderator_count=1 and moderator_matches); end if;
  if ready_count<>2 or moderator_count<>1 or not moderator_matches then return null; end if;
  if p_action='reserve' then return public.cs_claim_gallery_worker_speech_private(o,receipt,'first-look',p_args->>'p_speech_sha256',
    null,null,startup,binding,participant,track); end if;
  return to_jsonb(public.cs_consume_gallery_worker_speech_private(o,receipt,'first-look',(p_args->>'p_claim_ref')::uuid,
    p_args->>'p_speech_sha256',null,null,startup,binding,participant,track));
end;
$opening$;
revoke all on function public.cs_gallery_runtime_opening_speech(jsonb,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cs_gallery_runtime_opening_speech(jsonb,text,jsonb) to service_role;
