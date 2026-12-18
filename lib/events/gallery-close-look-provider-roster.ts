// Provider-owned participant and track evidence, never client metadata.
// Shared by the admission-bound roster read and the final interaction check.
type Worker = Readonly<{identity:string;sid:string;trackSid?:string}>
const ref=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=256&&v.trim()===v

export function galleryProviderRoster(rows:unknown,worker?:Worker):ReadonlyMap<string,string>|null {
  if(!Array.isArray(rows)||rows.length<3||rows.length>500)return null
  if(worker&&(!ref(worker.identity)||!ref(worker.sid)||(worker.trackSid!==undefined&&!ref(worker.trackSid))))return null
  const ids=new Map<string,string>(),sids=new Set<string>()
  let seenWorker=false
  for(const p of rows){
    if(!p||p.state!==2||!ref(p.identity)||!ref(p.sid)||ids.has(p.identity)||sids.has(p.sid))return null
    if(worker&&p.identity===worker.identity){
      if(seenWorker||p.sid!==worker.sid||p.permission?.canPublish!==true||p.permission.canSubscribe!==false||
        p.permission.canPublishData!==false||!Array.isArray(p.tracks))return null
      if(worker.trackSid===undefined){if(p.tracks.length!==0)return null}
      else {
        const t=p.tracks[0]
        if(p.tracks.length!==1||!t||t.sid!==worker.trackSid||t.type!==0||t.source!==2||
          t.name!=='cafe-sativa-zaria-gallery-event'||t.muted!==false)return null
      }
      seenWorker=true;sids.add(p.sid);continue
    }
    if(p.permission?.canSubscribe!==true||p.permission.canPublish!==false||p.permission.canPublishData!==false||
      !Array.isArray(p.tracks)||p.tracks.length!==0)return null
    ids.set(p.identity,p.sid);sids.add(p.sid)
  }
  return worker&&!seenWorker?null:ids
}

export const sameGalleryProviderRoster=(a:ReadonlyMap<string,string>,b:ReadonlyMap<string,string>)=>
  a.size===b.size&&[...a].every(([identity,sid])=>b.get(identity)===sid)

// The caller must pass the exact roster already bound to fresh DB admissions.
// A late rejoin, replaced SID, vanished moderator or host, unexpected attendee,
// muted/replaced track, or publishing permission change invalidates the permit.
export function galleryProviderRosterMatches(rows:unknown,expected:ReadonlyMap<string,string>,worker:Worker):boolean {
  const current=galleryProviderRoster(rows,worker)
  return current!==null&&sameGalleryProviderRoster(expected,current)
}
