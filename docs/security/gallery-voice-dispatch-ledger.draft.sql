-- Review fixture only: not an automatically applied migration.
-- Validate on isolated PostgreSQL, then promote through the normal migration flow.
create table public.cs_gallery_voice_dispatches (
  occurrence_key text primary key check (
    occurrence_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}-[0-9]{1,16}$'
  ),
  reserved_at timestamptz not null default now(),
  provider_receipt_id text check (
    provider_receipt_id is null or
    (length(provider_receipt_id) between 1 and 256 and btrim(provider_receipt_id) = provider_receipt_id)
  )
);

alter table public.cs_gallery_voice_dispatches enable row level security;
revoke all on table public.cs_gallery_voice_dispatches from public, anon, authenticated, service_role;
grant select, insert (occurrence_key), update (provider_receipt_id)
  on table public.cs_gallery_voice_dispatches to service_role;

-- No audience policy, automatic lease expiry, deletion permission, or retry RPC.
-- A reserved row without a receipt is a reconciliation hold, not permission to retry.
