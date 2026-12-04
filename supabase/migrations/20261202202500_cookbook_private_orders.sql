begin;
create table public.cookbook_orders (
  id uuid primary key default gen_random_uuid(),
  buyer_id uuid not null references auth.users(id) on delete cascade,
  edition text not null check (edition ~ '^[a-z0-9][a-z0-9-]{0,62}$'),
  merchant_id text not null check (merchant_id ~ '^acct_[A-Za-z0-9]+$'),
  livemode boolean not null,
  price_cents integer not null check (price_cents between 50 and 100000),
  source text not null check (source in ('kitchen','saturday_kitchen_bar','direct')),
  pdf_sha256 text not null check (pdf_sha256 ~ '^[a-f0-9]{64}$'),
  state text not null default 'pending' check (state in ('pending','expired','paid','refunded')),
  stripe_session_id text unique,
  stripe_payment_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index cookbook_one_active_order
  on public.cookbook_orders (buyer_id, edition, merchant_id, livemode) where state <> 'expired';
alter table public.cookbook_orders enable row level security;
revoke all on public.cookbook_orders from public, anon, authenticated;
grant select,insert,update on public.cookbook_orders to service_role;
-- Provision cookbook-releases through the managed Storage API before enabling sales.
-- This migration only installs application tables, functions and an access policy.
-- This restriction also applies if a future policy broadly grants access to other buckets.
create policy cookbook_no_client_storage on storage.objects as restrictive
for all to anon,authenticated
using (bucket_id <> 'cookbook-releases')
with check (bucket_id <> 'cookbook-releases');

-- Only server-side calls made after authenticating the buyer/provider may mutate state.
create function public.cookbook_reserve(
  p_buyer uuid, p_edition text, p_merchant text, p_live boolean,
  p_price integer, p_source text, p_hash text
) returns setof public.cookbook_orders
language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.cookbook_orders(buyer_id,edition,merchant_id,livemode,price_cents,source,pdf_sha256)
    values(p_buyer,p_edition,p_merchant,p_live,p_price,p_source,p_hash)
    on conflict (buyer_id,edition,merchant_id,livemode) where state <> 'expired' do nothing;
  return query select * from public.cookbook_orders as o where o.buyer_id=p_buyer
    and o.edition=p_edition and o.merchant_id=p_merchant and o.livemode=p_live and o.state<>'expired';
end $$;

create function public.cookbook_observe(
  p_order uuid, p_merchant text, p_live boolean, p_edition text, p_buyer uuid,
  p_price integer, p_session text, p_payment text, p_action text
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare o public.cookbook_orders; next_state text;
begin
  select * into o from public.cookbook_orders where id=p_order for update;
  if not found or o.merchant_id is distinct from p_merchant or o.livemode is distinct from p_live
    or o.edition is distinct from p_edition or o.buyer_id is distinct from p_buyer
    or o.price_cents is distinct from p_price or p_action is null
    or (p_session is not null and p_session !~ (case when p_live then '^cs_live_[A-Za-z0-9]+$' else '^cs_test_[A-Za-z0-9]+$' end))
    or (p_payment is not null and p_payment !~ '^pi_[A-Za-z0-9]+$')
    or (o.stripe_session_id is not null and p_session is not null and o.stripe_session_id<>p_session)
    or (o.stripe_payment_id is not null and p_payment is not null and o.stripe_payment_id<>p_payment) then return false; end if;
  next_state := o.state;
  if p_action='bind' and p_session is not null and p_payment is null then
    null;
  elsif p_action='paid' and p_session is not null and p_payment is not null then
    if o.state='expired' then return false; end if;
    if o.state='pending' then next_state := 'paid'; end if;
  elsif p_action='refund' and p_session is null and p_payment is not null then
    if o.state='expired' then return false; end if;
    next_state := 'refunded';
  elsif p_action='expire' and p_session is not null and p_payment is null then
    if o.state='pending' then next_state := 'expired'; end if;
  else
    return false;
  end if;
  update public.cookbook_orders set state=next_state,
    stripe_session_id=coalesce(o.stripe_session_id,p_session),
    stripe_payment_id=coalesce(o.stripe_payment_id,p_payment),
    updated_at=now() where id=o.id;
  return true;
end $$;
revoke execute on function public.cookbook_reserve(uuid,text,text,boolean,integer,text,text) from public,anon,authenticated;
revoke execute on function public.cookbook_observe(uuid,text,boolean,text,uuid,integer,text,text,text) from public,anon,authenticated;
grant execute on function public.cookbook_reserve(uuid,text,text,boolean,integer,text,text) to service_role;
grant execute on function public.cookbook_observe(uuid,text,boolean,text,uuid,integer,text,text,text) to service_role;
commit;
