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

-- The adapter's compare-and-set protects ordinary writes. Enforce the same
-- write-once guarantee in PostgreSQL so another privileged writer cannot
-- clear a completed receipt and accidentally reclassify it as a pending hold.
create function public.cs_gallery_voice_receipt_write_once()
returns trigger
language plpgsql
set search_path = pg_catalog
as $receipt$
begin
  if old.provider_receipt_id is not null and
    new.provider_receipt_id is distinct from old.provider_receipt_id then
    raise exception 'Gallery dispatch receipt cannot be replaced or cleared'
      using errcode = '23514';
  end if;
  return new;
end;
$receipt$;

create trigger cs_gallery_voice_receipt_write_once
before update of provider_receipt_id on public.cs_gallery_voice_dispatches
for each row execute function public.cs_gallery_voice_receipt_write_once();
revoke all on function public.cs_gallery_voice_receipt_write_once()
  from public, anon, authenticated, service_role;

-- No audience policy, automatic lease expiry, deletion permission, or retry RPC.
-- A reserved row without a receipt is a reconciliation hold, not permission to retry.
