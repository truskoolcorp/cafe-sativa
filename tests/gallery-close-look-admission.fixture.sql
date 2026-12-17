-- Disposable isolated Auth and provider fixture. Never a hosted receipt.
do $admission_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts bigint:=t+60000; closes bigint:=starts+900000;
  a text:='admission-fixture'; k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f61-'||starts; room text:='cs-gallery-close-look-'||k;
  db text:='abcdefghijklmnopqrst'; dep text:='dpl_fixture'; sha text:=repeat('a',40);
  u uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f61'; s uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f62';
  scope jsonb; result jsonb;
begin
  scope:=jsonb_build_object('approvalRef',a,'occurrenceKey',k,'roomId',room,'databaseRef',db,
    'deploymentId',dep,'siteCommit',sha,'workerVersion','worker','agentName','agent','agentDeployment','isolated');
  assert not has_function_privilege('anon','public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text)','EXECUTE');
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_admissions','INSERT');
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_admissions','UPDATE');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,db,dep,sha,'worker','agent','isolated',
    jsonb_build_object('doorsAtMs',t-1000,'startsAtMs',starts,'closesAtMs',closes),closes+60000,null);
  insert into public.cs_gallery_runtime_readbacks values
    (a,'display','display-receipt','{}',t,closes+60000,null),
    (a,'voice','voice-receipt','{}',t,closes+60000,null),
    (a,'capacity','capacity-receipt','{}',t,closes+60000,null);
  insert into auth.users values(u,null);
  insert into auth.sessions values(s,u,clock_timestamp()+interval '20 minutes');
  insert into public.cs_gallery_runtime_admissions(approval_ref,account_id,session_id,provider_identity,role,authorized_from_ms,authorized_until_ms)
    values(a,u,s,'guest-fixture','guest',t-1000,closes+60000);
  set local role service_role;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,s,t+600000,null) is null;
  reset role;
  insert into public.cs_gallery_runtime_room_policy values(a,'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',t,closes+60000,null);
  set local role service_role;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-open',null)->>'claimRef' is not null;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,s,t+600000,null) is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-open','RM_fixture')->>'roomSid'='RM_fixture';
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'read',u,s,t+600000,null)->>'identity'='guest-fixture';
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'confirm',u,s,t+600000,'PA_fixture') is null;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope||'{"deploymentId":"wrong"}','claim',u,s,t+600000,null) is null;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,u,t+600000,null) is null;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,s,t-1,null) is null;
  result:=public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,s,t+600000,null);
  assert (result->>'expiresAtMs')::bigint-(result->>'claimedAtMs')::bigint=90000;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'claim',u,s,t+600000,null) is null;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'confirm',u,s,t+600000,'bad') is null;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'confirm',u,s,t+600000,'PA_fixture')->>'identity'='guest-fixture';
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'->0->>'providerSid'='PA_fixture';
  reset role;
  update public.cs_gallery_runtime_admissions set session_verified_at_ms=t-2000,session_verified_until_ms=t-1000 where approval_ref=a;
  set local role service_role;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'confirm',u,s,t+600000,'PA_fixture')->>'identity'='guest-fixture';
  reset role;
  update auth.users set banned_until=clock_timestamp()+interval '1 minute' where id=u;
  set local role service_role;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'confirm',u,s,t+600000,'PA_fixture') is null;
  reset role;
  update auth.users set banned_until=null where id=u;
  update public.cs_gallery_runtime_admissions set revoked_at_ms=t where approval_ref=a;
  set local role service_role;
  assert public.cs_gallery_runtime_lifecycle_admission_access(scope,'read',u,s,t+600000,null) is null;
  assert public.cs_read_gallery_protected_runtime(a,k,room,db,dep,sha,'worker','agent','isolated')->'admissions'='[]'::jsonb;
  reset role;
end;
$admission_test$;
