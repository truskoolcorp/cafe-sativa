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

-- The protected coordinator seals a roster-verified moderation decision and
-- its ordered selection atomically. These are disposable test identities.
do $review$
declare
  instant bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f71-'||(instant-610000);
  empty_k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f72-'||(instant-610000);
  partial_k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f73-'||(instant-610000);
  r text:='review-test';
  b text:=repeat('a',64); p text:=repeat('b',64); t text:=repeat('c',64);
  h text:=repeat('d',64); m text:=repeat('e',64);
  q uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f74';
  q2 uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f75';
  review_id uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f76';
  empty_id uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f77';
  partial_id uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f78';
  s uuid; empty_s uuid; partial_s uuid; key text; claim jsonb;
  a jsonb:=jsonb_build_array(jsonb_build_object('ref',q,'sha',h));
  two jsonb:=a||jsonb_build_array(jsonb_build_object('ref',q2,'sha',m));
begin
  assert not has_function_privilege('anon','public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint)','EXECUTE');
  assert not has_table_privilege('service_role','public.cs_gallery_worker_question_reviews','INSERT');
  foreach key in array array[k,empty_k,partial_k] loop
    insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(key,r);
    insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,
      published_permit_at_ms,participant_sid_sha256,track_confirmed_at_ms,track_sid_sha256)
      values(key,r,b,instant-609000,instant-490000,instant-608000,p,instant-607000,t);
  end loop;
  select startup_ref into s from public.cs_gallery_worker_startups where occurrence_key=k;
  select startup_ref into empty_s from public.cs_gallery_worker_startups where occurrence_key=empty_k;
  select startup_ref into partial_s from public.cs_gallery_worker_startups where occurrence_key=partial_k;
  set local role service_role;
  assert public.cs_claim_gallery_worker_speech(k,r,'question-fallback',h,null,null,s,b,p,t) is null;
  assert public.cs_seal_gallery_worker_question_review(k,r,b,s,p,m,two,review_id,m,instant) is null;
  assert public.cs_seal_gallery_worker_question_review(k,r,b,s,p,t,a||a,review_id,m,instant) is null;
  assert public.cs_seal_gallery_worker_question_review(k,r,b,s,p,t,two,review_id,m,instant-31000) is null;
  assert public.cs_claim_gallery_close_look_question(partial_k,q,h)='claimed';
  assert public.cs_seal_gallery_worker_question_review(partial_k,r,b,partial_s,p,t,two,partial_id,m,instant) is null;
  assert public.cs_seal_gallery_worker_question_review(k,r,b,s,p,t,two,review_id,m,instant)='{"compare":false,"questionCount":2}'::jsonb;
  assert public.cs_seal_gallery_worker_question_review(k,r,b,s,p,t,two,review_id,m,instant) is null;
  assert public.cs_claim_gallery_worker_speech(k,r,'question-fallback',h,null,null,s,b,p,t) is null;
  assert public.cs_claim_gallery_worker_speech(k,r,'tally',h,null,null,s,b,p,t) is null;
  assert public.cs_claim_gallery_worker_speech(k,r,'question-1',h,q2,m,s,b,p,t) is null;
  claim:=public.cs_claim_gallery_worker_speech(k,r,'question-1',h,q,h,s,b,p,t);
  assert claim is not null;
  assert public.cs_consume_gallery_worker_speech(k,r,'question-1',(claim->>'claimRef')::uuid,h,q,h,s,b,p,t);
  assert public.cs_claim_gallery_worker_speech(k,r,'question-2',h,q2,m,s,b,p,t) is not null;
  assert public.cs_seal_gallery_worker_question_review(empty_k,r,b,empty_s,p,t,'[]',empty_id,m,instant)='{"compare":false,"questionCount":0}'::jsonb;
  assert public.cs_claim_gallery_close_look_question(empty_k,q,h)='closed';
  assert public.cs_claim_gallery_worker_speech(empty_k,r,'question-fallback',h,null,null,empty_s,b,p,t) is not null;
  reset role;
  assert (select count(*) from public.cs_gallery_worker_question_reviews where occurrence_key in (k,empty_k,partial_k))=2;
  assert (select count(*) from public.cs_gallery_close_look_question_claims where occurrence_key=k)=2;
  assert (select count(*) from public.cs_gallery_close_look_question_claims where occurrence_key=partial_k)=1;
  assert not exists(select 1 from public.cs_gallery_close_look_ballot_seals where occurrence_key=partial_k);
end;
$review$;
