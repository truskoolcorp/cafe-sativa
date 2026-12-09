-- Run only after all Stage preview catalog checks pass, in the same isolated database.
-- A rehearsal needs two attendee-only accounts and a separate scoped moderator.
-- Compare the actual room UUID and timestamps with the approved preview deployment.
select r.id as room_id, s.starts_at, s.ends_at,
  case
    when r.id is null then 'missing_room'
    when s.starts_at is null then 'missing'
    when pg_catalog.statement_timestamp() >= s.ends_at + interval '15 minutes' then 'closed'
    when pg_catalog.statement_timestamp() < s.starts_at - interval '15 minutes' then 'before_doors'
    else 'open'
  end as slot_state,
  count(distinct i.user_id) filter (where i.can_draft is false) as attendee_only_accounts_covering_slot,
  count(distinct i.user_id) filter (where i.can_draft is true) as scoped_moderators_covering_slot
from (values (true)) as expected(singleton)
left join public.lounge_rooms r on r.id = '5cafe000-0000-4000-8000-000000000001'::uuid
left join stage_staff_preview.rehearsal_slot s on s.singleton = expected.singleton
left join public.stage_rehearsal_invites i on r.id is not null
  and i.expires_at >= s.ends_at + interval '15 minutes'
  and i.expires_at > pg_catalog.statement_timestamp()
group by r.id, s.starts_at, s.ends_at;
