// CI disposable database: the actual opening RPCs, not a hosted environment.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'

export function seedBrowserOpening({approval,occurrence,roomSid,roster,actors,sealed}) {
  assert.equal(process.env.GITHUB_ACTIONS,'true')
  assert.equal(process.env.GALLERY_DISPOSABLE_DB,'gallery_browser_fixture')
  const db=sql=>execFileSync('sudo',['-u','postgres','psql','-X','-qAt','-h','/var/run/postgresql','-v','ON_ERROR_STOP=1','-d','gallery_browser_fixture'],{
    input:'set standard_conforming_strings=on;\n'+sql,encoding:'utf8',env:{PATH:'/usr/sbin:/usr/bin:/sbin:/bin'},timeout:10000}).trim()
  assert.equal(db("select current_database() || ':' || (inet_server_addr() is null)::text;"),'gallery_browser_fixture:true')
  const q=s=>"'"+String(s).replaceAll("'","''")+"'",j=v=>q(JSON.stringify(v))+'::jsonb'
  const rpc=sql=>JSON.parse(db(`set role service_role; select coalesce(${sql},'null'::jsonb);`))
  const t=Number(db('select floor(extract(epoch from clock_timestamp())*1000)::bigint;'))
  const {startsAtMs:start,closesAtMs:end,doorsAtMs:doors}=approval
  assert.ok(t>=start&&t<start+90000)
  const scope={approvalRef:approval.approvalRef,occurrenceKey:occurrence.key,roomId:occurrence.room,databaseRef:approval.databaseRef,
    deploymentId:approval.deploymentId,siteCommit:approval.siteCommit,workerVersion:approval.workerVersion,agentName:'agent',agentDeployment:'isolated'}
  const a=q(scope.approvalRef),k=q(scope.occurrenceKey),receipt='local-fixture',binding='d'.repeat(64),r=q(receipt)
  db(`insert into public.cs_gallery_runtime_approvals values(${a},${k},${q(scope.roomId)},${q(scope.databaseRef)},${q(scope.deploymentId)},${q(scope.siteCommit)},${q(scope.workerVersion)},'agent','isolated',${j(approval)},${end+60000},null);
    insert into public.cs_gallery_runtime_room_policy values(${a},'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',${t},${end+60000},null);
    insert into public.cs_gallery_runtime_room_lifecycle values(${a},gen_random_uuid(),${doors+1},${doors},${start},${end},${q(roomSid)},null,null);
    insert into public.cs_gallery_runtime_readbacks values ${['display','voice','capacity'].map(kind=>`(${a},${q(kind)},'fixture-readback','{}',${t},${end+60000},null)`).join(',')};
    ${[...actors].map(([identity,x])=>`insert into auth.users values(${q(x.accountRef)},null); insert into auth.sessions values(${q(x.sessionRef)},${q(x.accountRef)},clock_timestamp()+interval '20 minutes'); insert into public.cs_gallery_runtime_admissions values(${a},${q(x.accountRef)},${q(x.sessionRef)},${q(identity)},${q(roster.get(identity))},${q(x.role)},${doors},${end+1000},${t},${t+45000},null,${t-1},${t+45000});`).join('\n')}
    insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(${k},${r});
    insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,published_permit_at_ms,participant_sid_sha256,track_sid_sha256,track_confirmed_at_ms) values(${k},${r},${q(binding)},${start},${start+120000},${t},${q(sealed.participantSha256)},${q(sealed.trackSha256)},${t});`)
  const startupRef=db(`select startup_ref from public.cs_gallery_worker_startups where occurrence_key=${k};`)
  const moderators=[...actors.values()].filter(actor=>actor.role==='moderator')
  assert.equal(moderators.length,1)
  const args={p_occurrence_key:scope.occurrenceKey,p_receipt_id:receipt,p_startup_ref:startupRef,p_binding_sha256:binding,
    p_participant_sid_sha256:sealed.participantSha256,p_track_sid_sha256:sealed.trackSha256,p_cue:'first-look',p_speech_sha256:'e'.repeat(64)}
  return {startupRef,
    access:(action,actor,proof,input)=>rpc(`public.cs_gallery_runtime_interaction_access(${j(scope)},${q(action)},${q(actor.account)}::uuid,${q(actor.session)}::uuid,${actor.expiry},${proof===null?'null':j(proof)},${j(input)})`),
    opening:(action,claimRef)=>rpc(`public.cs_gallery_runtime_opening_speech(${j(scope)},${q(action)},${j({...args,p_claim_ref:claimRef??null})})`),
    observations:()=>Number(db(`select count(*) from public.cs_gallery_opening_audio_observations where approval_ref=${a};`)),
    consumed:()=>Number(db(`select count(*) from public.cs_gallery_close_look_speech_claims where occurrence_key=${k} and consumed_at_ms is not null;`)),
    expireModerator:(expired)=>db(`update auth.sessions set not_after=clock_timestamp()+interval '${expired?'-1 second':'20 minutes'}' where id=${q(moderators[0].sessionRef)};`)}
}
