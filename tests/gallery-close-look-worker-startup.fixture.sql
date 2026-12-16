-- This fixture is run only on disposable runner PostgreSQL.
do $privileges$
begin
  assert (select relrowsecurity from pg_class where oid='public.cs_gallery_worker_startups'::regclass);
  assert not has_table_privilege('anon','public.cs_gallery_worker_startups','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('authenticated','public.cs_gallery_worker_startups','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('service_role','public.cs_gallery_worker_startups','SELECT,INSERT,UPDATE,DELETE');
  assert not has_function_privilege('anon','public.cs_claim_gallery_worker_startup(text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_claim_gallery_worker_startup(text,text,text)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_claim_gallery_worker_startup(text,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_consume_gallery_worker_startup(text,text,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_consume_gallery_worker_startup(text,text,text,uuid,text)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_consume_gallery_worker_startup(text,text,text,uuid,text)','EXECUTE');
end;
$privileges$;

do $startup$
declare
  prefix constant text := '339fc640-80d0-472a-9d92-ea2d1bcd8f88-';
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  opening text := prefix || (now_ms-10000);
  ended text := prefix || (now_ms-121000);
  future text := prefix || (now_ms+60000);
  pending text := prefix || (now_ms-11000);
  expired text := prefix || (now_ms-122000);
  binding constant text := repeat('a',64);
  sid constant text := repeat('b',64);
  startup uuid;
  expired_ref uuid;
begin
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id)
    values(opening,'fixture'),(ended,'fixture'),(future,'fixture'),(pending,null),(expired,'fixture');
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms)
    values(expired,'fixture',binding,now_ms-122000,now_ms-2000) returning startup_ref into expired_ref;
  set local role service_role;
  assert public.cs_claim_gallery_worker_startup(opening,'wrong',binding) is null;
  assert public.cs_claim_gallery_worker_startup(opening,'fixture','invalid') is null;
  assert public.cs_claim_gallery_worker_startup(ended,'fixture',binding) is null;
  assert public.cs_claim_gallery_worker_startup(future,'fixture',binding) is null;
  assert public.cs_claim_gallery_worker_startup(pending,'fixture',binding) is null;
  startup := public.cs_claim_gallery_worker_startup(opening,'fixture',binding);
  assert startup is not null;
  assert public.cs_claim_gallery_worker_startup(opening,'fixture',binding) is null;
  assert not public.cs_consume_gallery_worker_startup(opening,'wrong',binding,startup,sid);
  assert not public.cs_consume_gallery_worker_startup(opening,'fixture',repeat('c',64),startup,sid);
  assert not public.cs_consume_gallery_worker_startup(opening,'fixture',binding,gen_random_uuid(),sid);
  assert not public.cs_consume_gallery_worker_startup(opening,'fixture',binding,startup,'invalid');
  assert not public.cs_consume_gallery_worker_startup(expired,'fixture',binding,expired_ref,sid);
  assert public.cs_consume_gallery_worker_startup(opening,'fixture',binding,startup,sid);
  assert not public.cs_consume_gallery_worker_startup(opening,'fixture',binding,startup,sid);
  assert not public.cs_consume_gallery_worker_startup(opening,'fixture',binding,startup,repeat('c',64));
  reset role;
  assert (select participant_sid_sha256=sid from public.cs_gallery_worker_startups where occurrence_key=opening);
end;
$startup$;
