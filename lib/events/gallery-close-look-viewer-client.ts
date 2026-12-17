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
  const activityMsg=s=>{if(activities)el('activity-status').textContent=s};
  function activityControls(){
    if(!activities)return;
    const available=confirmed&&!stopped&&!activityBusy;
    el('activity-refresh').disabled=!available;
    const guest=available&&activityState?.role==='guest',moderator=available&&activityState?.role==='moderator';
    el('vote-fields').hidden=!(guest&&activityState.round);el('vote-fields').disabled=!guest||!activityState.round||voteAttempts.has(activityState.round);
    el('vote-round').textContent=activityState?.round==='first'?'First look vote':'Second look vote';
    el('question-fields').hidden=!(guest&&activityState.questionOpen);el('question-fields').disabled=!guest||!activityState.questionOpen||questionAttempted;
    el('handoff-section').hidden=!(moderator&&activityState.handoffOpen);el('handoff-read').disabled=!moderator||!activityState.handoffOpen;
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
    if(!activities||!confirmed||stopped||activityBusy)return;
    const generation=epoch;activityBusy=true;activityControls();
    try{
      const result=await post('/api/internal/gallery/audience-interaction',{Authorization:'Bearer '+await renew()},body);
      if(stopped||!confirmed||generation!==epoch)return;apply(result);
    }catch{
      if(!stopped&&generation===epoch){activityState=null;el('handoff-list').replaceChildren();activityMsg('Activity unavailable or outcome unconfirmed. No automatic resubmission.');}
    }finally{activityBusy=false;activityControls()}
  }
  if(activities){
    el('activity-refresh').addEventListener('click',()=>void interact({action:'state'},r=>{
      activityState=r;el('handoff-list').replaceChildren();activityMsg('Available activities updated.');
    }));
    el('vote-submit').addEventListener('click',()=>{
      const round=activityState?.round;if(!confirmed||stopped||activityBusy||activityState?.role!=='guest'||!round||voteAttempts.has(round))return;
      voteAttempts.add(round);void interact({action:'vote',round,choice:el('vote-choice').value},r=>activityMsg('Vote: '+r.status));
    });
    el('question-submit').addEventListener('click',()=>{
      const text=el('question-text').value.trim();if(!text||!confirmed||stopped||activityBusy||activityState?.role!=='guest'||!activityState.questionOpen||questionAttempted)return;
      questionAttempted=true;el('question-text').value='';void interact({action:'question',text},r=>activityMsg('Question: '+r.status));
    });
    el('handoff-read').addEventListener('click',()=>{
      if(activityState?.role!=='moderator'||!activityState.handoffOpen)return;
      void interact({action:'handoff-read'},r=>{
        const list=el('handoff-list');list.replaceChildren();
        for(const q of r.handoffs){
          const row=document.createElement('div'),label=document.createElement('p'),ack=document.createElement('button');
          label.textContent=q.text;ack.textContent=q.acknowledged?'Acknowledged':'Acknowledge private handoff';ack.disabled=q.acknowledged||handoffAttempts.has(q.ref);
          ack.addEventListener('click',()=>{
            if(ack.disabled||activityBusy||stopped||!confirmed)return;ack.disabled=true;handoffAttempts.add(q.ref);
            void interact({action:'handoff-ack',ref:q.ref,sha:q.sha},answer=>{ack.textContent=answer.status;activityMsg('Handoff: '+answer.status)});
          });row.append(label,ack);list.append(row);
        }
        activityMsg(r.handoffs.length?'Private handoffs loaded.':'No assigned private handoffs.');
      });
    });
  }
  const output=()=>{
    if(attached){
      attached.element.muted=!confirmed||ui.mute.checked||stopped;
      attached.element.volume=Number(ui.volume.value);
    }
  };
  function detach(){
    const current=attached;attached=null;
    if(current){try{current.track.detach(current.element)}catch{}current.element.remove()}
  }
  function hold(message){
    if(stopped)return;
    stopped=true;epoch++;confirmed=false;clearTimeout(heartbeat);clearTimeout(watchdog);output();detach();
    if(activities){activityState=null;el('question-text').value='';el('handoff-list').replaceChildren();activityMsg('Activities closed.');}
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
      msg(room.canPlaybackAudio?'Attendance verified. Listening for the host.':'Attendance verified. Select Enable sound to listen.');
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
      current.on(lk.RoomEvent.TrackSubscribed,(track,publication)=>{
        if(stopped||room!==current||track.kind!==lk.Track.Kind.Audio||publication.trackName!=='cafe-sativa-zaria-gallery-event')return;
        if(attached&&attached.track!==track){hold('Conflicting host audio; playback held.');return}
        if(attached)return;
        const element=document.createElement('audio');element.autoplay=true;element.muted=true;ui.audio.append(element);
        attached={track,element};try{track.attach(element);output()}catch{hold('Host audio unavailable.')}
      });
      current.on(lk.RoomEvent.TrackUnsubscribed,track=>{if(attached?.track===track)detach()});
      current.on(lk.RoomEvent.Reconnecting,()=>hold('Connection interrupted. No new ticket will be requested.'));
      current.on(lk.RoomEvent.Disconnected,()=>hold('Room disconnected. Audio stopped.'));
      current.on(lk.RoomEvent.AudioPlaybackStatusChanged,()=>{if(confirmed&&!current.canPlaybackAudio&&!stopped)msg('Attendance verified. Select Enable sound to listen.')});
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
    void current.startAudio().then(()=>{if(current===room&&!stopped){output();msg('Attendance verified. Listening for the host.')}})
      .catch(()=>{if(current===room&&!stopped)msg('Sound blocked by the browser. Select Enable sound again.')});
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
