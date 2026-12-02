-- Run only against a disposable database emulating Supabase roles and schemas.
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
do $fixture$
declare oid uuid; again uuid; replacement uuid; other uuid;
  b constant uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  b2 constant uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  p constant integer := 1400;
  m constant text := 'acct_fixture';
  e constant text := 'test-v1';
  h constant text := repeat('a',64);
begin
  if (select public from storage.buckets where id='cookbook-releases') is distinct from false then raise exception 'private bucket required'; end if;
  if has_table_privilege('authenticated','public.cookbook_orders','SELECT') or has_table_privilege('anon','public.cookbook_orders','INSERT')
    or has_function_privilege('authenticated','public.cookbook_observe(uuid,text,boolean,text,uuid,integer,text,text,text)','EXECUTE') then
    raise exception 'direct client credentials must not have access';
  end if;
  select id into oid from public.cookbook_reserve(b,e,m,false,p,'kitchen',h);
  select id into again from public.cookbook_reserve(b,e,m,false,p,'direct',h);
  if oid is null or oid is distinct from again then raise exception 'active duplicate was not reused'; end if;
  select id into other from public.cookbook_reserve(b2,e,m,false,p,'direct',h);
  if other is null or other=oid then raise exception 'orders were not scoped to the buyer'; end if;
  if public.cookbook_observe(oid,m,false,e,b2,p,'cs_test_one','pi_one','paid')
    or public.cookbook_observe(oid,m,false,e,b,p-1,'cs_test_one','pi_one','paid')
    or public.cookbook_observe(oid,m,false,e,b,p,'cs_live_wrong','pi_one','paid') then
    raise exception 'wrong buyer, amount or mode was accepted';
  end if;
  if not public.cookbook_observe(oid,m,false,e,b,p,'cs_test_one',null,'bind') then raise exception 'bind'; end if;
  if not public.cookbook_observe(oid,m,false,e,b,p,'cs_test_one','pi_one','paid') then raise exception 'paid'; end if;
  if not public.cookbook_observe(oid,m,false,e,b,p,'cs_test_one','pi_one','paid') then raise exception 'duplicate paid evidence'; end if;
  if (select state from public.cookbook_orders where id=oid)<>'paid' then raise exception 'expected entitlement'; end if;
  if not public.cookbook_observe(oid,m,false,e,b,p,null,'pi_one','refund') then raise exception 'refund'; end if;
  if not public.cookbook_observe(oid,m,false,e,b,p,'cs_test_one','pi_one','paid') then raise exception 'late paid evidence'; end if;
  if (select state from public.cookbook_orders where id=oid)<>'refunded' then raise exception 'late event restored refunded grant'; end if;
  if not public.cookbook_observe(other,m,false,e,b2,p,'cs_test_two',null,'expire') then raise exception 'expiry'; end if;
  select id into replacement from public.cookbook_reserve(b2,e,m,false,p,'direct',h);
  if replacement is null or other=replacement then raise exception 'expired checkout was not replaced'; end if;
  if not public.cookbook_observe(replacement,m,false,e,b2,p,null,'pi_three','refund') then raise exception 'refund before paid'; end if;
  if not public.cookbook_observe(replacement,m,false,e,b2,p,'cs_test_three','pi_three','paid') then raise exception 'paid after refund'; end if;
  if (select state from public.cookbook_orders where id=replacement)<>'refunded' then raise exception 'refund-first did not remain terminal'; end if;
end
$fixture$;

-- Even a broad permissive application policy must not expose the cookbook bucket.
grant usage on schema storage to anon,authenticated;
grant select on storage.objects to anon,authenticated;
create policy fixture_allow_all on storage.objects for select to anon,authenticated using (true);
insert into storage.objects(bucket_id,name) values ('cookbook-releases','fixture.pdf'),('other-bucket','visible.txt');
set role authenticated;
do $fixture$
begin
  if exists(select from storage.objects where bucket_id='cookbook-releases')
    or not exists(select from storage.objects where bucket_id='other-bucket') then
    raise exception 'storage isolation was not applied narrowly';
  end if;
end $fixture$;
reset role;
