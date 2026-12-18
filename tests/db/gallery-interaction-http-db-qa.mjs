// Real HTTP parser + disposable PostgreSQL RPCs. Auth/provider adapters are fixtures only.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {handleGalleryInteraction} from '../../lib/events/gallery-close-look-interaction.ts'

// Deliberately no configurable host, database, password, or connection URL.
assert.equal(process.env.GITHUB_ACTIONS,'true')
assert.equal(process.env.GALLERY_DISPOSABLE_DB,'gallery_dispatch_fixture')
const db=sql=>execFileSync('sudo',['-u','postgres','psql','-X','-qAt','-h','/var/run/postgresql','-v','ON_ERROR_STOP=1','-d','gallery_dispatch_fixture'],{
  input:'set standard_conforming_strings=on;\n'+sql,encoding:'utf8',env:{PATH:'/usr/sbin:/usr/bin:/sbin:/bin'},timeout:10000
}).trim()
assert.equal(db("select current_database() || ':' || (inet_server_addr() is null)::text;"),'gallery_dispatch_fixture:true')
const quote=s=>"'"+String(s).replaceAll("'","''")+"'"
const json=v=>quote(JSON.stringify(v))+'::jsonb'
const digest=s=>createHash('sha256').update(s).digest('hex')
const uuid=n=>'99dc6400-80d0-472a-9d92-ea2d1bcd8f'+String(n).padStart(2,'0')
const actors=[{account:uuid(11),session:uuid(12),role:'guest',id:'one'},
  {account:uuid(13),session:uuid(14),role:'guest',id:'two'},
  {account:uuid(15),session:uuid(16),role:'moderator',id:'mod'},
  {account:uuid(17),session:uuid(18),role:'moderator',id:'other'}]
const origin='https://fixture.vercel.app',databaseUrl='https://abcdefghijklmnopqrst.supabase.co'
const config={environment:'preview',enabled:true,origin,databaseUrl}
const artwork={path:'/gallery/where-the-brass-meets-the-tide-display.webp',sha256:'f'.repeat(64),title:'Where the Brass Meets the Tide',credit:'Café Sativa Studio',description:'A brass saxophone at an open window, with the last light of sunset on the water.'}
const binding='a'.repeat(64),participant='b'.repeat(64),track='c'.repeat(64)
for(const actor of actors)db(`insert into auth.users values(${quote(actor.account)},null); insert into auth.sessions values(${quote(actor.session)},${quote(actor.account)},clock_timestamp()+interval '20 minutes');`)

function seed(n,elapsed){
  const t=Number(db('select floor(extract(epoch from clock_timestamp())*1000)::bigint;')),starts=t-elapsed,closes=starts+900000
  const approvalRef='http-fixture-'+n,occurrenceKey=uuid(n)+'-'+starts,roomId='cs-gallery-close-look-'+occurrenceKey,receipt='http-fixture-receipt-'+n
  const scope={approvalRef,occurrenceKey,roomId,databaseRef:'abcdefghijklmnopqrst',deploymentId:'dpl_fixture',siteCommit:'a'.repeat(40),workerVersion:'worker',agentName:'agent',agentDeployment:'isolated'}
  const a=quote(approvalRef),k=quote(occurrenceKey),r=quote(receipt)
  db(`insert into public.cs_gallery_runtime_approvals values(${a},${k},${quote(roomId)},'abcdefghijklmnopqrst','dpl_fixture',repeat('a',40),'worker','agent','isolated',${json({doorsAtMs:starts-60000,startsAtMs:starts,closesAtMs:closes})},${closes+60000},null);
    insert into public.cs_gallery_runtime_room_policy values(${a},'p_3osfgx4izvq','wss://cafe-sativa-zaria-qa-fxp9gysz.livekit.cloud',false,true,'fixture-policy',${t},${closes+60000},null);
    insert into public.cs_gallery_runtime_room_lifecycle values(${a},gen_random_uuid(),${starts-50000},${starts-60000},${starts},${closes},'RM_fixture',null,null);
    insert into public.cs_gallery_runtime_readbacks values ${['display','voice','capacity'].map(kind=>`(${a},${quote(kind)},'fixture-readback','{}',${t},${closes+60000},null)`).join(',')};
    insert into public.cs_gallery_runtime_admissions values ${actors.map(x=>`(${a},${quote(x.account)},${quote(x.session)},${quote('http-'+x.id)},${quote('PA_http_'+x.id)},${quote(x.role)},${starts-60000},${closes+1000},${t-1000},${t+40000},null,${starts-10000},${starts+70000})`).join(',')};
    insert into public.cs_gallery_voice_dispatches(occurrence_key,provider_receipt_id) values(${k},${r});
    insert into public.cs_gallery_worker_startups(occurrence_key,provider_receipt_id,binding_sha256,claimed_at_ms,expires_at_ms,published_permit_at_ms,participant_sid_sha256,track_sid_sha256,track_confirmed_at_ms) values(${k},${r},'${binding}',${starts},${starts+120000},${starts+1000},'${participant}','${track}',${starts+2000});`)
  return {scope,k,a,r,starts,receipt,occurrenceKey}
}
function client(f,actor,{onRead=()=>{},onBinding=()=>{}}={}){
  const exp=Math.floor(Date.now()/1000)+600
  const token='e30.'+Buffer.from(JSON.stringify({sub:actor.account,session_id:actor.session,iss:databaseUrl+'/auth/v1',role:'authenticated',aud:'authenticated',exp})).toString('base64url')+'.fixture'
  const calls=[],errors=[]
  const deps={now:Date.now,verifyUser:async jwt=>jwt===token?actor.account:null,
    verifyBinding:async(who,p)=>{
      if(who.account!==actor.account||who.session!==actor.session||p.identity!=='http-'+actor.id||p.sid!=='PA_http_'+actor.id||p.role!==actor.role||p.receiptId!==f.receipt)return null
      // Model an authorization change while the independent provider lookup
      // is outstanding, after context was read and before the mutation RPC.
      onBinding(p)
      return artwork
    },
    access:async(action,who,proof,input)=>{
      calls.push(action)
      try{
        assert.equal(who.account,actor.account);assert.equal(who.session,actor.session)
        const result=JSON.parse(db(`set role service_role; select coalesce(public.cs_gallery_runtime_interaction_access(${json(f.scope)},${quote(action)},${quote(who.account)}::uuid,${quote(who.session)}::uuid,${who.expiry},${proof===null?'null':json(proof)},${json(input)}),'null'::jsonb);`))
        if(action==='handoff-read')onRead(result)
        return result
      }catch(error){errors.push(error);throw error}
    }}
  async function send(body){
    const result=await handleGalleryInteraction(new Request(origin+'/api/internal/gallery/audience-interaction',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body)}),config,deps)
    if(errors.length)throw errors[0]
    assert.equal(result.headers.get('cache-control'),'private, no-store')
    return result
  }
  return {send,calls}
}
async function status(c,body,expected){const r=await c.send(body);assert.equal(r.status,200,body.action);assert.deepEqual(await r.json(),{status:expected})}
async function denied(c,body){const r=await c.send(body);assert.equal(r.status,404,body.action);assert.equal(await r.text(),'')}
const first=seed(1,30000),one=client(first,actors[0]),two=client(first,actors[1])
for(const c of [one,two]){
  const response=await c.send({action:'state'});assert.equal(response.status,200)
  const state=await response.json();assert.equal(state.round,'first');assert.equal(state.role,'guest');assert.equal(state.handoffOpen,false);assert.equal(state.artwork.sha256,artwork.sha256)
  assert.deepEqual(state.audioBinding,{participantSha256:participant,trackSha256:track})
}
const vote={action:'vote',round:'first',choice:'saxophone'}
await status(one,vote,'accepted');await status(one,vote,'already-recorded');await status(one,{...vote,choice:'sunset'},'conflict');await status(two,{...vote,choice:'sunset'},'accepted')
const question={action:'question',text:'Fixture question from guest one'}
await status(one,question,'accepted');await status(one,question,'already-recorded');await status(one,{...question,text:'Changed question'},'conflict')
const observed={action:'audio-ready',participantSha256:participant,trackSha256:track}
await status(one,observed,'observed');await status(two,observed,'observed')
await denied(one,{action:'handoff-read'});assert.ok(!one.calls.includes('handoff-read'))
const counts=JSON.parse(db(`select jsonb_build_object('ballots',(select count(*) from public.cs_gallery_close_look_ballots where occurrence_key=${first.k}),'questions',(select count(*) from public.cs_gallery_question_inbox where occurrence_key=${first.k}),'observations',(select count(*) from public.cs_gallery_opening_audio_observations where approval_ref=${first.a}));`))
assert.deepEqual(counts,{ballots:2,questions:1,observations:2})

// Provider success must not authorize a stale database context. Make actual
// isolated Auth/admission changes during the provider-I/O boundary; each
// write must be denied by the second SQL call, not merely the HTTP adapter.
const race=seed(3,30000),guestOne=actors[0],guestTwo=actors[1]
const expires=client(race,guestOne,{onBinding:()=>db(`update auth.sessions set not_after=clock_timestamp()-interval '1 second' where id=${quote(guestOne.session)};`)})
await denied(expires,vote);assert.deepEqual(expires.calls,['context','vote'])
db(`update auth.sessions set not_after=clock_timestamp()+interval '20 minutes' where id=${quote(guestOne.session)};`)
const replaced=client(race,guestTwo,{onBinding:()=>db(`update public.cs_gallery_runtime_admissions set provider_sid='PA_replacement' where approval_ref=${race.a} and account_id=${quote(guestTwo.account)};`)})
await denied(replaced,question);assert.deepEqual(replaced.calls,['context','question'])
const revoked=client(race,guestOne,{onBinding:()=>db(`update public.cs_gallery_runtime_admissions set revoked_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint where approval_ref=${race.a} and account_id=${quote(guestOne.account)};`)})
await denied(revoked,observed);assert.deepEqual(revoked.calls,['context','audio-ready'])
assert.deepEqual(JSON.parse(db(`select jsonb_build_object('ballots',(select count(*) from public.cs_gallery_close_look_ballots where occurrence_key=${race.k}),'questions',(select count(*) from public.cs_gallery_question_inbox where occurrence_key=${race.k}),'observations',(select count(*) from public.cs_gallery_opening_audio_observations where approval_ref=${race.a}));`)),{ballots:0,questions:0,observations:0})

// Separate occurrence, fixed real DB clock in the questions phase. Historical
// fixture intake is seeded as owner; the actual review, read and ack use RPCs.
const late=seed(2,620000),questionRef=uuid(31),privateText='Fixture private accessibility question',sha=digest(privateText)
const moderator=actors[2],moderatorSha=digest(JSON.stringify([moderator.account,moderator.session]))
db(`insert into public.cs_gallery_question_inbox(occurrence_key,question_ref,guest_sha256,question_text,question_sha256,accepted_at_ms) values(${late.k},${quote(questionRef)},${quote(digest(JSON.stringify(actors[0].account)))},${quote(privateText)},${quote(sha)},${late.starts+300000});`)
const startup=db(`select startup_ref from public.cs_gallery_worker_startups where occurrence_key=${late.k};`)
const review=JSON.parse(db(`set role service_role; select public.cs_prepare_gallery_unattended_question_review(${late.k},${late.r},'${binding}',${quote(startup)}::uuid,'${participant}','${track}',${quote(moderatorSha)},'canonical-facts-v1',${json([{ref:questionRef,sha,decision:'held'}])});`))
assert.deepEqual(review,{compare:false,questionCount:0})
const mod=client(late,moderator),other=client(late,actors[3]),guest=client(late,actors[0])
const state=await mod.send({action:'state'});assert.equal(state.status,200);assert.equal((await state.json()).handoffOpen,true)
await denied(guest,{action:'handoff-read'});assert.ok(!guest.calls.includes('handoff-read'))
await denied(mod,vote);assert.ok(!mod.calls.includes('vote'))
await denied(other,{action:'handoff-read'})
const handoff={ref:questionRef,sha,text:privateText,acknowledged:false}
const read=await mod.send({action:'handoff-read'});assert.equal(read.status,200);assert.deepEqual(await read.json(),{handoffs:[handoff]})
const ack={action:'handoff-ack',ref:questionRef,sha}
await status(mod,ack,'acknowledged');await status(mod,ack,'already-acknowledged')
const acknowledged=await mod.send({action:'handoff-read'});assert.equal(acknowledged.status,200);assert.deepEqual(await acknowledged.json(),{handoffs:[{...handoff,acknowledged:true}]})
const racing=client(late,moderator,{onRead:rows=>{
  assert.equal(rows[0].text,privateText)
  db(`update public.cs_gallery_runtime_admissions set revoked_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint where approval_ref=${late.a} and account_id=${quote(moderator.account)};`)
}})
await denied(racing,{action:'handoff-read'});assert.deepEqual(racing.calls,['context','handoff-read','context'])
await denied(mod,{action:'handoff-read'})
assert.equal(db(`select count(*) from public.cs_gallery_question_private_handoffs where occurrence_key=${late.k} and acknowledged_at_ms is not null;`),'1')
console.log('HTTP + disposable PostgreSQL: 2 unique ballots, 1 question, 2 observations, 1 acknowledged private handoff; rival role, retries, revocation and three mid-provider stale writes held without ledger mutations. Auth and provider adapters synthetic; not hosted proof.')
