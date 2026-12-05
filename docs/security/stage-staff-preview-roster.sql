-- Run only after all Stage preview catalog checks pass, in the same isolated database.
-- A rehearsal needs two attendee-only accounts and a separate scoped moderator.
-- Compare the output timestamps with the approved preview deployment before use.
select s.starts_at, s.ends_at,
  case
    when s.starts_at is null then 'missing'
    when pg_catalog.statement_timestamp() >= s.ends_at + interval '15 minutes' then 'closed'
    when pg_catalog.statement_timestamp() < s.starts_at - interval '15 minutes' then 'before_doors'
    else 'open'
  end as slot_state,
  count(distinct i.user_id) filter (where i.can_draft is false) as attendee_only_accounts_covering_slot,
  count(distinct i.user_id) filter (where i.can_draft is true) as scoped_moderators_covering_slot
from (values (true)) as expected(singleton)
left join stage_staff_preview.rehearsal_slot s on s.singleton = expected.singleton
left join public.stage_rehearsal_invites i on i.expires_at >= s.ends_at + interval '15 minutes'
  and i.expires_at > pg_catalog.statement_timestamp()
group by s.starts_at, s.ends_at;
