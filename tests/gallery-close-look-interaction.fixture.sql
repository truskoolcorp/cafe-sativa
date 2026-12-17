-- Disposable DB fixture; no hosted account or provider receipts.
do $interaction_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts bigint:=t-30000; closes bigint:=starts+900000;
  a text:='interaction-fixture'; k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f81-'||starts; room text:='cs-gallery-close-look-'||k;
  u uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f81'; s uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f82';
  scope jsonb; proof jsonb; view_state jsonb; vote jsonb:='{"round":"first","choice":"saxophone"}';
begin
  scope:=jsonb_build_object('approvalRef',a,'occurrenceKey',k,'roomId',room,'databaseRef','abcdefghijklmnopqrst',
    'deploymentId','dpl_fixture','siteCommit',repeat('a',40),'workerVersion','worker','agentName','agent','agentDeployment','isolated');
  assert not has_function_privilege('anon','public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb)','EXECUTE');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,'abcdefghijklmnopqrst','dpl_fixture',repeat('a',40),'worker','agent','isolated',
    jsonb_build_object('doorsAtMs',starts-60000,'startsAtMs',starts,'closesAtMs',closes),closes+60000,null);
  insert into public.cs_gallery_runtime_room_policy values(a,'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',t,closes+60000,null);
  insert into public.cs_gallery_runtime_room_lifecycle values(a,gen_random_uuid(),starts-50000,starts-60000,starts,closes,'RM_fixture',null,null);
  insert into public.cs_gallery_runtime_readbacks values (a,'display','fixture-display','{}',t,closes+60000,null),
    (a,'voice','fixture-voice','{}',t,closes+60000,null),(a,'capacity','fixture-capacity','{}',t,closes+60000,null);
  insert into auth.users values(u,null);
  insert into auth.sessions values(s,u,clock_timestamp()+interval '20 minutes');
  insert into public.cs_gallery_runtime_admissions values(a,u,s,'guest-fixture','PA_fixture','guest',starts-60000,closes+1000,t-1000,t+30000,null,starts-10000,starts+70000);
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(k,'fixture-receipt');
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,published_permit_at_ms,participant_sid_sha256,track_sid_sha256,track_confirmed_at_ms)
    values(k,'fixture-receipt',repeat('a',64),starts,starts+120000,starts+1000,repeat('b',64),repeat('c',64),starts+2000);
  set local role service_role;
  proof:=public.cs_gallery_runtime_interaction_access(scope,'context',u,s,t+600000,null,'{}');
  assert proof->>'role'='guest';
  view_state:=public.cs_gallery_runtime_interaction_access(scope,'state',u,s,t+600000,proof,'{}');
  assert view_state->>'round'='first';
  assert (view_state->>'elapsedMs')::bigint between 30000 and 119999;
  assert (view_state->>'validForMs')::bigint between 1 and 25000;
  assert (view_state->>'audioValidForMs')::bigint between (view_state->>'validForMs')::bigint and 25000;
  assert (view_state->>'validForMs')::bigint <= 120000-(view_state->>'elapsedMs')::bigint;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof||'{"sid":"PA_wrong"}',vote) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,u,t+600000,proof,vote) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote)->>'status'='accepted';
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote)->>'status'='already-recorded';
  assert public.cs_gallery_runtime_interaction_access(scope,'question',u,s,t+600000,proof,'{"text":"Private question"}')->>'status'='accepted';
  assert public.cs_gallery_runtime_interaction_access(scope,'handoff-read',u,s,t+600000,proof,'{}') is null;
  reset role;
  update public.cs_gallery_runtime_admissions set revoked_at_ms=t where approval_ref=a;
  set local role service_role;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote) is null;
  reset role;
end;
$interaction_test$;
