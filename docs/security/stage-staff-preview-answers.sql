-- Apply only to the authorized isolated Stage staff preview database.
-- Not a production migration. An empty binding cannot save any answer.
begin;
create schema if not exists stage_staff_preview;
revoke all on schema stage_staff_preview from public, anon, authenticated;
grant usage on schema stage_staff_preview to service_role;

create table stage_staff_preview.rehearsal_slot (
  singleton boolean primary key default true check (singleton),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (isfinite(starts_at) and isfinite(ends_at) and
    ends_at > starts_at and ends_at <= starts_at + interval '5 minutes')
);
alter table stage_staff_preview.rehearsal_slot enable row level security;
revoke all on stage_staff_preview.rehearsal_slot from public, anon, authenticated, service_role;
grant select on stage_staff_preview.rehearsal_slot to service_role;

create function public.save_stage_staff_preview_answer(
  p_question uuid, p_attendee uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_answer text, p_host text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  room constant uuid := '5cafe000-0000-4000-8000-000000000001';
  doors timestamptz;
  closes timestamptz;
  asked timestamptz;
  written_at timestamptz;
begin
  if p_host is null or p_host not in ('ahnika','laviche') or
    p_answer is null or pg_catalog.length(pg_catalog.btrim(p_answer)) not between 1 and 600 then return false; end if;
  select s.starts_at - interval '15 minutes', s.ends_at + interval '15 minutes' into doors, closes
    from stage_staff_preview.rehearsal_slot s
    where s.singleton and s.starts_at = p_starts_at and s.ends_at = p_ends_at;
  if not found then return false; end if;
  select q.created_at into asked from public.stage_host_questions q
    where q.id = p_question and q.room_id = room and q.attendee_id = p_attendee
      and q.host = p_host and q.answer is null and q.created_at >= doors
      and q.created_at < closes for update;
  if not found then return false; end if;
  if not exists (select 1 from public.stage_rehearsal_invites i
    where i.user_id = p_attendee and i.expires_at >= closes) then return false; end if;
  -- Read the database clock after the row lock. Do not carry a reply from one
  -- side of the performance to the other, even if the write was delayed.
  written_at := pg_catalog.clock_timestamp();
  if written_at < asked or written_at >= closes or (p_host = 'ahnika' and
    not (asked < p_starts_at and written_at < p_starts_at or
         asked >= p_ends_at and written_at >= p_ends_at)) then return false; end if;
  update public.stage_host_questions
    set answer = p_answer, answer_source = 'verified_host'
    where id = p_question and room_id = room and attendee_id = p_attendee and answer is null;
  return found;
end;
$$;
revoke all on function public.save_stage_staff_preview_answer(uuid,uuid,timestamptz,timestamptz,text,text)
  from public, anon, authenticated;
grant execute on function public.save_stage_staff_preview_answer(uuid,uuid,timestamptz,timestamptz,text,text)
  to service_role;
commit;
