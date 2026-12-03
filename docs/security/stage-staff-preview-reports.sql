-- Isolated preview only; requires the report ledger and preview answer setup.
begin;
create function public.stage_staff_preview_report(
  p_actor uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_action text, p_message uuid default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  room constant uuid := '5cafe000-0000-4000-8000-000000000001';
  doors timestamptz;
  closes timestamptz;
  t timestamptz;
  staff boolean;
  target public.lounge_messages%rowtype;
  outcome text;
  hidden jsonb;
  pending jsonb;
begin
  if p_action is null or p_action not in ('state','report','remove','dismiss') then return null; end if;
  select starts_at - interval '15 minutes', ends_at + interval '15 minutes' into doors, closes
    from stage_staff_preview.rehearsal_slot
    where singleton and starts_at = p_starts_at and ends_at = p_ends_at;
  if not found then return null; end if;
  t := pg_catalog.clock_timestamp();
  if t < doors or t >= closes then return null; end if;
  select can_draft is true into staff from public.stage_rehearsal_invites
    where user_id = p_actor and expires_at >= closes;
  if not found then return null; end if;
  if p_action = 'state' then
    select coalesce(jsonb_agg(distinct r.message_id), '[]'::jsonb) into hidden
      from public.stage_premiere_message_reports r join public.lounge_messages m
        on m.id = r.message_id and m.room_id = r.room_id
      where r.room_id = room and r.created_at >= doors and m.created_at >= doors
        and r.status in ('hidden_by_laviche','hidden_by_staff');
    if not staff then return jsonb_build_object('hidden', hidden); end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'content',q.content) order by q.first_report,q.id),'[]'::jsonb)
      into pending from (
        select m.id,m.content,min(r.created_at) as first_report
        from public.stage_premiere_message_reports r join public.lounge_messages m
          on m.id = r.message_id and m.room_id = r.room_id
        where r.room_id = room and r.status = 'needs_review' and r.created_at >= doors
          and m.created_at >= doors and m.deleted_at is null and not m.is_staff
        group by m.id,m.content order by first_report,m.id limit 40
      ) q;
    return jsonb_build_object('hidden',hidden,'pending',pending);
  end if;

  if p_action <> 'report' and not staff then return null; end if;
  if p_action = 'report' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stage-preview-report:' || p_actor::text,0));
  end if;
  select * into target from public.lounge_messages where id = p_message and room_id = room
    and not is_staff and deleted_at is null and created_at >= doors for update;
  if not found then return null; end if;
  t := pg_catalog.clock_timestamp();
  if t < doors or t >= closes or target.created_at > t then return null; end if;
  select can_draft is true into staff from public.stage_rehearsal_invites
    where user_id = p_actor and expires_at >= closes;
  if not found then return null; end if;
  if p_action <> 'report' then
    if not staff then return null; end if;
    update public.stage_premiere_message_reports set resolved_at = t, resolved_by = p_actor,
      status = case when p_action = 'remove' then 'hidden_by_staff' else 'dismissed' end
      where room_id = room and message_id = p_message and status = 'needs_review' and created_at >= doors;
    return to_jsonb(found);
  end if;
  if target.user_id = p_actor then return null; end if;
  select status into outcome from public.stage_premiere_message_reports
    where room_id = room and message_id = p_message and reporter_id = p_actor and created_at >= doors;
  if found then return to_jsonb(outcome); end if;
  if (select count(*) from public.stage_premiere_message_reports where room_id = room and reporter_id = p_actor
    and created_at >= greatest(doors, t - interval '1 minute')) >= 5 then return to_jsonb('rate_limited'::text); end if;
  select status into outcome from public.stage_premiere_message_reports
    where room_id = room and message_id = p_message and created_at >= doors and status <> 'needs_review'
    order by resolved_at desc limit 1;
  if not found then outcome := 'needs_review'; end if;
  if outcome = 'needs_review' and pg_catalog.btrim(target.content) ~* '^https?://[^[:space:]]+$'
    and (select count(*) from public.lounge_messages m where m.room_id = room and m.user_id = target.user_id
      and not m.is_staff and m.deleted_at is null
      and m.created_at >= greatest(doors, target.created_at - interval '90 seconds')
      and m.created_at <= least(t, target.created_at + interval '90 seconds')
      and pg_catalog.btrim(m.content) = pg_catalog.btrim(target.content)) >= 3 then
    outcome := 'hidden_by_laviche';
    update public.stage_premiere_message_reports set status = outcome, resolved_at = t
      where room_id = room and message_id = p_message and status = 'needs_review' and created_at >= doors;
  end if;
  insert into public.stage_premiere_message_reports(room_id,message_id,reporter_id,created_at,status,resolved_at)
    values (room,p_message,p_actor,t,outcome,case when outcome <> 'needs_review' then t end);
  return to_jsonb(outcome);
end;
$$;
revoke all on function public.stage_staff_preview_report(uuid,timestamptz,timestamptz,text,uuid) from public, anon, authenticated;
grant execute on function public.stage_staff_preview_report(uuid,timestamptz,timestamptz,text,uuid) to service_role;
commit;
