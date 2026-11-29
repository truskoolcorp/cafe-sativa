-- Draft: service-managed, explicit host participation. No inferred participation
-- from a room, presenter display name or human host_user_ids.
create table public.host_event_assignments (
  event_id uuid not null references public.events(id) on delete cascade,
  host text not null check (host ~ '^[a-z][a-z0-9-]{0,63}$'),
  role text not null check (role in ('performing','involved')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  check (isfinite(starts_at) and isfinite(ends_at) and ends_at > starts_at),
  primary key (event_id, host, role, starts_at)
);
create index host_event_assignments_lookup on public.host_event_assignments(host, ends_at, starts_at);
alter table public.host_event_assignments enable row level security;
revoke all on public.host_event_assignments from public, anon, authenticated;
grant select, insert, update, delete on public.host_event_assignments to service_role;
-- No guest access. No automatic event/ticket changes or historical event backfill.
-- Canceled/completed events are excluded by the server's inner join.
