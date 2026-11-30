-- Draft guest-only Zaria capacity ledger. Do not apply until reviewed.
-- No account identity, membership grants, or authenticated history is used.
-- A server-signed ephemeral session ID is required by the future route.
-- Global bounds prevent cookie rotation from multiplying provider capacity.
create table public.zaria_guest_voice_rooms (
  nonce uuid primary key,
  guest_session_id uuid not null,
  -- Preserve reservations across conversation deletion so quota cannot be reset.
  -- The service RPCs recheck the live owned conversation on every operation.
  conversation_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at and expires_at <= created_at + interval '5 minutes')
);
alter table public.zaria_guest_voice_rooms enable row level security;
revoke all on public.zaria_guest_voice_rooms from public, anon, authenticated;
grant select, insert, update, delete on public.zaria_guest_voice_rooms to service_role;
create index zaria_guest_voice_rooms_recent on public.zaria_guest_voice_rooms(created_at);
create index zaria_guest_voice_rooms_session on public.zaria_guest_voice_rooms(guest_session_id,created_at);

create table public.zaria_guest_voice_turns (
  nonce uuid not null references public.zaria_guest_voice_rooms(nonce) on delete cascade,
  event_id uuid not null,
  created_at timestamptz not null default now(),
  utterance text not null check(char_length(utterance) between 1 and 1600),
  speech text check(speech is null or char_length(speech) between 1 and 600),
  primary key(nonce,event_id)
);
alter table public.zaria_guest_voice_turns enable row level security;
revoke all on public.zaria_guest_voice_turns from public, anon, authenticated;
grant select, insert, update, delete on public.zaria_guest_voice_turns to service_role;
create index zaria_guest_voice_turns_recent on public.zaria_guest_voice_turns(created_at);

-- Store only a private ephemeral owner and time; never store text in this quota ledger.
-- Reservations survive failed inference and conversation deletion.
create table public.zaria_guest_text_reservations (
  id uuid primary key default gen_random_uuid(),
  guest_session_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.zaria_guest_text_reservations enable row level security;
revoke all on public.zaria_guest_text_reservations from public, anon, authenticated;
grant select, insert, delete on public.zaria_guest_text_reservations to service_role;
create index zaria_guest_text_recent on public.zaria_guest_text_reservations(created_at);
create index zaria_guest_text_session on public.zaria_guest_text_reservations(guest_session_id,created_at);

-- Separate account-owned room and non-content budget reservations. These
-- survive conversation deletion, share the guest capacity lock, and are
-- used only behind the independently controlled authenticated release flag.
create table public.zaria_member_voice_rooms (
 nonce uuid primary key, user_id uuid not null, conversation_id uuid not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null,
 check(expires_at>created_at and expires_at<=created_at+interval '5 minutes')
);
alter table public.zaria_member_voice_rooms enable row level security;
revoke all on public.zaria_member_voice_rooms from public,anon,authenticated;
grant select,insert,delete on public.zaria_member_voice_rooms to service_role;
create index zaria_member_voice_room_recent on public.zaria_member_voice_rooms(created_at);
create index zaria_member_voice_room_user on public.zaria_member_voice_rooms(user_id,created_at);
create table public.zaria_member_voice_budget (
 nonce uuid not null, event_id uuid not null, created_at timestamptz not null default now(),
 primary key(nonce,event_id)
);
alter table public.zaria_member_voice_budget enable row level security;
revoke all on public.zaria_member_voice_budget from public,anon,authenticated;
grant select,insert,delete on public.zaria_member_voice_budget to service_role;
create index zaria_member_voice_budget_recent on public.zaria_member_voice_budget(created_at);

-- Same transaction lock as voice, with a shared rolling daily ceiling.
-- This is a conservative draft guard, not proof of provider entitlement.
create function public.reserve_zaria_guest_text_turn(p_session uuid,p_conversation uuid)
returns text language plpgsql security invoker set search_path='' as $zaria_text$
declare instant timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant := clock_timestamp();
 if p_session is null or p_conversation is null or not exists(
 select 1 from public.host_conversations where id=p_conversation and user_id is null
 and session_id::text=p_session::text and host_agent='zaria' and ended_at is null)
 then return 'forbidden'; end if;
 if (select count(*) from public.zaria_guest_text_reservations where guest_session_id=p_session and created_at>instant-interval '1 hour')>=10
 or ((select count(*) from public.zaria_guest_text_reservations where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_guest_voice_turns where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_member_voice_budget where created_at>instant-interval '24 hours'))>=24
 then return 'limited'; end if;
 insert into public.zaria_guest_text_reservations(guest_session_id,created_at) values(p_session,instant);
 return 'reserved';
end $zaria_text$;
revoke all on function public.reserve_zaria_guest_text_turn(uuid,uuid) from public, anon, authenticated;
grant execute on function public.reserve_zaria_guest_text_turn(uuid,uuid) to service_role;

-- Proposed conservative ceiling; not a provider billing entitlement.
-- Keep expired reservations for at least 24h for the rolling quota.
create function public.reserve_zaria_guest_voice_room(p_nonce uuid,p_session uuid,p_conversation uuid,p_expires timestamptz)
returns text language plpgsql security invoker set search_path='' as $$
declare instant timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant := clock_timestamp();
 if p_nonce is null or p_session is null or p_conversation is null or p_expires is null or
    p_expires <= instant or p_expires > instant + interval '5 minutes' then return 'forbidden'; end if;
 if not exists(select 1 from public.host_conversations where id=p_conversation and user_id is null
   and session_id::text=p_session::text and host_agent='zaria' and ended_at is null) then return 'forbidden'; end if;
 if exists(select 1 from public.zaria_guest_voice_rooms where nonce=p_nonce) then return 'conflict'; end if;
 if exists(select 1 from public.zaria_guest_voice_rooms where guest_session_id=p_session and expires_at>instant and revoked_at is null)
 or (select count(*) from public.zaria_guest_voice_rooms where guest_session_id=p_session and created_at>instant-interval '1 hour')>=2
 or ((select count(*) from public.zaria_guest_voice_rooms where created_at>instant-interval '1 hour')
 + (select count(*) from public.zaria_member_voice_rooms where created_at>instant-interval '1 hour'))>=6
 or ((select count(*) from public.zaria_guest_voice_rooms where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_member_voice_rooms where created_at>instant-interval '24 hours'))>=24 then return 'limited'; end if;
 insert into public.zaria_guest_voice_rooms(nonce,guest_session_id,conversation_id,created_at,expires_at)
 values(p_nonce,p_session,p_conversation,instant,p_expires);
 return 'reserved';
end $$;
revoke all on function public.reserve_zaria_guest_voice_room(uuid,uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.reserve_zaria_guest_voice_room(uuid,uuid,uuid,timestamptz) to service_role;

create function public.reserve_zaria_guest_voice_turn(p_nonce uuid,p_session uuid,p_conversation uuid,p_event uuid,p_utterance text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prior public.zaria_guest_voice_turns; instant timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant := clock_timestamp();
 if p_event is null or p_utterance is null or char_length(p_utterance) not between 1 and 1600 or
 not exists(select 1 from public.zaria_guest_voice_rooms r join public.host_conversations c on c.id=r.conversation_id
 where r.nonce=p_nonce and r.guest_session_id=p_session and r.conversation_id=p_conversation
 and r.revoked_at is null and r.expires_at>instant and c.user_id is null and c.session_id::text=p_session::text
 and c.host_agent='zaria' and c.ended_at is null) then return jsonb_build_object('status','forbidden'); end if;
 select * into prior from public.zaria_guest_voice_turns where nonce=p_nonce and event_id=p_event;
 if found then
  if prior.utterance<>p_utterance then return jsonb_build_object('status','conflict'); end if;
  if prior.speech is null then return jsonb_build_object('status','pending'); end if;
  return jsonb_build_object('status','replay','speech',prior.speech);
 end if;
 if (select count(*) from public.zaria_guest_voice_turns where nonce=p_nonce)>=4
 or ((select count(*) from public.zaria_guest_voice_turns where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_guest_text_reservations where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_member_voice_budget where created_at>instant-interval '24 hours'))>=24 then
 return jsonb_build_object('status','limited'); end if;
 insert into public.zaria_guest_voice_turns(nonce,event_id,utterance,created_at) values(p_nonce,p_event,p_utterance,instant);
 return jsonb_build_object('status','reserved');
end $$;
revoke all on function public.reserve_zaria_guest_voice_turn(uuid,uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.reserve_zaria_guest_voice_turn(uuid,uuid,uuid,uuid,text) to service_role;


-- Finalize only an existing pending reservation for a still-admitted guest.
-- A stale/expired/revoked room or a deleted conversation can never yield speech.
create function public.complete_zaria_guest_voice_turn(p_nonce uuid,p_session uuid,p_conversation uuid,p_event uuid,p_utterance text,p_speech text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare instant timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant := clock_timestamp();
 if p_speech is null or char_length(p_speech) not between 1 and 600 then return false; end if;
 update public.zaria_guest_voice_turns t set speech=p_speech
 where t.nonce=p_nonce and t.event_id=p_event and t.utterance=p_utterance and t.speech is null
 and exists(select 1 from public.zaria_guest_voice_rooms r join public.host_conversations c on c.id=r.conversation_id
 where r.nonce=p_nonce and r.guest_session_id=p_session and r.conversation_id=p_conversation
 and r.revoked_at is null and r.expires_at>instant and c.user_id is null and c.session_id::text=p_session::text
 and c.host_agent='zaria' and c.ended_at is null);
 return found;
end $$;
revoke all on function public.complete_zaria_guest_voice_turn(uuid,uuid,uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.complete_zaria_guest_voice_turn(uuid,uuid,uuid,uuid,text,text) to service_role;

-- Owner-scoped revocation preserves reservations for the rolling quota.
create function public.revoke_zaria_guest_voice_room(p_nonce uuid,p_session uuid,p_conversation uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 update public.zaria_guest_voice_rooms set revoked_at=clock_timestamp()
 where nonce=p_nonce and guest_session_id=p_session and conversation_id=p_conversation and revoked_at is null;
 return found;
end $$;
revoke all on function public.revoke_zaria_guest_voice_room(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.revoke_zaria_guest_voice_room(uuid,uuid,uuid) to service_role;

-- Public authenticated admission remains bounded by the same room and turn
-- budget as guests. This is a release guard, not a provider billing guarantee.
create function public.reserve_zaria_member_voice_room(p_nonce uuid,p_user uuid,p_conversation uuid,p_expires timestamptz)
returns text language plpgsql security invoker set search_path='' as $member_room$
declare instant timestamptz;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant:=clock_timestamp();
 if p_nonce is null or p_user is null or p_conversation is null or p_expires is null or
    p_expires<=instant or p_expires>instant+interval '5 minutes' or not exists(
    select 1 from public.host_conversations where id=p_conversation and user_id=p_user
    and host_agent='zaria' and ended_at is null) then return 'forbidden'; end if;
 if exists(select 1 from public.zaria_member_voice_rooms where nonce=p_nonce) then return 'conflict'; end if;
 if exists(select 1 from public.zaria_member_voice_rooms where user_id=p_user and expires_at>instant)
 or (select count(*) from public.zaria_member_voice_rooms where user_id=p_user and created_at>instant-interval '1 hour')>=2
 or ((select count(*) from public.zaria_guest_voice_rooms where created_at>instant-interval '1 hour')
 + (select count(*) from public.zaria_member_voice_rooms where created_at>instant-interval '1 hour'))>=6
 or ((select count(*) from public.zaria_guest_voice_rooms where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_member_voice_rooms where created_at>instant-interval '24 hours'))>=24 then return 'limited'; end if;
 insert into public.zaria_member_voice_rooms(nonce,user_id,conversation_id,created_at,expires_at)
 values(p_nonce,p_user,p_conversation,instant,p_expires);
 return 'reserved';
end $member_room$;
revoke all on function public.reserve_zaria_member_voice_room(uuid,uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.reserve_zaria_member_voice_room(uuid,uuid,uuid,timestamptz) to service_role;

create function public.reserve_zaria_member_voice_turn(p_nonce uuid,p_event uuid,p_user uuid,p_conversation uuid,p_utterance text)
returns jsonb language plpgsql security invoker set search_path='' as $member_turn$
declare instant timestamptz; result jsonb;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zaria-guest-voice-global-v1',0));
 instant:=clock_timestamp();
 if p_event is null or p_utterance is null or char_length(p_utterance) not between 1 and 1600 or not exists(
 select 1 from public.zaria_member_voice_rooms r join public.host_conversations c on c.id=r.conversation_id
 where r.nonce=p_nonce and r.user_id=p_user and r.conversation_id=p_conversation
 and r.expires_at>instant and c.user_id=p_user and c.host_agent='zaria' and c.ended_at is null)
 then return jsonb_build_object('status','forbidden'); end if;
 -- A prior reservation can replay without consuming another unit.
 if not exists(select 1 from public.zaria_member_voice_budget where nonce=p_nonce and event_id=p_event)
 and ((select count(*) from public.zaria_member_voice_budget where nonce=p_nonce)>=4
 or ((select count(*) from public.zaria_guest_voice_turns where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_guest_text_reservations where created_at>instant-interval '24 hours')
 + (select count(*) from public.zaria_member_voice_budget where created_at>instant-interval '24 hours'))>=24)
 then return jsonb_build_object('status','limited'); end if;
 result:=public.reserve_zaria_voice_turn(p_nonce,p_event,p_user,p_conversation,p_utterance);
 if result->>'status'='reserved' then
  insert into public.zaria_member_voice_budget(nonce,event_id,created_at) values(p_nonce,p_event,instant);
 end if;
 return result;
end $member_turn$;
revoke all on function public.reserve_zaria_member_voice_turn(uuid,uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_zaria_member_voice_turn(uuid,uuid,uuid,uuid,text) to service_role;
