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

-- Protected durable moderation inbox: no audience access or partial review.
do $source$
declare
  instant bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f81-'||(instant-610000);
  e text:='339fc640-80d0-472a-9d92-ea2d1bcd8f82-'||(instant-610000);
  intake text:='339fc640-80d0-472a-9d92-ea2d1bcd8f83-'||(instant-10000);
  r text:='source-test'; b text:=repeat('a',64); p text:=repeat('b',64); t text:=repeat('c',64);
  h text:=repeat('d',64); m text:=repeat('e',64); answer_sha text:=repeat('f',64);
  q uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f84';
  q2 uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f85';
  s uuid; es uuid; ins uuid; key text; start_ms bigint; claim jsonb; chosen jsonb; held jsonb; summary jsonb;
begin
  assert not has_function_privilege('anon','public.cs_read_gallery_question_inbox(text,text,text,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_read_gallery_worker_question_summary(text,text,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_read_gallery_worker_question_summary(text,text,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_complete_gallery_question_inbox(text,text,text,uuid,text,text,text,jsonb)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_seal_gallery_worker_question_review(text,text,text,uuid,text,text,jsonb,uuid,text,bigint)','EXECUTE');
  assert not has_table_privilege('service_role','public.cs_gallery_question_inbox','SELECT');
  assert not has_table_privilege('authenticated','public.cs_gallery_question_inbox_completions','SELECT');
  foreach key in array array[k,e,intake] loop
    start_ms:=substring(key from 38)::bigint;
    insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(key,r);
    insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,
      published_permit_at_ms,participant_sid_sha256,track_confirmed_at_ms,track_sid_sha256)
      values(key,r,b,start_ms+1,start_ms+120000,start_ms+2,p,start_ms+3,t);
  end loop;
  select startup_ref into s from public.cs_gallery_worker_startups where occurrence_key=k;
  select startup_ref into es from public.cs_gallery_worker_startups where occurrence_key=e;
  select startup_ref into ins from public.cs_gallery_worker_startups where occurrence_key=intake;
  insert into public.cs_gallery_question_inbox(occurrence_key,question_ref,guest_sha256,question_text,question_sha256,accepted_at_ms)
    values(k,q,b,'First question?',h,instant-100000),(k,q2,p,'Sensitive private question?',m,instant-100000);
  insert into public.cs_gallery_close_look_ballots(occurrence_key,guest_ref,round,choice,accepted_at_ms)
    values(k,q,'first','saxophone',instant-609000),(k,q2,'first','sunset',instant-608000),
      (k,q,'second','sunset',instant-249000),(k,q2,'second','sunset',instant-248000);
  chosen:=jsonb_build_object('ref',q,'sha',h,'decision','approved-for-room','answer','Verified observation.','answerSha',answer_sha);
  held:=jsonb_build_object('ref',q2,'sha',m,'decision','held');
  set local role service_role;
  assert public.cs_record_gallery_question_submission(intake,r,b,ins,p,t,b,'First question?',h)='accepted';
  assert public.cs_record_gallery_question_submission(intake,r,b,ins,p,t,b,'First question?',h)='already-recorded';
  assert public.cs_record_gallery_question_submission(intake,r,b,ins,p,t,b,'Changed question?',h)='conflict';
  assert public.cs_read_gallery_question_inbox(intake,r,b,ins,p,t) is null;
  assert public.cs_record_gallery_question_submission(k,r,b,s,p,t,b,'Late question?',h)='closed';
  assert jsonb_array_length(public.cs_read_gallery_question_inbox(k,r,b,s,p,t))=2;
  assert public.cs_prepare_gallery_worker_question_review(k,r,b,s,p,t,m) is null;
  assert public.cs_read_gallery_worker_question_summary(k,r,b,s,p,t,m) is null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,'[]') is null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,jsonb_build_array(chosen)) is null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,jsonb_build_array(chosen,chosen)) is null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,jsonb_build_array(chosen,held||jsonb_build_object('answer','private'))) is null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,jsonb_build_array(chosen,held)) is not null;
  assert public.cs_complete_gallery_question_inbox(k,r,b,s,p,t,m,jsonb_build_array(chosen,held)) is null;
  assert public.cs_prepare_gallery_worker_question_review(k,r,b,s,p,t,h) is null;
  assert public.cs_read_gallery_worker_question_summary(k,r,b,s,p,t,m) is null;
  assert public.cs_prepare_gallery_worker_question_review(k,r,b,s,p,t,m)='{"compare":true,"questionCount":1}'::jsonb;
  summary:=public.cs_read_gallery_worker_question_summary(k,r,b,s,p,t,m);
  assert summary is not null and summary->>'occurrenceKey'=k and (summary->>'questionCount')::integer=1;
  assert (select count(*) from jsonb_object_keys(summary))=4;
  assert summary->'counts'='{"first":{"saxophone":1,"sunset":1,"something-else":0},"second":{"saxophone":0,"sunset":2,"something-else":0}}'::jsonb;
  assert public.cs_read_gallery_worker_question_summary(k,r,b,s,p,t,m)=summary;
  assert public.cs_read_gallery_worker_question_summary(k,r,b,s,p,t,h) is null;
  assert public.cs_read_gallery_worker_question_summary(k,r,b,s,p,h,m) is null;
  assert public.cs_read_gallery_worker_question_summary(k,'wrong',b,s,p,t,m) is null;
  assert public.cs_prepare_gallery_worker_question_review(k,r,b,s,p,t,m) is null;
  assert public.cs_read_gallery_worker_question_answer(k,r,b,s,p,t,h,'question-1') is null;
  assert public.cs_read_gallery_worker_question_answer(k,r,b,s,p,t,m,'question-2') is null;
  assert public.cs_read_gallery_worker_question_answer(k,r,b,s,p,t,m,'question-1')=
    jsonb_build_object('ref',q,'sha',h,'answer','Verified observation.','answerSha',answer_sha);
  -- Even an exactly reviewed question cannot narrate without a consumed opening.
  assert public.cs_claim_gallery_worker_speech(k,r,'question-1',answer_sha,q,h,s,b,p,t) is null;
  reset role;
  -- Only the disposable fixture owner may reconstruct prior opening consumption;
  -- the protected runtime itself requires fresh signed audience and moderator evidence.
  foreach key in array array[k,e] loop
    start_ms:=substring(key from 38)::bigint;
    insert into public.cs_gallery_close_look_speech_claims
      (occurrence_key,cue,provider_receipt_id,speech_sha256,claimed_at_ms,expires_at_ms,consumed_at_ms)
      values(key,'first-look',r,h,start_ms+1000,start_ms+120000,start_ms+2000);
  end loop;
  set local role service_role;
  assert public.cs_claim_gallery_worker_speech(k,r,'question-1',h,q,h,s,b,p,t) is null;
  assert public.cs_claim_gallery_worker_speech(k,r,'question-fallback',h,null,null,s,b,p,t) is null;
  claim:=public.cs_claim_gallery_worker_speech(k,r,'question-1',answer_sha,q,h,s,b,p,t);
  assert claim is not null;
  assert public.cs_consume_gallery_worker_speech(k,r,'question-1',(claim->>'claimRef')::uuid,answer_sha,q,h,s,b,p,t);
  assert public.cs_prepare_gallery_worker_question_review(e,r,b,es,p,t,m) is null;
  assert public.cs_complete_gallery_question_inbox(e,r,b,es,p,t,m,'[]') is not null;
  assert public.cs_prepare_gallery_worker_question_review(e,r,b,es,p,t,m)='{"compare":false,"questionCount":0}'::jsonb;
  summary:=public.cs_read_gallery_worker_question_summary(e,r,b,es,p,t,m);
  assert summary->>'occurrenceKey'=e and (summary->>'questionCount')::integer=0;
  assert summary->'counts'='{"first":{"saxophone":0,"sunset":0,"something-else":0},"second":{"saxophone":0,"sunset":0,"something-else":0}}'::jsonb;
  assert public.cs_claim_gallery_worker_speech(e,r,'question-fallback',h,null,null,es,b,p,t) is not null;
  reset role;
  assert (select count(*) from public.cs_gallery_question_inbox_completions where occurrence_key in(k,e))=2;
  assert (select count(*) from public.cs_gallery_close_look_question_claims where occurrence_key=k)=1;
end;
$source$;

-- Autonomous review, queue, and plan are one transaction; held text is
-- accessible only via the protected moderator adapter, never a worker cue.
do $autotest$
declare
  instant bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  k text:='339fc640-80d0-472a-9d92-ea2d1bcd8f61-'||(instant-610000);
  manual text:='339fc640-80d0-472a-9d92-ea2d1bcd8f62-'||(instant-610000);
  r text:='auto-test'; b text:=repeat('a',64); p text:=repeat('b',64); t text:=repeat('c',64);
  h text:=repeat('d',64); m text:=repeat('e',64); a text:=repeat('f',64);
  q uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f64';
  q2 uuid:='339fc640-80d0-472a-9d92-ea2d1bcd8f65';
  s uuid; ms uuid; key text; start_ms bigint; chosen jsonb; held jsonb; handoffs jsonb;
begin
  assert not has_function_privilege('anon','public.cs_prepare_gallery_unattended_question_review(text,text,text,uuid,text,text,text,text,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_read_gallery_private_question_handoffs(text,text,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_acknowledge_gallery_private_question_handoff(text,text,text,uuid,text,text,text,uuid,text)','EXECUTE');
  assert not has_table_privilege('service_role','public.cs_gallery_question_private_handoffs','SELECT');
  foreach key in array array[k,manual] loop
    start_ms:=substring(key from 38)::bigint;
    insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(key,r);
    insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,
      published_permit_at_ms,participant_sid_sha256,track_confirmed_at_ms,track_sid_sha256)
      values(key,r,b,start_ms+1,start_ms+120000,start_ms+2,p,start_ms+3,t);
  end loop;
  select startup_ref into s from public.cs_gallery_worker_startups where occurrence_key=k;
  select startup_ref into ms from public.cs_gallery_worker_startups where occurrence_key=manual;
  insert into public.cs_gallery_question_inbox(occurrence_key,question_ref,guest_sha256,question_text,question_sha256,accepted_at_ms)
    values(k,q,b,'What instrument is shown?',h,instant-100000),(k,q2,p,'Private concern?',m,instant-100000);
  chosen:=jsonb_build_object('ref',q,'sha',h,'decision','approved-for-room','answer','The published description identifies a brass saxophone.','answerSha',a);
  held:=jsonb_build_object('ref',q2,'sha',m,'decision','held');
  set local role service_role;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,t,m,'wrong',jsonb_build_array(chosen,held)) is null;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,t,m,'canonical-facts-v1',jsonb_build_array(chosen)) is null;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,t,m,'canonical-facts-v1',jsonb_build_array(chosen,held||jsonb_build_object('decision','rejected'))) is null;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,h,m,'canonical-facts-v1',jsonb_build_array(chosen,held)) is null;
  assert public.cs_read_gallery_private_question_handoffs(k,r,b,s,p,t,m) is null;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,t,m,'canonical-facts-v1',jsonb_build_array(chosen,held))
    = '{"compare":false,"questionCount":1}'::jsonb;
  assert public.cs_prepare_gallery_unattended_question_review(k,r,b,s,p,t,m,'canonical-facts-v1',jsonb_build_array(chosen,held)) is null;
  assert public.cs_read_gallery_private_question_handoffs(k,r,b,s,p,t,h) is null;
  assert public.cs_read_gallery_private_question_handoffs(k,r,b,s,p,h,m) is null;
  assert public.cs_read_gallery_private_question_handoffs(k,'wrong',b,s,p,t,m) is null;
  handoffs:=public.cs_read_gallery_private_question_handoffs(k,r,b,s,p,t,m);
  assert handoffs=jsonb_build_array(jsonb_build_object('ref',q2,'sha',m,'text','Private concern?','acknowledged',false));
  assert public.cs_acknowledge_gallery_private_question_handoff(k,r,b,s,p,t,h,q2,m) is null;
  assert public.cs_acknowledge_gallery_private_question_handoff(k,r,b,s,p,t,m,q2,h) is null;
  assert public.cs_acknowledge_gallery_private_question_handoff(k,r,b,s,p,t,m,q,h) is null;
  assert public.cs_acknowledge_gallery_private_question_handoff(k,r,b,s,p,t,m,q2,m)='acknowledged';
  assert public.cs_acknowledge_gallery_private_question_handoff(k,r,b,s,p,t,m,q2,m)='already-acknowledged';
  assert public.cs_read_gallery_private_question_handoffs(k,r,b,s,p,t,m)->0->>'acknowledged'='true';
  assert public.cs_read_gallery_worker_question_answer(k,r,b,s,p,t,m,'question-1')->>'answer'=chosen->>'answer';
  assert public.cs_read_gallery_worker_question_answer(k,r,b,s,p,t,m,'question-2') is null;
  assert public.cs_complete_gallery_question_inbox(manual,r,b,ms,p,t,m,'[]') is not null;
  assert public.cs_prepare_gallery_unattended_question_review(manual,r,b,ms,p,t,h,'canonical-facts-v1','[]') is null;
  assert public.cs_prepare_gallery_unattended_question_review(manual,r,b,ms,p,t,m,'canonical-facts-v1','[]')
    = '{"compare":false,"questionCount":0}'::jsonb;
  assert public.cs_read_gallery_private_question_handoffs(manual,r,b,ms,p,t,m) is null;
  reset role;
  assert (select count(*) from public.cs_gallery_question_private_handoffs where occurrence_key=k)=1;
  assert (select review_source from public.cs_gallery_question_inbox_completions where occurrence_key=k)='canonical-facts-v1';
  assert (select review_source from public.cs_gallery_question_inbox_completions where occurrence_key=manual)='manual';
end;
$autotest$;
