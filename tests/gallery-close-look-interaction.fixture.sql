-- Disposable DB fixture; no hosted account or provider receipts.
do $interaction_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts bigint:=t-30000; closes bigint:=starts+900000;
  a text:='interaction-fixture'; k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f81-'||starts; room text:='cs-gallery-close-look-'||k;
  u uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f81'; s uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f82';
  u2 uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f83'; s2 uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f84';
  um uuid:='88ec6400-80d0-472a-9d92-ea2d1bcd8f85'; sm uuid:='88ec6400-80d0-472a-9d92-ea2d1bcd8f86';
  moderator_digest text; scope jsonb; proof jsonb; proof2 jsonb; args jsonb; permit jsonb; observation jsonb; view_state jsonb; vote jsonb:='{"round":"first","choice":"saxophone"}';
begin
  scope:=jsonb_build_object('approvalRef',a,'occurrenceKey',k,'roomId',room,'databaseRef','abcdefghijklmnopqrst',
    'deploymentId','dpl_fixture','siteCommit',repeat('a',40),'workerVersion','worker','agentName','agent','agentDeployment','isolated');
  assert not has_function_privilege('anon','public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_gallery_runtime_interaction_access(jsonb,text,uuid,uuid,bigint,jsonb,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_gallery_runtime_opening_speech(jsonb,text,jsonb)','EXECUTE');
  assert not has_table_privilege('service_role','public.cs_gallery_opening_audio_observations','INSERT');
  moderator_digest:=encode(sha256(convert_to('['||to_json(um::text)::text||','||to_json(sm::text)::text||']','UTF8')),'hex');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,'abcdefghijklmnopqrst','dpl_fixture',repeat('a',40),'worker','agent','isolated',
    jsonb_build_object('doorsAtMs',starts-60000,'startsAtMs',starts,'closesAtMs',closes,'unattendedQuestionPolicy','canonical-facts-v1','unattendedModeratorSha256',moderator_digest),closes+60000,null);
  insert into public.cs_gallery_runtime_room_policy values(a,'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',t,closes+60000,null);
  insert into public.cs_gallery_runtime_room_lifecycle values(a,gen_random_uuid(),starts-50000,starts-60000,starts,closes,'RM_fixture',null,null);
  insert into public.cs_gallery_runtime_readbacks values (a,'display','fixture-display','{}',t,closes+60000,null),
    (a,'voice','fixture-voice','{}',t,closes+60000,null),(a,'capacity','fixture-capacity','{}',t,closes+60000,null);
  insert into auth.users values(u,null);
  insert into auth.sessions values(s,u,clock_timestamp()+interval '20 minutes');
  insert into auth.users values(u2,null);
  insert into auth.sessions values(s2,u2,clock_timestamp()+interval '20 minutes');
  insert into public.cs_gallery_runtime_admissions values(a,u,s,'guest-fixture','PA_fixture','guest',starts-60000,closes+1000,t-1000,t+30000,null,starts-10000,starts+70000);
  insert into public.cs_gallery_runtime_admissions values(a,u2,s2,'guest-second','PA_second','guest',starts-60000,closes+1000,t-1000,t+30000,null,starts-10000,starts+70000);
  insert into auth.users values(um,null);
  insert into auth.sessions values(sm,um,clock_timestamp()+interval '20 minutes');
  insert into public.cs_gallery_runtime_admissions values(a,um,sm,'moderator-fixture','PA_moderator','moderator',starts-60000,closes+1000,t-1000,t+30000,null,starts-10000,starts+70000);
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
  assert (view_state->>'validForMs')::bigint <= 120000-(view_state->>'elapsedMs')::bigint;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof||'{"sid":"PA_wrong"}',vote) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,u,t+600000,proof,vote) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote)->>'status'='accepted';
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote)->>'status'='already-recorded';
  assert public.cs_gallery_runtime_interaction_access(scope,'question',u,s,t+600000,proof,'{"text":"Private question"}')->>'status'='accepted';
  assert public.cs_gallery_runtime_interaction_access(scope,'handoff-read',u,s,t+600000,proof,'{}') is null;
  args:=jsonb_build_object('p_occurrence_key',k,'p_receipt_id','fixture-receipt','p_startup_ref',proof->>'startupRef',
    'p_binding_sha256',repeat('a',64),'p_participant_sid_sha256',repeat('b',64),'p_track_sid_sha256',repeat('c',64),
    'p_cue','first-look','p_speech_sha256',repeat('d',64));
  observation:=jsonb_build_object('participantSha256',repeat('b',64),'trackSha256',repeat('c',64));
  assert public.cs_claim_gallery_worker_speech(k,'fixture-receipt','first-look',repeat('d',64),null,null,(args->>'p_startup_ref')::uuid,repeat('a',64),repeat('b',64),repeat('c',64)) is null;
  assert public.cs_gallery_runtime_opening_speech(scope,'read',args)='false'::jsonb;
  assert public.cs_gallery_runtime_opening_speech(scope,'reserve',args) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'audio-ready',u,s,t+600000,proof,observation)->>'status'='observed';
  assert public.cs_gallery_runtime_interaction_access(scope,'audio-ready',u,s,t+600000,proof,observation)->>'status'='observed';
  assert public.cs_gallery_runtime_opening_speech(scope,'read',args)='false'::jsonb;
  proof2:=public.cs_gallery_runtime_interaction_access(scope,'context',u2,s2,t+600000,null,'{}');
  assert public.cs_gallery_runtime_interaction_access(scope,'audio-ready',u2,s2,t+600000,proof2,observation||jsonb_build_object('trackSha256',repeat('e',64))) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'audio-ready',u2,s2,t+600000,proof2,observation)->>'status'='observed';
  assert public.cs_gallery_runtime_opening_speech(scope,'read',args)='true'::jsonb;
  reset role;
  update public.cs_gallery_runtime_approvals set approval=approval||jsonb_build_object('unattendedModeratorSha256',repeat('e',64)) where approval_ref=a;
  set local role service_role;
  assert public.cs_gallery_runtime_opening_speech(scope,'read',args)='false'::jsonb;
  assert public.cs_gallery_runtime_opening_speech(scope,'reserve',args) is null;
  reset role;
  update public.cs_gallery_runtime_approvals set approval=approval||jsonb_build_object('unattendedModeratorSha256',moderator_digest) where approval_ref=a;
  set local role service_role;
  assert public.cs_claim_gallery_worker_speech(k,'fixture-receipt','first-look',repeat('d',64),null,null,(args->>'p_startup_ref')::uuid,repeat('a',64),repeat('b',64),repeat('c',64)) is null;
  permit:=public.cs_gallery_runtime_opening_speech(scope,'reserve',args);
  assert permit->>'cue'='first-look';
  args:=args||jsonb_build_object('p_claim_ref',permit->>'claimRef');
  assert not public.cs_consume_gallery_worker_speech(k,'fixture-receipt','first-look',(args->>'p_claim_ref')::uuid,repeat('d',64),null,null,(args->>'p_startup_ref')::uuid,repeat('a',64),repeat('b',64),repeat('c',64));
  reset role;
  update public.cs_gallery_opening_audio_observations set observed_at_ms=t-20000,valid_until_ms=t-5000 where approval_ref=a and account_id=u2;
  set local role service_role;
  assert public.cs_gallery_runtime_opening_speech(scope,'consume',args) is null;
  assert public.cs_gallery_runtime_interaction_access(scope,'audio-ready',u2,s2,t+600000,proof2,observation)->>'status'='observed';
  reset role;
  update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=sm;
  set local role service_role;
  assert public.cs_gallery_runtime_opening_speech(scope,'consume',args) is null;
  reset role;
  update auth.sessions set not_after=clock_timestamp()+interval '20 minutes' where id=sm;
  set local role service_role;
  assert public.cs_gallery_runtime_opening_speech(scope,'consume',args)='true'::jsonb;
  assert public.cs_gallery_runtime_opening_speech(scope,'consume',args)='false'::jsonb;
  reset role;
  update public.cs_gallery_runtime_admissions set revoked_at_ms=t where approval_ref=a;
  set local role service_role;
  assert public.cs_gallery_runtime_interaction_access(scope,'vote',u,s,t+600000,proof,vote) is null;
  reset role;
end;
$interaction_test$;
