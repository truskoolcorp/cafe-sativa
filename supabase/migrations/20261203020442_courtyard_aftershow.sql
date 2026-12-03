-- No discussion or moderator is created by the migration.
create table public.cs_courtyard_discussions (
  event_id uuid primary key references public.events(id) on delete cascade,
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at > opens_at)
);

create table public.cs_courtyard_moderators (
  event_id uuid not null references public.cs_courtyard_discussions(event_id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  primary key (event_id, user_id)
);

create table public.cs_courtyard_blocks (
  blocker_id uuid not null references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table public.cs_courtyard_notes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.cs_courtyard_discussions(event_id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 600),
  state text not null default 'pending' check (state in ('pending','visible','hidden','withdrawn')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  unique (event_id, author_id),
  unique (id, event_id)
);

create table public.cs_courtyard_note_reports (
  post_id uuid not null,
  event_id uuid not null,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('spam','harassment','privacy','other')),
  created_at timestamptz not null default now(),
  reviewed boolean not null default false,
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id) on delete set null,
  primary key (post_id, reporter_id),
  foreign key (post_id, event_id) references public.cs_courtyard_notes(id, event_id) on delete cascade
);
create index courtyard_reports_queue_idx on public.cs_courtyard_note_reports (event_id, created_at) where not reviewed;
create index courtyard_notes_timeline_idx on public.cs_courtyard_notes (event_id, created_at desc);

alter table public.cs_courtyard_discussions enable row level security;
alter table public.cs_courtyard_moderators enable row level security;
alter table public.cs_courtyard_blocks enable row level security;
alter table public.cs_courtyard_notes enable row level security;
alter table public.cs_courtyard_note_reports enable row level security;
revoke all on public.cs_courtyard_discussions, public.cs_courtyard_moderators, public.cs_courtyard_blocks,
  public.cs_courtyard_notes, public.cs_courtyard_note_reports from public, anon, authenticated;
grant select on public.cs_courtyard_discussions, public.cs_courtyard_moderators to authenticated;
grant select, delete on public.cs_courtyard_blocks to authenticated;
grant insert (blocker_id, blocked_id) on public.cs_courtyard_blocks to authenticated;
grant select on public.cs_courtyard_notes to authenticated;
grant insert (event_id, author_id, body), update (state) on public.cs_courtyard_notes to authenticated;
grant select (post_id, event_id, reason, created_at, reviewed, reviewed_at, reviewed_by)
  on public.cs_courtyard_note_reports to authenticated;
grant insert (post_id, event_id, reporter_id, reason), update (reviewed) on public.cs_courtyard_note_reports to authenticated;

-- This schema is not exposed via PostgREST. The one definer helper can
-- only compare the current viewer's relationship with a candidate author.
-- Reverse block rows must never become readable to the blocked party.
create schema courtyard_internal;
revoke all on schema courtyard_internal from public, anon, authenticated;
create function courtyard_internal.is_mutually_blocked(other_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cs_courtyard_blocks b
    where (b.blocker_id = (select auth.uid()) and b.blocked_id = other_id)
       or (b.blocked_id = (select auth.uid()) and b.blocker_id = other_id)
  )
$$;
revoke all on function courtyard_internal.is_mutually_blocked(uuid) from public, anon, authenticated;
grant execute on function courtyard_internal.is_mutually_blocked(uuid) to authenticated;

create policy courtyard_opened_discussions on public.cs_courtyard_discussions
for select to authenticated using (
  exists (select 1 from public.cs_courtyard_members)
  and opens_at <= statement_timestamp()
  and exists (select 1 from public.my_events_v e where e.id = cs_courtyard_discussions.event_id
    and e.ends_at <= cs_courtyard_discussions.opens_at
    and e.status in ('scheduled', 'ended', 'completed'))
);

create policy courtyard_own_live_moderator_grant on public.cs_courtyard_moderators
for select to authenticated using (
  user_id = (select auth.uid()) and expires_at > statement_timestamp()
  and exists (select 1 from public.cs_courtyard_discussions d where d.event_id = cs_courtyard_moderators.event_id)
);

create policy courtyard_own_blocks on public.cs_courtyard_blocks for select to authenticated using (
  blocker_id = (select auth.uid()) and exists (select 1 from public.cs_courtyard_members)
);
create policy courtyard_block_an_author on public.cs_courtyard_blocks for insert to authenticated with check (
  blocker_id = (select auth.uid()) and blocked_id <> blocker_id
  and exists (select 1 from public.cs_courtyard_notes n where n.author_id = blocked_id and n.state = 'visible')
);
create policy courtyard_unblock_own on public.cs_courtyard_blocks for delete to authenticated using (
  blocker_id = (select auth.uid()) and exists (select 1 from public.cs_courtyard_members)
);

create policy courtyard_read_notes on public.cs_courtyard_notes for select to authenticated using (
  exists (select 1 from public.cs_courtyard_discussions d where d.event_id = cs_courtyard_notes.event_id)
  and (author_id = (select auth.uid())
    or (state = 'visible' and not courtyard_internal.is_mutually_blocked(author_id))
    or exists (select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_notes.event_id))
);
create policy courtyard_submit_note on public.cs_courtyard_notes for insert to authenticated with check (
  author_id = (select auth.uid()) and state = 'pending'
  and exists (select 1 from public.cs_courtyard_discussions d where d.event_id = cs_courtyard_notes.event_id
    and d.closes_at > statement_timestamp())
);
create policy courtyard_change_note_state on public.cs_courtyard_notes for update to authenticated
using (
  exists (select 1 from public.cs_courtyard_discussions d where d.event_id = cs_courtyard_notes.event_id)
  and (author_id = (select auth.uid())
    or exists (select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_notes.event_id))
)
with check (
  exists (select 1 from public.cs_courtyard_discussions d where d.event_id = cs_courtyard_notes.event_id)
  and ((author_id = (select auth.uid()) and state = 'withdrawn')
    or (author_id <> (select auth.uid()) and state in ('visible','hidden')
      and exists (select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_notes.event_id)))
);

create function courtyard_internal.audit_note_state()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null or not (
    (old.state in ('pending','visible') and new.state = 'withdrawn' and old.author_id = auth.uid())
    or (old.state = 'pending' and new.state = 'visible' and old.author_id <> auth.uid())
    or (old.state in ('pending','visible') and new.state = 'hidden' and old.author_id <> auth.uid())
  ) then raise exception 'Invalid Courtyard note decision'; end if;
  new.decided_at := statement_timestamp();
  new.decided_by := auth.uid();
  return new;
end
$$;
revoke all on function courtyard_internal.audit_note_state() from public, anon, authenticated;
create trigger courtyard_audit_note_state before update of state on public.cs_courtyard_notes
for each row execute function courtyard_internal.audit_note_state();

create policy courtyard_report_visible_note on public.cs_courtyard_note_reports for insert to authenticated with check (
  reporter_id = (select auth.uid()) and not reviewed
  and exists (select 1 from public.cs_courtyard_notes n where n.id = post_id
    and n.event_id = cs_courtyard_note_reports.event_id and n.author_id <> (select auth.uid())
    and n.state = 'visible' and not courtyard_internal.is_mutually_blocked(n.author_id))
);
create policy courtyard_scoped_report_queue on public.cs_courtyard_note_reports for select to authenticated using (
  exists (select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_note_reports.event_id)
);
create policy courtyard_review_report on public.cs_courtyard_note_reports for update to authenticated
using (not reviewed and exists (
  select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_note_reports.event_id
))
with check (reviewed and exists (
  select 1 from public.cs_courtyard_moderators m where m.event_id = cs_courtyard_note_reports.event_id
));
create function courtyard_internal.audit_report_review()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.reviewed_at := statement_timestamp();
  new.reviewed_by := auth.uid();
  return new;
end
$$;
revoke all on function courtyard_internal.audit_report_review() from public, anon, authenticated;
create trigger courtyard_audit_report_review before update of reviewed on public.cs_courtyard_note_reports
for each row execute function courtyard_internal.audit_report_review();
