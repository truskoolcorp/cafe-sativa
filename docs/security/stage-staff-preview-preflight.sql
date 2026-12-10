-- Read-only catalog checks. Use the authorized isolated preview database, not production.
-- No application function is called, and no roster, credentials, or guest content is read.
with objects as (
  select
    pg_catalog.to_regclass('stage_staff_preview.rehearsal_slot') as slot,
    pg_catalog.to_regclass('public.stage_rehearsal_invites') as invites,
    pg_catalog.to_regclass('public.stage_host_questions') as inbox,
    pg_catalog.to_regclass('public.stage_premiere_message_reports') as reports,
    pg_catalog.to_regprocedure('public.save_stage_staff_preview_answer(uuid,uuid,timestamptz,timestamptz,text,text)') as answer,
    pg_catalog.to_regprocedure('public.save_stage_staff_preview_moderator_answer(uuid,uuid,timestamptz,timestamptz,text)') as moderator_answer,
    pg_catalog.to_regprocedure('public.stage_staff_preview_report(uuid,timestamptz,timestamptz,text,uuid)') as report
)
select
  coalesce(c.relrowsecurity, false)
    -- The private binding intentionally has RLS enabled and no row policies.
    and not exists (select 1 from pg_catalog.pg_policy p where p.polrelid = slot)
    and exists (select 1 from pg_catalog.pg_roles r where r.rolname = 'service_role' and r.rolbypassrls)
    and coalesce(pg_catalog.has_schema_privilege('service_role', c.relnamespace, 'USAGE'), false)
    and coalesce(pg_catalog.has_table_privilege('service_role', slot, 'SELECT'), false)
    -- The app server reads the approved slot; it must not be able to rewrite it.
    and not coalesce(pg_catalog.has_any_column_privilege('service_role', slot, 'INSERT, UPDATE'), true)
    and not coalesce(pg_catalog.has_table_privilege('service_role', slot, 'DELETE, TRUNCATE, TRIGGER'), true)
    and not coalesce(pg_catalog.has_schema_privilege('anon', c.relnamespace, 'USAGE'), true)
    and not coalesce(pg_catalog.has_schema_privilege('authenticated', c.relnamespace, 'USAGE'), true)
    as private_slot_readable_by_server,
  coalesce(i.relrowsecurity, false)
    and coalesce(q.relrowsecurity, false)
    and coalesce(m.relrowsecurity, false)
    -- The inbox and report ledger are server-only. No row policies are needed.
    and not exists (select 1 from pg_catalog.pg_policy p where p.polrelid in (inbox, reports))
    as rehearsal_ledgers_protected,
  coalesce(pg_catalog.has_function_privilege('service_role', answer, 'EXECUTE'), false)
    and not coalesce(pg_catalog.has_function_privilege('anon', answer, 'EXECUTE'), true)
    and not coalesce(pg_catalog.has_function_privilege('authenticated', answer, 'EXECUTE'), true)
    and coalesce(pg_catalog.has_function_privilege('service_role', moderator_answer, 'EXECUTE'), false)
    and not coalesce(pg_catalog.has_function_privilege('anon', moderator_answer, 'EXECUTE'), true)
    and not coalesce(pg_catalog.has_function_privilege('authenticated', moderator_answer, 'EXECUTE'), true)
    as answer_rpc_server_only,
  coalesce(pg_catalog.has_function_privilege('service_role', report, 'EXECUTE'), false)
    and not coalesce(pg_catalog.has_function_privilege('anon', report, 'EXECUTE'), true)
    and not coalesce(pg_catalog.has_function_privilege('authenticated', report, 'EXECUTE'), true)
    as report_rpc_server_only
from objects
left join pg_catalog.pg_class c on c.oid = slot
left join pg_catalog.pg_class i on i.oid = invites
left join pg_catalog.pg_class q on q.oid = inbox
left join pg_catalog.pg_class m on m.oid = reports;
