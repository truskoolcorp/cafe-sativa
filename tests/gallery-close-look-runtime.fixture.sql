-- Disposable fixture only. Mimic the two auth columns needed by the reader;
-- no actual account, grant, session or production record is created.
create schema auth;
create table auth.users(id uuid primary key,banned_until timestamptz);
create table auth.sessions(id uuid primary key,user_id uuid not null,not_after timestamptz);
do $runtime_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  a text:='runtime-fixture'; k text:='fixture-occurrence'; room text:='fixture-room';
  db text:='abcdefghijklmnopqrst'; dep text:='dpl_fixture'; sha text:=repeat('a',40);
  u uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f51'; s uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f52';
  result jsonb;
begin
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_approvals','INSERT');
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_admissions','UPDATE');
  assert not has_table_privilege('authenticated','public.cs_gallery_runtime_readbacks','SELECT');
  assert not has_function_privilege('anon','public.cs_read_gallery_protected_runtime(text,text,text,text,text,text,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_read_gallery_protected_runtime(text,text,text,text,text,text,text,text,text)','EXECUTE');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,db,dep,sha,'worker','agent','isolated','{"approvalRef":"runtime-fixture"}',t+60000,null);
  insert into public.cs_gallery_runtime_readbacks values
    (a,'display','display-receipt','{"slug":"display"}',t,t+60000,null),
    (a,'voice','voice-receipt','{"host":"zaria"}',t,t+60000,null),
    (a,'capacity','capacity-receipt','{"reservationRef":"capacity"}',t,t+60000,null);
  insert into auth.users values(u,null);
  insert into auth.sessions values(s,u,clock_timestamp()+interval '1 minute');
  insert into public.cs_gallery_runtime_admissions values(a,u,s,'guest','sid','guest',t-1000,t+60000,t,t+60000,null);
  set local role service_role;
  result:=public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated');
  assert result->'admissions'->0->>'sessionRef'=s::text;
  assert result->'admissions'->0->>'authenticated'='true';
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,'wrong',sha,'worker','agent','isolated') is null;
  assert public.cs_read_gallery_protected_runtime(a,k,room,'nwfxvhqbjtfvoopcadff',dep,sha,'worker','agent','isolated') is null;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','production') is null;
  reset role;
  update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=s;
  set local role service_role;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  reset role;
  update auth.sessions set not_after=null where id=s;
  update public.cs_gallery_runtime_admissions set revoked_at_ms=t where approval_ref=a;
  set local role service_role;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  reset role;
  update public.cs_gallery_runtime_readbacks set revoked_at_ms=t where approval_ref=a and kind='capacity';
  set local role service_role;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated') is null;
  reset role;
end;
$runtime_test$;
