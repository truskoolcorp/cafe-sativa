import { createHash } from 'node:crypto'
import { readGalleryWorkerSpeechBinding, type GalleryWorkerSpeechProof } from './gallery-close-look-worker-startup.ts'
import { isCanonicalGalleryArtwork, proposeGalleryGroundedAnswer } from './gallery-close-look-grounded-answer.ts'

type Scope = Parameters<typeof readGalleryWorkerSpeechBinding>[0]
type WorkerDeps = Parameters<typeof readGalleryWorkerSpeechBinding>[2]
type Bound = NonNullable<Awaited<ReturnType<typeof readGalleryWorkerSpeechBinding>>>
type Deps = WorkerDeps & Readonly<{
  // The hosting layer must obtain both from the isolated authenticated server
  // session and protected worker registry, never from guest request fields.
  authenticate: () => Promise<{accountRef:string;sessionRef:string}|null>
  readConfirmedWorker: () => Promise<GalleryWorkerSpeechProof|null>
}>
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const SHA=/^[0-9a-f]{64}$/
const digest=(v:string)=>createHash('sha256').update(v,'utf8').digest('hex')
const textOk=(v:unknown,limit:number):v is string=>typeof v==='string'&&v.length>0&&
  v.length<=limit&&v.trim()===v&&!/[\x00-\x1f\x7f]/.test(v)
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>object(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const validRef=(v:unknown):v is string=>typeof v==='string'&&UUID.test(v)
const validSha=(v:unknown):v is string=>typeof v==='string'&&SHA.test(v)
export const galleryModeratorDigest=(p:{accountRef:string;sessionRef:string})=>
  digest(JSON.stringify([p.accountRef,p.sessionRef]))
const args=(b:Bound)=>({...b.common,p_startup_ref:b.worker.startupRef,
  p_participant_sid_sha256:b.worker.participantSidSha256,p_track_sid_sha256:b.worker.trackSidSha256})
const phase=(b:Bound,now:number,guest:boolean)=>Number.isSafeInteger(now)&&
  now>=b.booking.startsAtMs+(guest?0:540000)&&now<b.booking.startsAtMs+(guest?540000:840000)

async function staffOrGuest(scope:Scope,deps:Deps,role:'moderator'|'guest',handoff=false) {
  const session=await deps.authenticate()
  if(!session||!textOk(session.accountRef,256)||!textOk(session.sessionRef,256))return null
  const actor={...session}
  const proof=await deps.readConfirmedWorker()
  if(!proof)return null
  const bound=await readGalleryWorkerSpeechBinding(scope,proof,deps)
  if(!bound||!bound.ready()||!(handoff?role==='moderator'&&Number.isSafeInteger(deps.now())&&
    deps.now()>=bound.booking.startsAtMs+600000&&deps.now()<bound.approval.closesAtMs:
    phase(bound,deps.now(),role==='guest')))return null
  const match=(p:{accountRef:string;sessionRef:string})=>p.accountRef===actor.accountRef&&p.sessionRef===actor.sessionRef
  if(role==='moderator'?!match(bound.moderator):!bound.guests.some(match))return null
  return {bound,actor}
}

// A question is untrusted text, not a model instruction. Intake closes a
// minute before the questions cue so the scoped moderator can review the
// entire bounded inbox. One question per signed-in guest.
export async function submitGalleryQuestion(scope:Scope,input:unknown,deps:Deps) {
  try {
    if(!exact(input,['text'])||!textOk(input.text,500))return null
    const question=input.text
    const auth=await staffOrGuest(scope,deps,'guest')
    if(!auth)return null
    const {bound,actor}=auth
    const {data,error}=await deps.db.rpc('cs_record_gallery_question_submission',{
      ...args(bound),p_guest_sha256:digest(JSON.stringify(actor.accountRef)),
      p_question_text:question,p_question_sha256:digest(question)})
    return !error&&['accepted','already-recorded','conflict','closed'].includes(data)?data:null
  }catch{return null}
}

// Server-only scoped moderator inbox. No guest identifiers, session refs, or
// private handoff rationale are included. Do not log returned question text.
async function readInbox(bound:Bound,deps:Pick<WorkerDeps,'db'|'now'>):Promise<Array<{ref:string;sha:string;text:string}>|null> {
  const {data,error}=await deps.db.rpc('cs_read_gallery_question_inbox',args(bound))
  if(error||!Array.isArray(data)||data.length>500||!bound.ready()||!phase(bound,deps.now(),false))return null
  const inbox:Array<{ref:string;sha:string;text:string}>=[]
  for(const q of data){
    if(!exact(q,['ref','sha','text'])||!validRef(q.ref)||!validSha(q.sha)||!textOk(q.text,500)||digest(q.text)!==q.sha)return null
    inbox.push({ref:q.ref,sha:q.sha,text:q.text})
  }
  return new Set(inbox.map(q=>q.ref)).size===inbox.length?inbox:null
}
async function reconfirmModerator(scope:Scope,deps:Deps,auth:NonNullable<Awaited<ReturnType<typeof staffOrGuest>>>,handoff=false) {
  const latest=await staffOrGuest(scope,deps,'moderator',handoff)
  return latest&&galleryModeratorDigest(latest.actor)===galleryModeratorDigest(auth.actor)&&
    latest.bound.common.p_binding_sha256===auth.bound.common.p_binding_sha256?latest:null
}
export async function readGalleryModerationInbox(scope:Scope,deps:Deps) {
  try {
    const auth=await staffOrGuest(scope,deps,'moderator')
    return auth?await readInbox(auth.bound,deps):null
  }catch{return null}
}

// Only the independently authenticated moderator can see these suggestions.
// An unknown, sensitive or ambiguous question remains in the private inbox.
// No raw guest text or proposed answer is sent to a speech/model provider here.
export async function draftGalleryGroundedModeration(scope:Scope,deps:Deps) {
  try {
    const auth=await staffOrGuest(scope,deps,'moderator')
    if(!auth)return null
    const {bound}=auth,inbox=await readInbox(bound,deps)
    if(!inbox||!await reconfirmModerator(scope,deps,auth))return null
    return inbox.map(q=>({...q,proposal:proposeGalleryGroundedAnswer(bound.approval,bound.common.p_binding_sha256,q)}))
  }catch{return null}
}

// A moderator may select a proposed fact without entering answer text.
// Re-read the entire durable inbox and regenerate exact speech under the
// current deployment/display/worker binding. Client text, a different fact,
// changed artwork, other occurrence or stale proposal cannot be approved.
export async function completeGalleryGroundedModeration(scope:Scope,input:unknown,deps:Deps) {
  try {
    if(!exact(input,['decisions'])||!Array.isArray(input.decisions)||input.decisions.length>500)return null
    const choices=new Map<string,{sha:string;decision:'approved-for-room'|'held'|'rejected';proposalSha?:string}>()
    for(const q of input.decisions){
      if(!object(q)||!validRef(q.ref)||!validSha(q.sha)||choices.has(q.ref))return null
      if(q.decision==='approved-for-room'){
        if(!exact(q,['ref','sha','decision','proposalSha'])||!validSha(q.proposalSha))return null
        choices.set(q.ref,{sha:q.sha,decision:q.decision,proposalSha:q.proposalSha})
      }else if(exact(q,['ref','sha','decision'])&&(q.decision==='held'||q.decision==='rejected')){
        choices.set(q.ref,{sha:q.sha,decision:q.decision})
      }else return null
    }
    if([...choices.values()].filter(q=>q.decision==='approved-for-room').length>2)return null
    const auth=await staffOrGuest(scope,deps,'moderator')
    if(!auth)return null
    const {bound,actor}=auth,inbox=await readInbox(bound,deps)
    if(!inbox||inbox.length!==choices.size)return null
    const decisions:Array<{ref:string;sha:string;decision:string;answer?:string;answerSha?:string}>=[]
    for(const q of inbox){
      const choice=choices.get(q.ref)
      if(!choice||choice.sha!==q.sha)return null
      const decision={ref:q.ref,sha:q.sha,decision:choice.decision}
      if(choice.decision==='approved-for-room'){
        const p=proposeGalleryGroundedAnswer(bound.approval,bound.common.p_binding_sha256,q)
        if(!p||p.proposalSha!==choice.proposalSha||!textOk(p.answer,600))return null
        decisions.push({...decision,answer:p.answer,answerSha:digest(p.answer)})
      }else decisions.push(decision)
    }
    // Reconfirm roster, moderator and current booking after reading the inbox;
    // the completion RPC checks the same sealed binding and exact question set.
    const latest=await reconfirmModerator(scope,deps,auth)
    if(!latest)return null
    const {data,error}=await deps.db.rpc('cs_complete_gallery_question_inbox',{
      ...args(latest.bound),p_moderator_sha256:galleryModeratorDigest(latest.actor),p_decisions:decisions})
    return !error&&validRef(data)&&latest.bound.ready()&&phase(latest.bound,deps.now(),false)?{reviewRef:data}:null
  }catch{return null}
}

// Every accepted question must have an explicit decision, including held
// or rejected ones. Selected answers are exact moderator-reviewed speech,
// not raw audience prompts to a generative model. Sensitive/private handoffs
// are handled separately; this method never records private rationale.
export async function completeGalleryModeration(scope:Scope,input:unknown,deps:Deps) {
  try {
    if(!exact(input,['decisions'])||!Array.isArray(input.decisions)||input.decisions.length>500)return null
    const decisions:Array<{ref:string;sha:string;decision:string;answer?:string;answerSha?:string}>=[]
    for(const q of input.decisions){
      if(!object(q)||!validRef(q.ref)||!validSha(q.sha))return null
      if(q.decision==='approved-for-room'){
        if(!exact(q,['ref','sha','decision','answer'])||!textOk(q.answer,600))return null
        decisions.push({ref:q.ref as string,sha:q.sha as string,decision:q.decision as string,
          answer:q.answer,answerSha:digest(q.answer)})
      }else{
        if(!exact(q,['ref','sha','decision'])||(q.decision!=='held'&&q.decision!=='rejected'))return null
        decisions.push({ref:q.ref as string,sha:q.sha as string,decision:q.decision})
      }
    }
    if(new Set(decisions.map(q=>q.ref)).size!==decisions.length||
        decisions.filter(q=>q.decision==='approved-for-room').length>2)return null
    const auth=await staffOrGuest(scope,deps,'moderator')
    if(!auth)return null
    const {bound,actor}=auth
    const {data,error}=await deps.db.rpc('cs_complete_gallery_question_inbox',{
      ...args(bound),p_moderator_sha256:galleryModeratorDigest(actor),p_decisions:decisions})
    return !error&&validRef(data)&&bound.ready()&&phase(bound,deps.now(),false)?{reviewRef:data}:null
  }catch{return null}
}

// Worker question phase uses the persisted complete moderation decision.
// No unavailable or unreviewed inbox can turn into an empty fallback.
export async function prepareGalleryQuestionPlan(bound:Bound,db:WorkerDeps['db']) {
  const {data,error}=await db.rpc('cs_prepare_gallery_worker_question_review',{
    ...args(bound),p_moderator_sha256:galleryModeratorDigest(bound.moderator)})
  if(error||!bound.ready()||!exact(data,['compare','questionCount'])||typeof data.compare!=='boolean'||
      typeof data.questionCount!=='number'||![0,1,2].includes(data.questionCount))return null
  return {compare:data.compare,questionCount:data.questionCount}
}

// Opt-in at startup, with an independently authenticated room moderator
// available for accountability. The worker never supplies the review text.
export async function prepareGalleryUnattendedQuestionPlan(bound:Bound,deps:Pick<WorkerDeps,'db'|'now'>,
  recheck:()=>Promise<Bound|null>) {
  try {
    const moderator=galleryModeratorDigest(bound.moderator)
    const eligible=(b:Bound)=>b.ready()&&isCanonicalGalleryArtwork(b.approval)&&
      b.approval.unattendedQuestionPolicy==='canonical-facts-v1'&&
      b.approval.unattendedModeratorSha256===moderator&&galleryModeratorDigest(b.moderator)===moderator&&
      deps.now()>=b.booking.startsAtMs+600000&&deps.now()<b.booking.startsAtMs+840000
    if(!eligible(bound))return null
    const inbox=await readInbox(bound,deps)
    if(!inbox)return null
    const selected=new Set<string>()
    const decisions=inbox.map(q=>{
      const p=proposeGalleryGroundedAnswer(bound.approval,bound.common.p_binding_sha256,q)
      if(p&&selected.size<2&&!selected.has(p.factId)&&textOk(p.answer,600)){
        selected.add(p.factId)
        return {ref:q.ref,sha:q.sha,decision:'approved-for-room',answer:p.answer,answerSha:digest(p.answer)}
      }
      return {ref:q.ref,sha:q.sha,decision:'held'}
    })
    const latest=await recheck()
    if(!latest||!eligible(latest)||latest.receiptId!==bound.receiptId||
      latest.common.p_binding_sha256!==bound.common.p_binding_sha256||
      latest.worker.startupRef!==bound.worker.startupRef||
      latest.worker.trackSidSha256!==bound.worker.trackSidSha256||
      latest.worker.participantSidSha256!==bound.worker.participantSidSha256)return null
    const {data,error}=await deps.db.rpc('cs_prepare_gallery_unattended_question_review',{
      ...args(latest),p_moderator_sha256:moderator,p_policy:'canonical-facts-v1',p_decisions:decisions})
    if(error||!eligible(latest)||!exact(data,['compare','questionCount'])||typeof data.compare!=='boolean'||
      typeof data.questionCount!=='number'||![0,1,2].includes(data.questionCount))return null
    return {compare:data.compare,questionCount:data.questionCount}
  }catch{return null}
}

// Private, exact-session moderator access only. Acknowledgement confirms
// receipt of a handoff, not its resolution or permission to speak it.
export async function readGalleryPrivateQuestionHandoffs(scope:Scope,deps:Deps) {
  try {
    const auth=await staffOrGuest(scope,deps,'moderator',true)
    if(!auth)return null
    const {bound,actor}=auth
    const {data,error}=await deps.db.rpc('cs_read_gallery_private_question_handoffs',{
      ...args(bound),p_moderator_sha256:galleryModeratorDigest(actor)})
    if(error||!Array.isArray(data)||data.length>500||!await reconfirmModerator(scope,deps,auth,true))return null
    const seen=new Set<string>()
    for(const q of data){
      if(!exact(q,['ref','sha','text','acknowledged'])||!validRef(q.ref)||seen.has(q.ref)||!validSha(q.sha)||
        !textOk(q.text,500)||digest(q.text)!==q.sha||typeof q.acknowledged!=='boolean')return null
      seen.add(q.ref)
    }
    return data
  }catch{return null}
}
export async function acknowledgeGalleryPrivateQuestionHandoff(scope:Scope,input:unknown,deps:Deps) {
  try {
    if(!exact(input,['ref','sha'])||!validRef(input.ref)||!validSha(input.sha))return null
    const auth=await staffOrGuest(scope,deps,'moderator',true)
    if(!auth)return null
    const {bound,actor}=auth
    const {data,error}=await deps.db.rpc('cs_acknowledge_gallery_private_question_handoff',{
      ...args(bound),p_moderator_sha256:galleryModeratorDigest(actor),p_question_ref:input.ref,p_question_sha256:input.sha})
    return !error&&['acknowledged','already-acknowledged'].includes(data)&&await reconfirmModerator(scope,deps,auth,true)?data:null
  }catch{return null}
}

// Both reserve and consume reread the immutable selected answer after
// verifying current moderator and confirmed shared track. Only the approved
// answer reaches TTS, never the question or private review metadata.
export async function readGalleryReviewedAnswer(bound:Bound,cue:'question-1'|'question-2',db:WorkerDeps['db']) {
  const {data,error}=await db.rpc('cs_read_gallery_worker_question_answer',{
    ...args(bound),p_moderator_sha256:galleryModeratorDigest(bound.moderator),p_cue:cue})
  if(error||!bound.ready()||!exact(data,['ref','sha','answer','answerSha'])||!validRef(data.ref)||
    !validSha(data.sha)||!validSha(data.answerSha)||!textOk(data.answer,600)||digest(data.answer)!==data.answerSha)return null
  return {approvedSpeech:data.answer,question:{ref:data.ref,reviewedTextSha256:data.sha}}
}
