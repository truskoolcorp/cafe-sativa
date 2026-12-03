-- No pilot members are enrolled by this migration. Enrollment is administered
-- separately; authenticated clients cannot grant or extend access.
create table public.cs_courtyard_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enrolled_at timestamptz not null default now(),
  revoked_at timestamptz
);

alter table public.cs_courtyard_members enable row level security;
revoke all on public.cs_courtyard_members from public, anon, authenticated;
grant select (user_id) on public.cs_courtyard_members to authenticated;

create policy courtyard_active_own_membership
on public.cs_courtyard_members for select to authenticated
using (
  user_id = (select auth.uid())
  and revoked_at is null
  and coalesce((select auth.jwt() ->> 'is_anonymous'), 'false') = 'false'
);

-- A saved seat is only a private plan. No capacity, purchase, guest identity,
-- membership tier, or access entitlement is changed.
create table public.cs_courtyard_seats (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

create index courtyard_seats_event_id_idx on public.cs_courtyard_seats (event_id);

alter table public.cs_courtyard_seats enable row level security;
revoke all on public.cs_courtyard_seats from public, anon, authenticated;
grant select, delete on public.cs_courtyard_seats to authenticated;
grant insert (user_id, event_id) on public.cs_courtyard_seats to authenticated;

create policy courtyard_read_own_seats
on public.cs_courtyard_seats for select to authenticated
using (
  user_id = (select auth.uid())
  and exists (select 1 from public.cs_courtyard_members m where m.user_id = (select auth.uid()))
);

create policy courtyard_save_own_upcoming_seat
on public.cs_courtyard_seats for insert to authenticated
with check (
  user_id = (select auth.uid())
  and exists (select 1 from public.cs_courtyard_members m where m.user_id = (select auth.uid()))
  and exists (
    select 1 from public.my_events_v e
    where e.id = cs_courtyard_seats.event_id
      and e.status = 'scheduled' and e.starts_at > statement_timestamp()
  )
);

create policy courtyard_remove_own_seats
on public.cs_courtyard_seats for delete to authenticated
using (
  user_id = (select auth.uid())
  and exists (select 1 from public.cs_courtyard_members m where m.user_id = (select auth.uid()))
);
