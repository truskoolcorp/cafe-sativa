-- Disposable runner database, no actual cloud room or authorization.
do $lifecycle_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  start_ms bigint:=t+60000; close_ms bigint:=start_ms+900000;
  a text:='lifecycle-fixture'; k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f71-'||start_ms;
  room text:='cs-gallery-close-look-'||k; db text:='abcdefghijklmnopqrst'; sha text:=repeat('a',40);
  scope jsonb; result jsonb; claim text;
begin
  scope:=jsonb_build_object('approvalRef',a,'occurrenceKey',k,'roomId',room,'databaseRef',db,
    'deploymentId','dpl_fixture','siteCommit',sha,'workerVersion','worker','agentName','agent','agentDeployment','isolated');
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_room_policy','INSERT');
  assert not has_table_privilege('service_role','public.cs_gallery_runtime_room_lifecycle','UPDATE');
  assert not has_function_privilege('authenticated','public.cs_gallery_runtime_room_lifecycle_access(jsonb,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_gallery_runtime_lifecycle_admission_access(jsonb,text,uuid,uuid,bigint,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_gallery_runtime_admission_access(jsonb,text,uuid,uuid,bigint,text)','EXECUTE');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,db,'dpl_fixture',sha,'worker','agent','isolated',
    jsonb_build_object('doorsAtMs',t-1000,'startsAtMs',start_ms,'closesAtMs',close_ms),close_ms+60000,null);
  insert into public.cs_gallery_runtime_readbacks values
    (a,'display','fixture-display','{}',t,close_ms+60000,null),
    (a,'voice','fixture-voice','{}',t,close_ms+60000,null),
    (a,'capacity','fixture-capacity','{}',t,close_ms+60000,null);
  set local role service_role;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'read',null)->>'policyVerified'='false';
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-open',null) is null;
  reset role;
  insert into public.cs_gallery_runtime_room_policy values(a,'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',t,close_ms+60000,null);
  set local role service_role;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope||'{"siteCommit":"wrong"}','claim-open',null) is null;
  result:=public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-open',null); claim:=result->>'claimRef';
  assert claim is not null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-open',null) is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-close',null) is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-open','bad') is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-open','RM_fixture')->>'roomSid'='RM_fixture';
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-open','RM_other') is null;
  reset role;
  -- Approval timing edits cannot send an existing occurrence down a new path.
  update public.cs_gallery_runtime_approvals set approval=jsonb_set(approval,'{doorsAtMs}',to_jsonb(t-2000)) where approval_ref=a;
  set local role service_role;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'read',null)->>'mustClose'='true';
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-close',null)->>'closing'='true';
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'claim-close',null) is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-open','RM_fixture') is null;
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'record-closed',null)->>'closed'='true';
  assert public.cs_gallery_runtime_room_lifecycle_access(scope,'read',null)->>'claimRef'=claim;
  reset role;
end;
$lifecycle_test$;
