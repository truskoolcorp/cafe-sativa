import { debutWork } from '../../app/gallery/debut-work.ts'
import { isCanonicalGalleryArtwork } from './gallery-close-look-grounded-answer.ts'
import { closeLookState } from './gallery-close-look.ts'

export type GalleryVerifiedDisplay={path:string;sha256:string;title:string;credit:string;description:string}
type Approval=Parameters<typeof isCanonicalGalleryArtwork>[0]

// Only the editorial display derivative bound by the existing protected
// booking/worker readback. No private master, checkout or arbitrary URL.
export function galleryPresentationArtwork(a:Approval):GalleryVerifiedDisplay|null{
  if(!isCanonicalGalleryArtwork(a))return null
  return {path:debutWork.primary_image_url,sha256:a.displaySha256,title:debutWork.title,
    credit:debutWork.artist_name,description:debutWork.description}
}

export function validGalleryPresentationArtwork(a:unknown):a is GalleryVerifiedDisplay{
  if(!a||typeof a!=='object'||Array.isArray(a))return false
  const v=a as Record<string,unknown>
  return Object.keys(v).length===5&&v.path===debutWork.primary_image_url&&typeof v.sha256==='string'&&/^[0-9a-f]{64}$/.test(v.sha256)&&
    v.title===debutWork.title&&v.credit===debutWork.artist_name&&v.description===debutWork.description
}

// The DB chooses elapsed time and lease under the same admission lock as
// votes. No browser clock or client-selected phase can change the program.
// Include the intake cutoff at minute nine and the close phase at minute 14.
const cutoffs=[120000,360000,540000,600000,840000,900000]
export function galleryPresentationState(input:unknown,role:'guest'|'moderator',artwork:GalleryVerifiedDisplay){
  if(!input||typeof input!=='object'||Array.isArray(input)||!validGalleryPresentationArtwork(artwork))return null
  const v=input as Record<string,unknown>
  if(Object.keys(v).length!==7||v.role!==role||typeof v.elapsedMs!=='number'||!Number.isSafeInteger(v.elapsedMs)||
    v.elapsedMs<0||v.elapsedMs>=900000||typeof v.validForMs!=='number'||!Number.isSafeInteger(v.validForMs)||v.validForMs<=0||
    typeof v.audioValidForMs!=='number'||!Number.isSafeInteger(v.audioValidForMs)||v.audioValidForMs<v.validForMs||
    v.audioValidForMs>Math.min(25000,900000-v.elapsedMs))return null
  const elapsed=v.elapsedMs, next=cutoffs.find(t=>t>elapsed)
  if(next===undefined||v.validForMs>Math.min(25000,next-elapsed))return null
  const phase=closeLookState(0,elapsed)
  if(!('vote' in phase))return null
  const round=role==='guest'?phase.vote:null,questionOpen=role==='guest'&&elapsed<540000,handoffOpen=role==='moderator'&&elapsed>=600000
  if(v.round!==round||v.questionOpen!==questionOpen||v.handoffOpen!==handoffOpen)return null
  return {role,round,questionOpen,handoffOpen,phase:phase.phase,validForMs:v.validForMs,audioValidForMs:v.audioValidForMs,artwork}
}
