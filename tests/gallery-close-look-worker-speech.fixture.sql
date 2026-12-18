-- Disposable runner only. Real server role must not call legacy primitives.
do $permissions$
begin
  assert not has_function_privilege('service_role','public.cs_claim_gallery_close_look_speech(text,text,text,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_consume_gallery_close_look_speech(text,text,text,uuid,text,uuid,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_gallery_worker_has_track(text,text,text,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_confirm_gallery_worker_track(text,text,text,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_confirm_gallery_worker_track(text,text,text,uuid,text,text)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_confirm_gallery_worker_track(text,text,text,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_claim_gallery_worker_speech(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert has_function_privilege('service_role','public.cs_consume_gallery_worker_speech(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_claim_gallery_worker_speech_private(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('anon','public.cs_consume_gallery_worker_speech_private(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_claim_gallery_worker_speech_private(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.cs_consume_gallery_worker_speech_private(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_claim_gallery_worker_speech_private(text,text,text,text,uuid,text,uuid,text,text,text)','EXECUTE');
  assert not has_function_privilege('service_role','public.cs_consume_gallery_worker_speech_private(text,text,text,uuid,text,uuid,text,uuid,text,text,text)','EXECUTE');
end;
$permissions$;

do $test$
declare
  now_ms bigint := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  opening text := '339fc640-80d0-472a-9d92-ea2d1bcd8f86-' || (now_ms-20000);
  later text := '339fc640-80d0-472a-9d92-ea2d1bcd8f85-' || (now_ms-130000);
  binding constant text := repeat('a',64);
  participant constant text := repeat('b',64);
  track constant text := repeat('c',64);
  wrong constant text := repeat('d',64);
  speech constant text := repeat('e',64);
  receipt constant text := 'fixture-worker-speech';
  startup uuid;
  later_startup uuid;
  claim jsonb;
  claim_ref uuid;
begin
  insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(opening,receipt),(later,receipt);
  -- Only the disposable fixture owner may seed earlier startup timestamps.
  insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,
    published_permit_at_ms,participant_sid_sha256,track_confirmed_at_ms,track_sid_sha256)
    values(later,receipt,binding,now_ms-129000,now_ms-10000,now_ms-128000,participant,now_ms-127000,track)
    returning startup_ref into later_startup;
  set local role service_role;
  startup := public.cs_claim_gallery_worker_startup(opening,receipt,binding);
  assert startup is not null;
  assert not public.cs_confirm_gallery_worker_track(opening,receipt,binding,startup,participant,track);
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,binding,participant,track) is null;
  assert public.cs_consume_gallery_worker_startup(opening,receipt,binding,startup,participant);
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,binding,participant,track) is null;
  assert not public.cs_confirm_gallery_worker_track(opening,receipt,binding,startup,wrong,track);
  assert public.cs_confirm_gallery_worker_track(opening,receipt,binding,startup,participant,track);
  assert not public.cs_confirm_gallery_worker_track(opening,receipt,binding,startup,participant,wrong);
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,wrong,participant,track) is null;
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,binding,wrong,track) is null;
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,binding,participant,wrong) is null;
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,later_startup,binding,participant,track) is null;
  assert public.cs_claim_gallery_worker_speech(opening,receipt,'first-look',speech,null,null,startup,binding,participant,track) is null;
  -- Owner-only primitive regression: the bound operation still enforces exact track and single consumption.
  reset role;
  claim:=public.cs_claim_gallery_worker_speech_private(opening,receipt,'first-look',speech,null,null,startup,binding,participant,track);
  assert claim is not null;
  claim_ref:=(claim->>'claimRef')::uuid;
  set local role service_role;
  assert not public.cs_consume_gallery_worker_speech(opening,receipt,'first-look',claim_ref,speech,null,null,startup,binding,participant,track);
  reset role;
  assert not public.cs_consume_gallery_worker_speech_private(opening,receipt,'first-look',claim_ref,speech,null,null,startup,binding,participant,wrong);
  assert public.cs_consume_gallery_worker_speech_private(opening,receipt,'first-look',claim_ref,speech,null,null,startup,binding,participant,track);
  assert not public.cs_consume_gallery_worker_speech(opening,receipt,'first-look',claim_ref,speech,null,null,startup,binding,participant,track);
  set local role service_role;
  -- A valid sealed startup remains usable after the opening permit expires,
  -- but only in the independently server-clock-gated current cue window.
  assert not public.cs_confirm_gallery_worker_track(later,receipt,binding,later_startup,participant,wrong);
  assert public.cs_claim_gallery_worker_speech(later,receipt,'first-look',speech,null,null,later_startup,binding,participant,track) is null;
  -- Direct later-cue requests cannot skip a missed opening, even with an exact confirmed track.
  assert public.cs_claim_gallery_worker_speech(later,receipt,'guided-look',speech,null,null,later_startup,binding,participant,track) is null;
  reset role;
  insert into public.cs_gallery_close_look_speech_claims(occurrence_key,cue,provider_receipt_id,speech_sha256,claimed_at_ms,expires_at_ms)
    values(later,'first-look',receipt,speech,now_ms-120000,now_ms-10000);
  set local role service_role;
  assert public.cs_claim_gallery_worker_speech(later,receipt,'guided-look',speech,null,null,later_startup,binding,participant,track) is null;
  reset role;
  -- Simulate a legacy or owner-seeded later reservation without opening consumption.
  claim:=public.cs_claim_gallery_worker_speech_private(later,receipt,'guided-look',speech,null,null,later_startup,binding,participant,track);
  assert claim is not null;
  set local role service_role;
  assert not public.cs_consume_gallery_worker_speech(later,receipt,'guided-look',(claim->>'claimRef')::uuid,speech,null,null,later_startup,binding,participant,track);
  reset role;
  -- Disposable fixture only: remove the owner-seeded claim and record earlier opening consumption.
  delete from public.cs_gallery_close_look_speech_claims where occurrence_key=later and cue='guided-look';
  update public.cs_gallery_close_look_speech_claims set consumed_at_ms=now_ms-119000 where occurrence_key=later and cue='first-look';
  set local role service_role;
  claim:=public.cs_claim_gallery_worker_speech(later,receipt,'guided-look',speech,null,null,later_startup,binding,participant,track);
  assert claim is not null;
  assert public.cs_consume_gallery_worker_speech(later,receipt,'guided-look',(claim->>'claimRef')::uuid,speech,null,null,later_startup,binding,participant,track);
  reset role;
  assert (select track_sid_sha256=track from public.cs_gallery_worker_startups where occurrence_key=opening);
end;
$test$;
