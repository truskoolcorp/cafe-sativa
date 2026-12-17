import test from 'node:test'
import assert from 'node:assert/strict'
import { tickGalleryRoomLifecycle, galleryRoomIsAdmissible } from '../lib/events/gallery-close-look-lifecycle.ts'
const ref='339fc640-80d0-472a-9d92-ea2d1bcd8f91', start=1800000000000
const scope={occurrenceKey:ref+'-'+start,roomId:'cs-gallery-close-look-'+ref+'-'+start}
function fixture(){
  let now=start-1000,state={doorsAtMs:start-60000,startsAtMs:start,closesAtMs:start+900000,canOpen:true,mustClose:false,policyVerified:true,claimRef:null,roomSid:null,closing:false,closed:false},rooms=[],creates=0,deletes=0,dispatches=0
  const deps={now:()=>now,approved:async()=>true,listRooms:async()=>rooms,
    readState:async(action,sid)=>{if(action==='claim-open'){if(state.claimRef)return null;state.claimRef=ref}if(action==='record-open')state.roomSid=sid;if(action==='claim-close'){if(state.closing)return null;state.closing=true}if(action==='record-closed')state.closed=true;return {...state}},
    createRoom:async metadata=>{creates++;const r={name:scope.roomId,sid:'RM_fixture',metadata};rooms=[r];return r},deleteRoom:async()=>{deletes++;rooms=[]},dispatchOpening:async()=>{dispatches++;return 'submitted'}}
  return {deps,state,setNow:n=>now=n,setRooms:r=>rooms=r,counts:()=>[creates,deletes,dispatches]}
}
test('one exact room, admitted only after receipt, dispatch at start, close once',async()=>{
  const f=fixture();assert.equal(await galleryRoomIsAdmissible(scope,f.deps),false)
  assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'room-open');assert.equal(await galleryRoomIsAdmissible(scope,f.deps),true)
  assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'room-open');f.setNow(start)
  assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'submitted');f.setNow(start+900000);f.state.mustClose=true
  assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'closed');assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'closed');assert.equal(await galleryRoomIsAdmissible(scope,f.deps),false);assert.deepEqual(f.counts(),[1,1,1])
})
test('unknown policy, foreign room and ambiguous create are held',async()=>{
  const f=fixture();f.state.policyVerified=false;assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'provider-policy-held');f.state.policyVerified=true
  f.setRooms([{name:scope.roomId,sid:'RM_foreign',metadata:'unknown'}]);assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'foreign-room-held')
  f.setRooms([]);f.deps.createRoom=async()=>{throw Error('timeout')};assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'reconcile');assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'open-reconcile');assert.deepEqual(f.counts(),[0,0,0])
})
test('revocation does not delete a foreign replacement',async()=>{
  const f=fixture();await tickGalleryRoomLifecycle(scope,f.deps);f.state.mustClose=true;f.setRooms([{name:scope.roomId,sid:'RM_foreign',metadata:'cs-gallery-room-v1:'+ref}]);assert.equal(await tickGalleryRoomLifecycle(scope,f.deps),'foreign-room-held');assert.equal(await galleryRoomIsAdmissible(scope,f.deps),false);assert.deepEqual(f.counts(),[1,0,0])
})
