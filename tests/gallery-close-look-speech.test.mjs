import test from 'node:test'
import assert from 'node:assert/strict'
import { reserveGallerySpeech, consumeGallerySpeech } from '../lib/events/gallery-close-look-speech.ts'
const START = 1797706800000
const ID = '339fc640-80d0-472a-9d92-ea2d1bcd8f99'
const KEY = ID+'-'+START
const ROOM = 'cs-gallery-close-look-'+KEY
const REF = '339fc640-80d0-472a-9d92-ea2d1bcd8f94'
const scope = { environment:'preview', occurrenceKey:KEY, roomId:ROOM, workerVersion:'worker-pinned', approvalRef:'approval-pinned' }
const speech = 'Notice the light on the brass.'
function fixture() {
  let now = START+10
  let auth = { booking:{ eventId:ID,startsAtMs:START,approved:true }, cue:'first-look', approvalRef:scope.approvalRef,
    roomId:ROOM, workerVersion:scope.workerVersion, receiptId:'receipt-pinned', approvedSpeech:speech,
    worker:{startupRef:REF,bindingSha256:'a'.repeat(64),participantSidSha256:'b'.repeat(64),trackSidSha256:'c'.repeat(64)} }
  let mode = 'normal', claimed = false, consumed = false, calls=[]
  return {calls, setTime(v){now=v}, setAuth(v){auth=v}, get auth(){return auth}, setMode(v){mode=v},
    deps:{now:()=>now, readAuthorization:async()=>auth,
      db:{async rpc(name,args){
        calls.push([name,args])
        if(mode==='error') throw Error('ambiguous')
        if(name==='cs_claim_gallery_worker_speech'){
          if(claimed)return {data:null,error:null}
          claimed=true
          return {error:null,data:{occurrenceKey:KEY,cue:args.p_cue,claimRef:REF,speechSha256:args.p_speech_sha256,
             expiresAtMs:mode==='wrong-expiry'?START+900000:START+120000}}
        }
        if(consumed)return {data:false,error:null}
        consumed=true
        return {data:mode==='wrong-bool'?'true':true,error:null}
      }}}
  }
}
test('reserve exact speech and consume once, without exposing provider receipt', async()=>{
  const f=fixture(), result=await reserveGallerySpeech(scope,'first-look',f.deps)
  assert(result); assert.equal(result.speech,speech); assert.equal(result.claim.claimRef,REF)
  assert.equal(Object.hasOwn(result,'receiptId'),false)
  assert.equal(await consumeGallerySpeech(scope,result.claim,result.speech,f.deps),true)
  for (const [name,args] of f.calls) {
    assert.match(name,/cs_(claim|consume)_gallery_worker_speech/)
    assert.equal(args.p_startup_ref,REF)
    assert.equal(args.p_track_sid_sha256,'c'.repeat(64))
  }
  assert.equal(await consumeGallerySpeech(scope,result.claim,result.speech,f.deps),false)
  assert.equal(await reserveGallerySpeech(scope,'first-look',f.deps),null)
})
test('wrong scope, cue, room, worker or non-preview never reaches DB',async()=>{
  for(const patch of [{environment:'production'},{roomId:'wrong'},{workerVersion:'wrong'},{approvalRef:'wrong'}]){
    const f=fixture(); assert.equal(await reserveGallerySpeech({...scope,...patch},'first-look',f.deps),null);assert.equal(f.calls.length,0)
  }
  const f=fixture(); assert.equal(await reserveGallerySpeech(scope,'__proto__',f.deps),null);assert.equal(f.calls.length,0)
})
test('changed authorization, altered text and expired claims cannot be consumed',async()=>{
  for(const change of ['revoked','text','clock','claim']){
    const f=fixture(), result=await reserveGallerySpeech(scope,'first-look',f.deps); assert(result)
    if(change==='revoked')f.setAuth(null)
    if(change==='text')f.setAuth({...f.auth,approvedSpeech:'Different text'})
    if(change==='clock')f.setTime(START+120000)
    if(change==='claim')result.claim.speechSha256='a'.repeat(64)
    assert.equal(await consumeGallerySpeech(scope,result.claim,result.speech,f.deps),false)
    assert.equal(f.calls.length,1)
  }
})
test('unreviewed question and wrong phase cannot claim',async()=>{
  const f=fixture(); f.setTime(START+660000);f.setAuth({...f.auth,cue:'question-1'})
  assert.equal(await reserveGallerySpeech(scope,'question-1',f.deps),null);assert.equal(f.calls.length,0)
  f.setAuth({...f.auth,question:{ref:REF,reviewedTextSha256:'invalid'}})
  assert.equal(await reserveGallerySpeech(scope,'question-1',f.deps),null);assert.equal(f.calls.length,0)
})
test('missing or malformed worker binding cannot reach speech RPC',async()=>{
  for(const worker of [undefined,{startupRef:REF,bindingSha256:'a'.repeat(64),participantSidSha256:'b'.repeat(64),trackSidSha256:'bad'}]){
    const f=fixture();f.setAuth({...f.auth,worker});assert.equal(await reserveGallerySpeech(scope,'first-look',f.deps),null);assert.equal(f.calls.length,0)
  }
})
test('ambiguous database outcome or wrong expiration returns no claim',async()=>{
  for(const mode of ['error','wrong-expiry']){
    const f=fixture(); f.setMode(mode);assert.equal(await reserveGallerySpeech(scope,'first-look',f.deps),null);assert.equal(f.calls.length,1)
  }
})
test('consume requires boolean true, not a truthy response',async()=>{
  const f=fixture(), result=await reserveGallerySpeech(scope,'first-look',f.deps);assert(result);f.setMode('wrong-bool')
  assert.equal(await consumeGallerySpeech(scope,result.claim,speech,f.deps),false)
})
