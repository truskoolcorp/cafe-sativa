-- Only executed after the draft schema in disposable runner PostgreSQL.
do $priv$
begin
  assert (select relrowsecurity from pg_class where oid='public.cs_gallery_close_look_speech_claims'::regclass);
  assert not has_table_privilege('anon','public.cs_gallery_close_look_speech_claims','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('authenticated','public.cs_gallery_close_look_speech_claims','SELECT,INSERT,UPDATE,DELETE');
  assert not has_table_privilege('service_role','public.cs_gallery_close_look_speech_claims','SELECT,INSERT,UPDATE,DELETE');
  assert not has_function_privilege('anon','public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text)','EXECUTE');
end;
$priv$;

-- Owner-only primitive regression; service role uses the bound fixtures.
do $fixture$
declare
  prefix constant text := '339fc640-80d0-472a-9d92-ea2d1bcd8f88-';
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  opening text := prefix || (now_ms - 30000);
  question_room text := prefix || (now_ms - 660000);
  fallback_room text := prefix || (now_ms - 661000);
  pending_room text := prefix || (now_ms - 31000);
  ended_room text := prefix || (now_ms - 960000);
  expired_room text := prefix || (now_ms - 120001);
  q1 constant uuid := '339fc640-80d0-472a-9d92-ea2d1bcd8f95';
  q2 constant uuid := '339fc640-80d0-472a-9d92-ea2d1bcd8f96';
  speech constant text := repeat('a',64);
  review constant text := repeat('b',64);
  claim jsonb;
  ref uuid;
begin
  insert into public.cs_gallery_voice_dispatches (occurrence_key) values
    (opening),(question_room),(fallback_room),(pending_room),(ended_room),(expired_room);
  update public.cs_gallery_voice_dispatches set provider_receipt_id='fixture-speech'
   where occurrence_key in (opening,question_room,fallback_room,ended_room,expired_room);
  assert public.cs_claim_gallery_close_look_speech(opening,'wrong','first-look',speech,null,null) is null;
  assert public.cs_claim_gallery_close_look_speech(opening,'fixture-speech','second-look',speech,null,null) is null;
  assert public.cs_claim_gallery_close_look_speech(pending_room,'fixture-speech','first-look',speech,null,null) is null;
  assert public.cs_claim_gallery_close_look_speech(ended_room,'fixture-speech','close',speech,null,null) is null;
  assert public.cs_claim_gallery_close_look_speech(expired_room,'fixture-speech','first-look',speech,null,null) is null;
  claim := public.cs_claim_gallery_close_look_speech(opening,'fixture-speech','first-look',speech,null,null);
  assert claim->>'speechSha256'=speech;
  assert claim->>'occurrenceKey'=opening;
  assert (claim->>'expiresAtMs')::bigint=now_ms+90000;
  ref := (claim->>'claimRef')::uuid;
  assert public.cs_claim_gallery_close_look_speech(opening,'fixture-speech','first-look',speech,null,null) is null;
  assert not public.cs_consume_gallery_close_look_speech(opening,'fixture-speech','first-look',ref,review,null,null);
  assert not public.cs_consume_gallery_close_look_speech(opening,'wrong','first-look',ref,speech,null,null);
  assert public.cs_consume_gallery_close_look_speech(opening,'fixture-speech','first-look',ref,speech,null,null);
  assert not public.cs_consume_gallery_close_look_speech(opening,'fixture-speech','first-look',ref,speech,null,null);
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','tally',speech,null,null) is null;
  assert public.cs_seal_gallery_close_look_ballots(question_room) is not null;
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','tally',speech,null,null) is not null;
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-1',speech,q1,review) is null;
  assert public.cs_claim_gallery_close_look_question(question_room,q1,review)='claimed';
  assert public.cs_claim_gallery_close_look_question(question_room,q2,review)='claimed';
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-fallback',speech,null,null) is null;
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-1',speech,q1,speech) is null;
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-2',speech,q2,review) is null;
  claim := public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-1',speech,q1,review);
  ref := (claim->>'claimRef')::uuid;
  assert not public.cs_consume_gallery_close_look_speech(question_room,'fixture-speech','question-1',ref,speech,q2,review);
  assert public.cs_consume_gallery_close_look_speech(question_room,'fixture-speech','question-1',ref,speech,q1,review);
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-2',speech,q1,review) is null;
  assert public.cs_claim_gallery_close_look_speech(question_room,'fixture-speech','question-2',speech,q2,review) is not null;
  assert public.cs_claim_gallery_close_look_speech(fallback_room,'fixture-speech','question-fallback',speech,null,null) is not null;
  assert public.cs_claim_gallery_close_look_question(fallback_room,q1,review)='claimed';
  assert public.cs_claim_gallery_close_look_speech(fallback_room,'fixture-speech','question-1',speech,q1,review) is null;
end;
$fixture$;
-- Fixture owner seeds a historical abandoned claim to verify the time gate
-- without sleeps or modifying a real booking.
do $expiry$
declare
  now_ms bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  expired_key text := '339fc640-80d0-472a-9d92-ea2d1bcd8f87-' || (now_ms-130000);
  ref uuid;
begin
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(expired_key,'fixture-expiry');
  insert into public.cs_gallery_close_look_speech_claims(occurrence_key,cue,provider_receipt_id,speech_sha256,claimed_at_ms,expires_at_ms)
    values(expired_key,'first-look','fixture-expiry',repeat('a',64),now_ms-120000,now_ms-10000) returning claim_ref into ref;
  assert not public.cs_consume_gallery_close_look_speech(expired_key,'fixture-expiry','first-look',ref,repeat('a',64),null,null);
end;
$expiry$;
