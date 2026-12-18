// Standalone browser script, deliberately outside the app layout. Auth REST
// endpoints follow Supabase Auth's password/refresh token API; the pinned
// LiveKit 2.22.4 client supplies Room, track attachment and startAudio.
export const GALLERY_VIEWER_CLIENT=String.raw`
(() => {
  'use strict';
  const el=id=>document.getElementById(id);
  const ui={login:el('login'),fields:el('login-fields'),email:el('email'),password:el('password'),
    join:el('join'),sound:el('enable-audio'),leave:el('leave'),status:el('status'),
    mute:el('mute'),volume:el('volume'),audio:el('audio')};
  const lk=window.LivekitClient;
  let session=null,room=null,attached=null,heartbeat=null,watchdog=null,confirmed=false,joining=false,attempted=false,stopped=false,epoch=0,renewing=null;
  const activities=galleryConfig.interactionEnabled===true;
  let activityState=null,activityBusy=false,questionAttempted=false,voteAttempts=new Set(),handoffAttempts=new Set();
  let stateUntil=0,stateTimer=null,displayUrl=null,displaySha=null,displayController=null;
  let audioBinding=null,audioUntil=0,audioTimer=null;
  let openingTimer=null,openingChecks=0,openingVerified=false;
  let receiptTimer=null,receiptBusy=false,openingSample=null;
  const hashId=async id=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(id)))),x=>x.toString(16).padStart(2,'0')).join('');
  const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
  const sameAudio=(a,b)=>!!a&&!!b&&a.participantSha256===b.participantSha256&&a.trackSha256===b.trackSha256;
  const verifiedAudio=()=>!!attached&&sameAudio(attached.binding,audioBinding)&&performance.now()<audioUntil;
  function clearAudioLease(){audioUntil=0;clearTimeout(audioTimer);audioTimer=null;output()}
  function applyAudioLease(r,started){
    const b=r.audioBinding;
    if(!b||Object.keys(b).length!==2||!hex(b.participantSha256)||!hex(b.trackSha256)||
      !Number.isSafeInteger(r.audioValidForMs)||r.audioValidForMs<r.validForMs||r.audioValidForMs>25000||
      started+r.audioValidForMs<=performance.now()||(audioBinding&&!sameAudio(audioBinding,b)))throw new Error('audio binding');
    if(attached?.binding&&!sameAudio(attached.binding,b)){hold('Unverified host audio source. Playback held.');throw new Error('audio binding')}
    audioBinding=b;audioUntil=started+r.audioValidForMs;clearTimeout(audioTimer);
    audioTimer=setTimeout(()=>clearAudioLease(),Math.max(0,audioUntil-performance.now()));output();
  }
  const artworkPath='/gallery/where-the-brass-meets-the-tide-display.webp';
  const prompts={'first-look':'First look — what catches your eye?', 'guided-look':'Guided look — follow the light from the brass toward the water.',
    'second-look':'Second look — compare what catches your eye now.', 'questions':'Questions — listen for the host’s responses.',
    'close':'Closing — one last look before the room closes.'};
  const fresh=()=>!!activityState&&performance.now()<stateUntil;
  const activityMsg=s=>{if(activities)el('activity-status').textContent=s};
  function activityControls(){
    if(!activities)return;
    const active=confirmed&&!stopped,available=active&&!activityBusy;
    el('activity-refresh').disabled=!available;
    const guest=active&&fresh()&&activityState?.role==='guest',moderator=active&&fresh()&&activityState?.role==='moderator';
    el('vote-fields').hidden=!(guest&&activityState.round);el('vote-fields').disabled=!available||!guest||!activityState.round||voteAttempts.has(activityState.round);
    el('vote-round').textContent=activityState?.round==='first'?'First look vote':'Second look vote';
    el('question-fields').hidden=!(guest&&activityState.questionOpen);el('question-fields').disabled=!available||!guest||!activityState.questionOpen||questionAttempted;
    el('handoff-section').hidden=!(moderator&&activityState.handoffOpen);el('handoff-read').disabled=!available||!moderator||!activityState.handoffOpen;
  }
  function clearPresentation(message){
    if(!activities)return;
    activityState=null;stateUntil=0;clearTimeout(stateTimer);stateTimer=null;
    el('handoff-list').replaceChildren();el('approved-artwork').hidden=true;el('artwork-image').removeAttribute('src');
    if(displayUrl)URL.revokeObjectURL(displayUrl);displayUrl=null;displaySha=null;
    el('phase-prompt').textContent=message;activityControls();
  }
  async function verifiedArtwork(a){
    if(!a||a.path!==artworkPath||!(/^[0-9a-f]{64}$/).test(a.sha256)||a.title!=='Where the Brass Meets the Tide'||
      a.credit!=='Café Sativa Studio'||a.description!=='A brass saxophone at an open window, with the last light of sunset on the water.')throw new Error('display');
    if(displayUrl&&displaySha===a.sha256)return displayUrl;
    const controller=new AbortController();displayController=controller;
    const timer=setTimeout(()=>controller.abort(),8000),limit=8*1024*1024;
    try{
      const res=await fetch(artworkPath,{cache:'no-store',credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!res.ok||res.headers.get('content-type')?.split(';')[0]!=='image/webp'||Number(res.headers.get('content-length'))>limit||!res.body)throw new Error('display');
      const reader=res.body.getReader(),chunks=[];let size=0;
      try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error('display')}chunks.push(value)}}finally{reader.releaseLock()}
      if(size<12)throw new Error('display');const bytes=new Uint8Array(size);let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
      if(String.fromCharCode(...bytes.subarray(0,4))!=='RIFF'||String.fromCharCode(...bytes.subarray(8,12))!=='WEBP')throw new Error('display');
      const actual=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
      if(actual!==a.sha256)throw new Error('display');
      return URL.createObjectURL(new Blob([bytes],{type:'image/webp'}));
    }finally{clearTimeout(timer);if(displayController===controller)displayController=null}
  }
  async function applyPresentation(r,generation,started){
    if(!r||!Object.hasOwn(prompts,r.phase)||!['guest','moderator'].includes(r.role)||
      ![null,'first','second'].includes(r.round)||typeof r.questionOpen!=='boolean'||typeof r.handoffOpen!=='boolean'||
      (r.role==='guest'&&r.handoffOpen)||(r.role==='moderator'&&(r.round!==null||r.questionOpen))||
      !Number.isSafeInteger(r.validForMs)||r.validForMs<=0||r.validForMs>25000)throw new Error('state');
    const until=started+r.validForMs;
    if(performance.now()>=until)throw new Error('state');
    const url=await verifiedArtwork(r.artwork);
    if(stopped||!confirmed||generation!==epoch||performance.now()>=until){if(url!==displayUrl)URL.revokeObjectURL(url);throw new Error('state')}
    const previous=displayUrl;
    if(url!==previous){
      // Decode verified bytes before revealing the figure or enabling votes.
      el('approved-artwork').hidden=true;const img=el('artwork-image');img.src=url;
      try{await img.decode()}catch{URL.revokeObjectURL(url);throw new Error('display')}
      if(stopped||!confirmed||generation!==epoch||performance.now()>=until){URL.revokeObjectURL(url);throw new Error('state')}
      if(previous&&previous!==url)URL.revokeObjectURL(previous);
      displayUrl=url;displaySha=r.artwork.sha256;
    }
    // Do not release host sound while the approved display is still being
    // fetched/decoded (or on a rejected artwork response).
    applyAudioLease(r,started);
    const previousState=activityState;
    if(!previousState||previousState.role!==r.role||!r.handoffOpen)el('handoff-list').replaceChildren();
    el('artwork-image').alt=r.artwork.description;el('artwork-title').textContent=r.artwork.title;el('artwork-credit').textContent=r.artwork.credit;
    el('approved-artwork').hidden=false;el('phase-prompt').textContent=prompts[r.phase];
    activityState=r;stateUntil=until;clearTimeout(stateTimer);stateTimer=setTimeout(()=>{
      if(activityState===r){clearPresentation('Waiting for the next verified activity.');
        // Phase-edge refresh is read-only; a failed request waits for the next
        // attendance heartbeat rather than looping or resubmitting a vote.
        if(confirmed&&!stopped&&!activityBusy)void interact({action:'state'});}
    },Math.max(0,until-performance.now()));
    output();
  }
  const msg=value=>{ui.status.textContent=value};
  const refreshControls=()=>{
    ui.join.disabled=!session||joining||attempted||stopped;
    ui.leave.disabled=!session&&!room&&!joining;
    ui.sound.disabled=!room||!confirmed||stopped;
    ui.fields.disabled=!!session||joining||stopped;
    activityControls();
  };
  const secureOrigin=location.origin===galleryConfig.origin&&location.protocol==='https:';
  const post=async(url,headers,body)=>{
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
    try{
      const res=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...headers},
        body:JSON.stringify(body),cache:'no-store',credentials:url.startsWith('/')?'same-origin':'omit',redirect:'error',referrerPolicy:'no-referrer',signal:controller.signal});
      if(!res.ok)throw new Error('held');
      return await res.json();
    }finally{clearTimeout(timer)}
  };
  const decode=token=>{
    if(typeof token!=='string'||token.length>8192||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+\.[-_A-Za-z0-9]+$/.test(token))throw new Error('auth');
    return JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  };
  const sessionFrom=data=>{
    const c=decode(data.access_token);
    if(c.iss!==galleryConfig.databaseUrl+'/auth/v1'||c.role!=='authenticated'||c.aud!=='authenticated'||
       !/^[a-f0-9-]{36}$/.test(c.sub)||!/^[a-f0-9-]{36}$/.test(c.session_id)||
       !Number.isSafeInteger(c.exp)||c.exp*1000<=Date.now()||
       typeof data.refresh_token!=='string'||!data.refresh_token||data.refresh_token.length>8192)throw new Error('auth');
    return {access:data.access_token,refresh:data.refresh_token,account:c.sub,id:c.session_id,until:c.exp*1000};
  };
  const auth=async(grant,body)=>sessionFrom(await post(galleryConfig.databaseUrl+'/auth/v1/token?grant_type='+grant,
    {apikey:galleryConfig.anonKey},body));
  const renew=async()=>{
    const before=session;
    if(!before)throw new Error('auth');
    if(before.until-Date.now()>60000)return before.access;
    if(!renewing)renewing=(async()=>{
      const after=await auth('refresh_token',{refresh_token:before.refresh});
      if(stopped||session!==before||after.id!==before.id||after.account!==before.account)throw new Error('auth');
      session=after;return after.access;
    })();
    const pending=renewing;try{return await pending}finally{if(renewing===pending)renewing=null}
  };
  const admission=async action=>post('/api/internal/gallery/audience-admission',{Authorization:'Bearer '+await renew()},{action});
  async function interact(body,apply){
    if(!activities||!confirmed||stopped||activityBusy||(body.action!=='state'&&!fresh()))return;
    const generation=epoch;activityBusy=true;activityControls();
    try{
      const started=performance.now();
      const result=await post('/api/internal/gallery/audience-interaction',{Authorization:'Bearer '+await renew()},body);
      if(stopped||!confirmed||generation!==epoch)return;
      if(body.action==='state')await applyPresentation(result,generation,started);
      else if(body.action==='handoff-read'&&!fresh())activityMsg('The private review window expired. Refresh available activities.');
      else apply(result);
    }catch{
      if(!stopped&&generation===epoch){clearAudioLease();clearPresentation('Waiting for verified artwork and activity.');activityMsg(body.action==='state'?'Activities await verification.':'Activity unavailable or outcome unconfirmed. No automatic resubmission.');}
    }finally{activityBusy=false;activityControls();scheduleOpeningState()}
  }
  function scheduleOpeningState(){
    // Track publication can precede the server's one-time seal. Read only,
    // bounded, single-flight checks reduce the opening blind spot without
    // replaying admission, votes, questions or any paid speech operation.
    if(!activities||stopped||!confirmed||openingVerified||openingChecks>=6||openingTimer!==null)return;
    openingTimer=setTimeout(()=>{
      openingTimer=null;
      if(stopped||!confirmed||openingVerified)return;
      if(activityBusy){scheduleOpeningState();return}
      openingChecks++;void interact({action:'state'});
    },3000);
  }
  // This is local media-clock evidence, not evidence of hearing narration.
  // Only the two isolated guest sessions may contribute a fresh observation.
  const eligibleOpening=()=>activities&&confirmed&&!stopped&&fresh()&&activityState?.role==='guest'&&activityState.phase==='first-look'&&
    verifiedAudio()&&!!attached.element&&!attached.element.muted&&!attached.element.error&&!attached.element.ended&&
    room?.canPlaybackAudio===true&&!ui.mute.checked&&Number(ui.volume.value)>0&&Number(ui.volume.value)<=1;
  const mediaAdvancing=e=>!!e&&e.paused===false&&!e.seeking&&e.readyState>=2&&Number.isFinite(e.currentTime)&&e.currentTime>=0;
  function scheduleAudioReceipt(delay=0){
    if(!eligibleOpening()){clearTimeout(receiptTimer);receiptTimer=null;openingSample=null;return}
    if(receiptBusy||receiptTimer!==null)return;
    receiptTimer=setTimeout(async()=>{
      receiptTimer=null;if(!eligibleOpening()){openingSample=null;return}
      const element=attached.element,t=performance.now(),position=element.currentTime;
      // The SDK room flag may be true before actual media is usable. Demand
      // two same-sink clock observations, not merely a subscription or flag.
      if(!mediaAdvancing(element)){openingSample=null;scheduleAudioReceipt(250);return}
      const previous=openingSample;
      if(!previous||previous.element!==element||position<previous.position||t-previous.at>1500){
        openingSample={element,at:t,position};scheduleAudioReceipt(250);return;
      }
      if(t-previous.at<200||position-previous.position<.15){scheduleAudioReceipt(250);return}
      openingSample=null;
      receiptBusy=true;const generation=epoch,binding=attached.binding;
      try{
        const token=await renew();
        if(generation!==epoch||!eligibleOpening()||attached.element!==element||!mediaAdvancing(element)||
          element.currentTime<position||performance.now()-t>1500||!sameAudio(attached.binding,binding))return;
        await post('/api/internal/gallery/audience-interaction',{Authorization:'Bearer '+token},{action:'audio-ready',...binding});
      }catch{/* Expiring observation only; never repeat a paid or audience action. */}
      finally{receiptBusy=false;if(generation===epoch)scheduleAudioReceipt(5000)}
    },delay);
  }
  if(activities){
    el('activity-refresh').addEventListener('click',()=>void interact({action:'state'}));
    el('vote-submit').addEventListener('click',()=>{
      const round=activityState?.round;if(!confirmed||stopped||activityBusy||!fresh()||activityState?.role!=='guest'||!round||voteAttempts.has(round))return;
      voteAttempts.add(round);void interact({action:'vote',round,choice:el('vote-choice').value},r=>activityMsg('Vote: '+r.status));
    });
    el('question-submit').addEventListener('click',()=>{
      const text=el('question-text').value.trim();if(!text||!confirmed||stopped||activityBusy||!fresh()||activityState?.role!=='guest'||!activityState.questionOpen||questionAttempted)return;
      questionAttempted=true;el('question-text').value='';void interact({action:'question',text},r=>activityMsg('Question: '+r.status));
    });
    el('handoff-read').addEventListener('click',()=>{
      if(!fresh()||activityState?.role!=='moderator'||!activityState.handoffOpen)return;
      void interact({action:'handoff-read'},r=>{
        const list=el('handoff-list');list.replaceChildren();
        for(const q of r.handoffs){
          const row=document.createElement('div'),label=document.createElement('p'),ack=document.createElement('button');
          label.textContent=q.text;ack.textContent=q.acknowledged?'Acknowledged':'Acknowledge private handoff';ack.disabled=q.acknowledged||handoffAttempts.has(q.ref);
          ack.addEventListener('click',()=>{
            if(ack.disabled||activityBusy||stopped||!confirmed||!fresh())return;ack.disabled=true;handoffAttempts.add(q.ref);
            void interact({action:'handoff-ack',ref:q.ref,sha:q.sha},answer=>{ack.textContent=answer.status;activityMsg('Handoff: '+answer.status)});
          });row.append(label,ack);list.append(row);
        }
        activityMsg(r.handoffs.length?'Private handoffs loaded.':'No assigned private handoffs.');
      });
    });
  }
  // The pinned SDK's Track.attach and Room.startAudio can themselves unmute
  // attached elements. A muted flag alone is not an authorization boundary.
  // Never register a candidate sink before its lease, or leave an SDK sink
  // attached after authorization, user mute or volume has been withdrawn.
  function releaseElement(candidate){
    const element=candidate?.element;if(!element)return;
    if(openingSample?.element===element)openingSample=null;
    candidate.element=null;element.muted=true;element.volume=0;
    try{candidate.track.detach(element)}catch{}
    // Even if a late SDK play promise resolves, this sink has no media.
    try{element.pause()}catch{}
    try{element.srcObject=null}catch{}element.remove();
  }
  const output=()=>{
    const verified=verifiedAudio(),volume=Number(ui.volume.value);
    const permitted=confirmed&&verified&&!ui.mute.checked&&!stopped&&volume>0&&volume<=1;
    if(attached&&!permitted)releaseElement(attached);
    if(attached&&permitted){
      const candidate=attached;
      if(!candidate.element){
        const element=document.createElement('audio');element.autoplay=true;element.muted=true;element.volume=volume;
        candidate.element=element;ui.audio.append(element);
        const failed=()=>{if(attached===candidate&&candidate.element===element)hold('Host audio unavailable. Playback held.')};
        element.addEventListener('error',failed);element.addEventListener('ended',failed);
        const interrupt=()=>{if(openingSample?.element===element)openingSample=null};
        for(const name of ['pause','waiting','seeking'])element.addEventListener(name,interrupt);
        try{candidate.track.attach(element)}catch{failed();return}
      }
      if(stopped||attached!==candidate||!candidate.element)return;
      candidate.element.muted=room?.canPlaybackAudio!==true;
      candidate.element.volume=volume;
    }
    if(!confirmed||stopped)return;
    if(verified){openingVerified=true;clearTimeout(openingTimer);openingTimer=null}
    if(ui.mute.checked||!(volume>0&&volume<=1))msg('Attendance verified. Host audio is muted.');
    else if(room?.canPlaybackAudio!==true)msg('Attendance verified. Select Enable sound to listen.');
    else if(!verified)msg('Attendance verified. Waiting for verified host audio.');
    else msg('Host audio enabled on this device.');
    scheduleAudioReceipt();
  };
  function detach(){
    const current=attached;attached=null;
    releaseElement(current);output();
  }
  function hold(message){
    if(stopped)return;
    stopped=true;epoch++;confirmed=false;clearTimeout(heartbeat);clearTimeout(watchdog);clearTimeout(openingTimer);openingTimer=null;clearTimeout(receiptTimer);receiptTimer=null;clearAudioLease();detach();
    if(activities){displayController?.abort();clearPresentation('Activities closed.');el('question-text').value='';activityMsg('Activities closed.');}
    const current=room;room=null;joining=false;
    if(current)void current.disconnect().catch(()=>{});
    msg(message);refreshControls();
  }
  function scheduleProof(){
    clearTimeout(heartbeat);clearTimeout(watchdog);
    // Fail closed locally before the 45-second server proof can expire.
    watchdog=setTimeout(()=>hold('Attendance confirmation expired. Audio stopped.'),35000);
    heartbeat=setTimeout(()=>void confirm(),15000);
  }
  async function confirm(){
    const generation=epoch;
    try{
      if(stopped||!room)throw new Error('held');
      const answer=await admission('confirm');
      if(stopped||generation!==epoch)return;
      if(answer.confirmed!==true)throw new Error('held');
      confirmed=true;output();refreshControls();scheduleProof();
      // Only read state again after fresh attendance; never replay a mutation.
      if(activities&&!activityBusy)void interact({action:'state'});
    }catch{if(!stopped&&generation===epoch)hold('Attendance could not be verified. Audio stopped.')}
  }
  ui.login.addEventListener('submit',async e=>{
    e.preventDefault();
    if(!secureOrigin||!lk||session||joining||stopped)return;
    joining=true;refreshControls();msg('Signing in to the isolated rehearsal…');
    const email=ui.email.value,password=ui.password.value;ui.password.value='';
    try{
      const entered=await auth('password',{email,password});
      if(stopped)return;
      session=entered;ui.email.value='';
      msg('Signed in. Join only when this exact isolated session has been separately authorized.');
    }catch{msg('Sign-in unavailable. Use only an already authorized rehearsal account.')}
    finally{joining=false;refreshControls()}
  });
  ui.join.addEventListener('click',async()=>{
    if(!secureOrigin||!lk||!session||attempted||joining||stopped)return;
    attempted=true;joining=true;refreshControls();msg('Verifying admission…');
    watchdog=setTimeout(()=>hold('Room connection timed out. No second ticket will be requested.'),30000);
    const generation=epoch;
    try{
      const result=await admission('join');
      if(stopped||generation!==epoch)return;
      if(typeof result.token!=='string'||result.token.length>8192)throw new Error('held');
      const current=new lk.Room();room=current;
      current.on(lk.RoomEvent.TrackSubscribed,(track,publication,participant)=>{
        if(stopped||room!==current||track.kind!==lk.Track.Kind.Audio||publication.trackName!=='cafe-sativa-zaria-gallery-event')return;
        if(attached&&attached.track!==track){hold('Conflicting host audio; playback held.');return}
        if(attached)return;
        if(!/^PA_[A-Za-z0-9_-]{1,125}$/.test(participant?.sid??'')||!/^TR_[A-Za-z0-9_-]{1,125}$/.test(publication.trackSid??'')){hold('Unverified host audio source. Playback held.');return}
        const candidate={track,element:null,binding:null};attached=candidate;
        output();
        // Pinned SDK v2.22.4 RoomEvent.TrackSubscribed supplies track,
        // publication.trackSid and remote participant.sid. Hash exactly like the server.
        void Promise.all([hashId(participant.sid),hashId(publication.trackSid)]).then(([participantSha256,trackSha256])=>{
          if(stopped||attached!==candidate||room!==current)return;
          candidate.binding={participantSha256,trackSha256};
          if(audioBinding&&!sameAudio(candidate.binding,audioBinding)){hold('Unverified host audio source. Playback held.');return}
          output();if(activities&&confirmed&&!activityBusy&&!verifiedAudio())void interact({action:'state'});
        }).catch(()=>{if(!stopped&&attached===candidate)hold('Host audio verification unavailable.')});
      });
      current.on(lk.RoomEvent.TrackUnsubscribed,track=>{if(attached?.track===track)detach()});
      current.on(lk.RoomEvent.Reconnecting,()=>hold('Connection interrupted. No new ticket will be requested.'));
      current.on(lk.RoomEvent.Disconnected,()=>hold('Room disconnected. Audio stopped.'));
      current.on(lk.RoomEvent.AudioPlaybackStatusChanged,()=>{if(current===room&&!stopped)output()});
      // No local media, data publication or agent dispatch.
      await current.connect(galleryConfig.livekitUrl,result.token);
      if(stopped||generation!==epoch){void current.disconnect().catch(()=>{});return}
      joining=false;refreshControls();await confirm();
    }catch{if(!stopped&&generation===epoch)hold('Admission held. No automatic second ticket will be requested.')}
  });
  ui.sound.addEventListener('click',()=>{
    if(!room||!confirmed||stopped)return;
    const current=room;
    // Browser autoplay policy requires this in the click handler.
    const pending=current.startAudio();output();
    void pending.then(()=>{if(current===room&&!stopped)output()})
      .catch(()=>{if(current===room&&!stopped){output();msg('Sound blocked by the browser. Select Enable sound again.')}});
  });
  ui.mute.addEventListener('change',output);ui.volume.addEventListener('input',output);
  ui.leave.addEventListener('click',async()=>{
    const previous=session;session=null;
    hold('Left the protected room.');refreshControls();
    if(previous){
      // Local scope only: never revoke other authorized devices or sessions.
      try{await fetch(galleryConfig.databaseUrl+'/auth/v1/logout?scope=local',{method:'POST',
        headers:{apikey:galleryConfig.anonKey,Authorization:'Bearer '+previous.access},credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})}catch{}
    }
  });
  window.addEventListener('pagehide',()=>{session=null;hold('Room closed.')});
  if(!secureOrigin||!lk)hold('Protected viewer unavailable.');
  refreshControls();
})();
`
