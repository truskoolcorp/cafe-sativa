-- Keep editorial decision receipts out of public-readable published content.
-- Both records commit together, or neither does. No publication authority.
create or replace function public.cs_insert_audience_editorial_draft(
  p_site_key text, p_room text, p_title text, p_copy text,
  p_agent public.content_agent, p_planned_at timestamptz, p_decision_notes text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item_id uuid;
begin
  if p_site_key is null or p_site_key !~ '^audience-week:[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or p_room is null or p_room not in ('stage','kitchen','bar','gallery','cigar_lounge','community')
    or coalesce(btrim(p_title),'') = '' or coalesce(btrim(p_copy),'') = ''
    or p_agent is null or p_planned_at is null or coalesce(btrim(p_decision_notes),'') = '' then
    raise exception 'Invalid editorial draft' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('cs_audience_editorial_draft'));
  if exists (select 1 from public.content_items where site_key = p_site_key
    or (site_key like 'audience-week:%' and status in ('pending_approval','approved','scheduled'))
    or (site_category = p_room and (title = p_title or status in ('pending_approval','approved','scheduled')))) then
    return null;
  end if;

  insert into public.content_items (site_key, site_category, title, copy_draft, agent,
    channel, status, scheduled_at, approval_notes)
  values (p_site_key, p_room, p_title, p_copy, p_agent, 'lounge_announcement',
    'pending_approval', p_planned_at, 'Editorial accuracy and room placement review required.')
  returning id into v_item_id;

  insert into public.content_generation_log (run_type, items_created, items_failed, triggered_by, notes)
  values ('audience_decision_receipt', 1, 0, 'audience_planner',
    'Linked pending content item: ' || v_item_id::text || E'\n\n' || p_decision_notes);
  return v_item_id;
end;
$$;

revoke all on function public.cs_insert_audience_editorial_draft(text,text,text,text,public.content_agent,timestamptz,text) from public, anon, authenticated;
grant execute on function public.cs_insert_audience_editorial_draft(text,text,text,text,public.content_agent,timestamptz,text) to service_role;
