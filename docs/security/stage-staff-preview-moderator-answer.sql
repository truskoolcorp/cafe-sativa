-- Only for the authorized isolated Stage staff preview database.
-- Install after stage-staff-preview-answers.sql. No production migration.
begin;
create or replace function public.save_stage_staff_preview_moderator_answer(
  p_question uuid, p_actor uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_answer text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  room constant uuid := '5cafe000-0000-4000-8000-000000000001';
  doors timestamptz;
  closes timestamptz;
  recipient uuid;
  asked timestamptz;
  written_at timestamptz;
begin
  if p_answer is null or pg_catalog.length(pg_catalog.btrim(p_answer)) not between 1 and 600 then return false; end if;
  select s.starts_at - interval '15 minutes', s.ends_at + interval '15 minutes' into doors, closes
    from stage_staff_preview.rehearsal_slot s
    where s.singleton and s.starts_at = p_starts_at and s.ends_at = p_ends_at;
  written_at := pg_catalog.clock_timestamp();
  if not found or written_at < doors or written_at >= closes then return false; end if;
  if not exists (select 1 from public.stage_rehearsal_invites i
    where i.user_id = p_actor and i.can_draft is true and i.expires_at >= closes) then return false; end if;
  select q.attendee_id, q.created_at into recipient, asked
    from public.stage_host_questions q
    where q.id = p_question and q.room_id = room and q.answer is null and q.created_at >= doors
      and q.created_at < closes for update;
  if not found then return false; end if;

  -- Check again after any wait for the question lock; a stale request must
  -- not write into a closed slot or on authority of a changed roster.
  written_at := pg_catalog.clock_timestamp();
  if written_at < asked or written_at >= closes then return false; end if;
  update public.stage_host_questions q
    set answer = p_answer, answer_source = 'moderator', resolved_by = p_actor
    where q.id = p_question and q.room_id = room and q.answer is null
      and exists (select 1 from stage_staff_preview.rehearsal_slot s
        where s.singleton and s.starts_at = p_starts_at and s.ends_at = p_ends_at)
      and exists (select 1 from public.stage_rehearsal_invites i
        where i.user_id = p_actor and i.can_draft is true and i.expires_at >= closes)
      and exists (select 1 from public.stage_rehearsal_invites i
        where i.user_id = recipient and i.expires_at >= closes);
  return found;
end;
$$;
revoke all on function public.save_stage_staff_preview_moderator_answer(uuid,uuid,timestamptz,timestamptz,text)
  from public, anon, authenticated;
grant execute on function public.save_stage_staff_preview_moderator_answer(uuid,uuid,timestamptz,timestamptz,text)
  to service_role;
commit;
