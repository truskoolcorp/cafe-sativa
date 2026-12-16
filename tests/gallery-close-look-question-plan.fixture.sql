-- Disposable PostgreSQL only; no real guest or hosted worker identities.
do $test$
declare
  now_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f61-'||(now_ms-610000);
  s uuid;
  receipt constant text:='plan-test';
  b constant text:=repeat('a',64);
  p constant text:=repeat('b',64);
  t constant text:=repeat('c',64);
  q constant uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f62';
  q2 constant uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f63';
  h constant text:=repeat('d',64);
  a jsonb:=jsonb_build_array(jsonb_build_object('ref',q,'sha',h));
  two jsonb:=a||jsonb_build_array(jsonb_build_object('ref',q2,'sha',h));
begin
  assert not has_function_privilege('anon','public.cs_read_gallery_worker_question_plan(text,text,text,uuid,text,text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_read_gallery_worker_question_plan(text,text,text,uuid,text,text,jsonb)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_read_gallery_worker_question_plan(text,text,text,uuid,text,text,jsonb)','EXECUTE');
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(k,receipt);
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,
    published_permit_at_ms,participant_sid_sha256,track_confirmed_at_ms,track_sid_sha256)
    values(k,receipt,b,now_ms-609000,now_ms-490000,now_ms-608000,p,now_ms-607000,t) returning startup_ref into s;
  insert into public.cs_gallery_close_look_ballots(occurrence_key,guest_ref,round,choice,accepted_at_ms)
    values(k,q,'first','saxophone',now_ms-600000),(k,q,'second','sunset',now_ms-200000);
  set local role service_role;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,'[]') is null; -- no sealed tally
  assert public.cs_seal_gallery_close_look_ballots(k) is not null;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,'[]')='{"compare":true,"questionCount":0}'::jsonb;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,repeat('e',64),'[]') is null;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,a) is null; -- missing question claim
  assert public.cs_claim_gallery_close_look_question(k,q,h)='claimed';
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,'[]') is null; -- cannot claim empty review
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,a)='{"compare":true,"questionCount":1}'::jsonb;
  assert public.cs_claim_gallery_close_look_question(k,q2,h)='claimed';
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,a) is null;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,a||a) is null;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,two)='{"compare":true,"questionCount":2}'::jsonb;
  assert public.cs_read_gallery_worker_question_plan(k,receipt,b,s,p,t,'{}') is null;
  reset role;
  assert (select count(*) from public.cs_gallery_close_look_speech_claims where occurrence_key=k)=0;
end;
$test$;
