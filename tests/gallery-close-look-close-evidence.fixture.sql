-- Disposable fixture. Direct owner inserts model existing records only.
do $closed_test$
declare t bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  starts bigint:=t-950000; closes bigint:=starts+900000;
  a text:='closed-ledger-fixture'; k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f61-'||starts;
  room text:='cs-gallery-close-look-'||k; scope jsonb; e jsonb;
  u uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f62'; q uuid:=gen_random_uuid(); r uuid:=gen_random_uuid();
begin
  scope:=jsonb_build_object('approvalRef',a,'occurrenceKey',k,'roomId',room,'databaseRef','abcdefghijklmnopqrst',
    'deploymentId','dpl_fixture','siteCommit',repeat('a',40),'workerVersion','worker','agentName','agent','agentDeployment','isolated');
  assert not has_function_privilege('anon','public.cs_read_gallery_closed_ledger_evidence(jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_read_gallery_closed_ledger_evidence(jsonb)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_read_gallery_closed_ledger_evidence(jsonb)','EXECUTE');
  insert into public.cs_gallery_runtime_approvals values(a,k,room,'abcdefghijklmnopqrst','dpl_fixture',repeat('a',40),'worker','agent','isolated',
    jsonb_build_object('doorsAtMs',starts-60000,'startsAtMs',starts,'closesAtMs',closes),closes+60000,null);
  insert into public.cs_gallery_runtime_room_lifecycle values(a,gen_random_uuid(),starts-50000,starts-60000,starts,closes,'RM_fixture',null,null);
  set local role service_role;
  assert public.cs_read_gallery_closed_ledger_evidence(scope) is null;
  reset role;
  update public.cs_gallery_runtime_room_lifecycle set close_claimed_at_ms=closes,closed_confirmed_at_ms=closes+100 where approval_ref=a;
  set local role service_role;
  e:=public.cs_read_gallery_closed_ledger_evidence(scope);
  assert e->>'dispatchRecorded'='false' and e->>'firstBallots'='0' and e->>'hostedPlaybackVerified'='false';
  assert public.cs_read_gallery_closed_ledger_evidence(scope||'{"databaseRef":"nwfxvhqbjtfvoopcadff"}') is null;
  assert public.cs_read_gallery_closed_ledger_evidence(scope||'{"siteCommit":"wrong"}') is null;
  reset role;
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(k,'fixture-private-receipt');
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,published_permit_at_ms,participant_sid_sha256,track_sid_sha256,track_confirmed_at_ms)
    values(k,'fixture-private-receipt',repeat('a',64),starts,starts+120000,starts+1000,repeat('b',64),repeat('c',64),starts+2000);
  insert into public.cs_gallery_close_look_ballots values(k,u,'first','saxophone',starts+1000),(k,u,'second','sunset',starts+360000);
  insert into public.cs_gallery_close_look_ballot_seals values(k,starts+600000,'{}');
  insert into public.cs_gallery_question_inbox(occurrence_key,question_ref,guest_sha256,question_text,question_sha256,accepted_at_ms)
    values(k,q,repeat('a',64),'private fixture question',repeat('d',64),starts+1000);
  insert into public.cs_gallery_question_inbox_completions(occurrence_key,review_ref,moderator_sha256,completed_at_ms,selected,review_source)
    values(k,r,repeat('e',64),starts+600000,'[]','canonical-facts-v1');
  insert into public.cs_gallery_question_private_handoffs values(k,q,r,repeat('e',64),starts+600000,closes-1);
  insert into public.cs_gallery_close_look_speech_claims(occurrence_key,cue,provider_receipt_id,speech_sha256,claimed_at_ms,expires_at_ms,consumed_at_ms)
    values(k,'first-look','fixture-private-receipt',repeat('f',64),starts,starts+10000,starts+1),
      (k,'close','fixture-private-receipt',repeat('f',64),closes-30000,closes,null);
  set local role service_role;
  e:=public.cs_read_gallery_closed_ledger_evidence(scope);
  assert e->>'dispatchRecorded'='true' and e->>'trackRecorded'='true' and e->>'tallySealed'='true';
  assert e->>'firstBallots'='1' and e->>'secondBallots'='1' and e->>'questionsRecorded'='1';
  assert e->>'handoffsQueued'='1' and e->>'handoffsAcknowledged'='1';
  assert e->'speechPermitsConsumed'='["first-look"]'::jsonb and e->>'hostedPlaybackVerified'='false';
  assert e::text not like '%private%' and e::text not like '%'||u::text||'%' and e::text not like '%'||q::text||'%';
  reset role;
  -- Early closure cannot count subsequent records as in-window evidence.
  update public.cs_gallery_runtime_room_lifecycle set close_claimed_at_ms=starts+10000,closed_confirmed_at_ms=starts+10100 where approval_ref=a;
  set local role service_role;
  e:=public.cs_read_gallery_closed_ledger_evidence(scope);
  assert e->>'firstBallots'='1' and e->>'secondBallots'='0' and e->>'tallySealed'='false' and e->>'handoffsQueued'='0';
  reset role;
end;
$closed_test$;
