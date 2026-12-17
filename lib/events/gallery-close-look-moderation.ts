import { createHash } from 'node:crypto'
import { readGalleryWorkerSpeechBinding, type GalleryWorkerSpeechProof } from './gallery-close-look-worker-startup.ts'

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

async function staffOrGuest(scope:Scope,deps:Deps,role:'moderator'|'guest') {
  const session=await deps.authenticate()
  if(!session||!textOk(session.accountRef,256)||!textOk(session.sessionRef,256))return null
  const actor={...session}
  const proof=await deps.readConfirmedWorker()
  if(!proof)return null
  const bound=await readGalleryWorkerSpeechBinding(scope,proof,deps)
  if(!bound||!bound.ready()||!phase(bound,deps.now(),role==='guest'))return null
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
export async function readGalleryModerationInbox(scope:Scope,deps:Deps) {
  try {
    const auth=await staffOrGuest(scope,deps,'moderator')
    if(!auth)return null
    const {bound}=auth
    const {data,error}=await deps.db.rpc('cs_read_gallery_question_inbox',args(bound))
    if(error||!Array.isArray(data)||data.length>500||!bound.ready()||!phase(bound,deps.now(),false))return null
    if(!data.every(q=>exact(q,['ref','sha','text'])&&validRef(q.ref)&&validSha(q.sha)&&
        textOk(q.text,500)&&digest(q.text)===q.sha)||
        new Set(data.map(q=>q.ref)).size!==data.length)return null
    return data.map(q=>({ref:q.ref,sha:q.sha,text:q.text}))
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
