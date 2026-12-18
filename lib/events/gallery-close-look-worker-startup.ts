import { createHash } from 'node:crypto'
import type { AgentDispatchClient } from 'livekit-server-sdk'
import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryVoiceOccurrence } from './gallery-close-look-dispatch.ts'
import { resolveProtectedGalleryCloseLookBooking } from './gallery-close-look-protected-booking.ts'
import { readProtectedGalleryRoomReadiness } from './gallery-close-look-roster.ts'
import { readyToOpen, readyDuringGalleryEvent } from './gallery-close-look-opening.ts'

type Scope = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[0] & Readonly<{
  occurrenceKey: string; roomId: string; approvalRef: string
  // Exact independently approved isolated provider target; never default to production.
  agentName: string; agentDeployment: string
}>
type Approval = NonNullable<Parameters<typeof resolveProtectedGalleryCloseLookBooking>[1]>
type Dependencies = Parameters<typeof resolveProtectedGalleryCloseLookBooking>[2] &
  Parameters<typeof readProtectedGalleryRoomReadiness>[2] & Readonly<{
  db: Pick<SupabaseClient,'rpc'|'from'>
  dispatchService: Pick<AgentDispatchClient,'listDispatch'>
  readApproval: () => Promise<Approval | null>
}>
type Request = Readonly<{action:'join'; jobId:string}> | Readonly<{
  action:'publish'; jobId:string; startupRef:string; participantSid:string
}> | Readonly<{action:'confirm'; jobId:string; startupRef:string; participantSid:string; trackSid:string}>
export type GalleryWorkerSpeechProof = Readonly<{jobId:string;startupRef:string;participantSid:string;trackSid:string}>
type EvidenceRequest = Request | ({action:'speech'} & GalleryWorkerSpeechProof)
type JobBinding = Readonly<{receiptId:string;jobId:string;workerId:string;identity:string;roomSid:string;startedAt:string}>
const REF = /^[\x21-\x7e]{1,256}$/
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const ref = (v:unknown):v is string => typeof v==='string' && REF.test(v)
const zero = (v:unknown) => v===BigInt(0) || v===0
const positiveInstant = (v:unknown) => (typeof v==='bigint' && v>BigInt(0)) || (typeof v==='number' && Number.isSafeInteger(v) && v>0)
const digest = (v:unknown) => createHash('sha256').update(JSON.stringify(v),'utf8').digest('hex')

// Only list the exact room's provider dispatches, never create/repair/retry.
// LiveKit proto enum JT_ROOM=0, JS_RUNNING=1; require one matching current
// room job and actual assigned identity. Metadata is deliberately ignored.
// https://docs.livekit.io/reference/agents/agent-dispatch-service-api/
async function readJob(scope:Scope, receiptId:string, jobId:string, deps:Dependencies):Promise<JobBinding|null> {
  const rows=await deps.dispatchService.listDispatch(scope.roomId)
  if (!Array.isArray(rows) || rows.length!==1) return null
  const d=rows[0]
  if (!d || d.id!==receiptId || d.room!==scope.roomId || d.agentName!==scope.agentName ||
      !('deployment' in d) || d.deployment!==scope.agentDeployment || !d.state || !zero(d.state.deletedAt) ||
      !Array.isArray(d.state.jobs) || d.state.jobs.length!==1) return null
  const j=d.state.jobs[0], s=j?.state
  if (!j || j.id!==jobId || j.dispatchId!==receiptId || j.agentName!==scope.agentName ||
      j.type!==0 || j.room?.name!==scope.roomId || !ref(j.room.sid) || !('enableRecording' in j) || j.enableRecording!==false ||
      !s || s.status!==1 || !ref(s.workerId) || !ref(s.participantIdentity) ||
      !positiveInstant(s.startedAt) || !zero(s.endedAt)) return null
  return {receiptId,jobId,workerId:s.workerId,identity:s.participantIdentity,roomSid:j.room.sid,startedAt:String(s.startedAt)}
}

// Call only after the occurrence-scoped HMAC transport authenticates the
// request. No route, job registration, credential or provider mutation here.
// The DB clock and immutable reservation authorize one join and one publish;
// an ambiguous response/crash cannot release or renew a startup claim.
async function readWorkerEvidence(scope:Scope, req:EvidenceRequest, deps:Dependencies) {
  try {
    const c={...scope}, r={...req}
    if (c.environment!=='preview' || c.enabled!==true || !ref(c.approvalRef) ||
        !ref(c.agentName) || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(c.agentDeployment) ||
        c.agentDeployment==='production' || !ref(r.jobId) ||
        (r.action!=='join' && r.action!=='publish' && r.action!=='confirm' && r.action!=='speech') ||
        (r.action!=='join' && (!UUID.test(r.startupRef) || !ref(r.participantSid))) ||
        ((r.action==='confirm' || r.action==='speech') && !ref(r.trackSid))) return null
    const current=await deps.readApproval()
    if (!current || current.approvalRef!==c.approvalRef) return null
    const approval={...current}
    const booking=await resolveProtectedGalleryCloseLookBooking(c,approval,deps)
    const occurrence=booking && galleryVoiceOccurrence(booking)
    if (!booking || !occurrence || occurrence.key!==c.occurrenceKey || occurrence.room!==c.roomId ||
        deps.now()<occurrence.startsAtMs || deps.now()>=(r.action==='speech'?approval.closesAtMs:occurrence.startsAtMs+120000)) return null
    const receipt=await deps.db.from('cs_gallery_voice_dispatches').select('provider_receipt_id')
      .eq('occurrence_key',occurrence.key).maybeSingle()
    if (receipt.error || !receipt.data || !ref(receipt.data.provider_receipt_id)) return null
    const receiptId=receipt.data.provider_receipt_id
    const before=await readJob(c,receiptId,r.jobId,deps)
    if (!before) return null
    const readiness=await readProtectedGalleryRoomReadiness(booking,approval,deps,
      r.action==='join'?undefined:{identity:before.identity,sid:r.participantSid,
        trackSid:r.action==='confirm'||r.action==='speech'?r.trackSid:undefined})
    const ready=()=> (r.action==='speech'?readyDuringGalleryEvent:readyToOpen)(approval,occurrence,readiness,deps.now())
    if (!readiness || !ready()) return null
    if (approval.unattendedQuestionPolicy &&
        digest([readiness.moderator.accountRef,readiness.moderator.sessionRef])!==approval.unattendedModeratorSha256) return null
    const after=await readJob(c,receiptId,r.jobId,deps)
    if (!after || digest(after)!==digest(before)) return null
    const final=await deps.readApproval()
    if (!final || !Object.keys(approval).every(k=>final[k as keyof Approval]===approval[k as keyof Approval]) ||
        final.unattendedQuestionPolicy!==approval.unattendedQuestionPolicy ||
        final.unattendedModeratorSha256!==approval.unattendedModeratorSha256 ||
        !ready()) return null
    const binding=digest([c.occurrenceKey,c.roomId,c.approvalRef,c.approvedDatabaseRef,c.deploymentId,c.siteCommit,
      c.workerVersion,c.agentName,c.agentDeployment,approval.eventId,approval.slug,approval.venueRoomId,
      approval.doorsAtMs,approval.startsAtMs,approval.closesAtMs,approval.artworkSlug,approval.displayPath,
      approval.displaySha256,approval.approvedVoiceId,before,readiness.capacity.reservationRef,
      ...(approval.unattendedQuestionPolicy?[approval.unattendedQuestionPolicy,approval.unattendedModeratorSha256]:[])])
    const common={p_occurrence_key:occurrence.key,p_receipt_id:receiptId,p_binding_sha256:binding}
    return {booking,approval,receiptId,common,ready,moderator:readiness.moderator,guests:readiness.guests,providerRoster:readiness.providerRoster}
  } catch { return null }
}

export async function authorizeGalleryWorkerStartup(scope:Scope, req:Request, deps:Dependencies) {
  try {
    const r={...req}, evidence=await readWorkerEvidence(scope,r,deps)
    if (!evidence || !evidence.ready()) return null
    const {common,ready}=evidence
    if (r.action==='join') {
      const {data,error}=await deps.db.rpc('cs_claim_gallery_worker_startup',common)
      if (error || typeof data!=='string' || !UUID.test(data) || !ready()) return null
      return {startupRef:data}
    }
    if (r.action==='confirm') {
      const {data,error}=await deps.db.rpc('cs_confirm_gallery_worker_track',{
        ...common,p_startup_ref:r.startupRef,p_participant_sid_sha256:digest(r.participantSid),p_track_sid_sha256:digest(r.trackSid),
      })
      return !error && data===true && ready()?{confirmed:true}:null
    }
    const {data,error}=await deps.db.rpc('cs_consume_gallery_worker_startup',{
      ...common,p_startup_ref:r.startupRef,p_participant_sid_sha256:digest(r.participantSid),
    })
    if (error || data!==true || !ready()) return null
    return {publish:true}
  } catch { return null }
}

// Both speech operations independently re-resolve the actual joined worker,
// its one sealed track, two distinct authorized guests, staff and capacity.
// The resulting binding is checked atomically with the speech RPC, not merely
// in this read-only adapter. No startup proof is accepted from metadata.
export async function readGalleryWorkerSpeechBinding(scope:Scope, proof:GalleryWorkerSpeechProof, deps:Dependencies) {
  const r={...proof,action:'speech' as const}
  const evidence=await readWorkerEvidence(scope,r,deps)
  if (!evidence || !evidence.ready()) return null
  return {...evidence,worker:{startupRef:r.startupRef,bindingSha256:evidence.common.p_binding_sha256,
    participantSidSha256:digest(r.participantSid),trackSidSha256:digest(r.trackSid)}}
}
