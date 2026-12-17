import { debutWork } from '../../app/gallery/debut-work.ts'
import { isCanonicalGalleryArtwork } from './gallery-close-look-grounded-answer.ts'
import { galleryModeratorDigest } from './gallery-close-look-moderation.ts'
import type { readGalleryWorkerSpeechBinding } from './gallery-close-look-worker-startup.ts'

type Bound=NonNullable<Awaited<ReturnType<typeof readGalleryWorkerSpeechBinding>>>
type DB=Parameters<typeof readGalleryWorkerSpeechBinding>[2]['db']
type Cue='first-look'|'guided-look'|'second-look'|'tally'|'question-fallback'|'close'
const fixed={
  'first-look':`Welcome to our Gallery Close Look. I'm Zaria, your Gallery guide. Today we're looking at ${debutWork.title}, credited to ${debutWork.artist_name}. Take a moment with the full image. What caught your eye first: the saxophone, the sunset, or something else? Choose one in the first vote.`,
  'guided-look':`Now let's look more closely. Follow the light from the brass toward the water. Notice where your eyes pause, then return to the saxophone near the open window. Does the light change how you see it? Think of one detail another viewer might have missed.`,
  'second-look':`Let's return to the full artwork. Look again, and choose what catches your eye now: the saxophone, the sunset, or something else. Your second vote can be the same or different. You can also submit one question before the question window closes.`,
  'question-fallback':`Let's take one more look at the contrast between the brass saxophone and the evening light on the water. You might notice the instrument first, or the view through the window. Both are ways of looking; neither tells us what the artist intended.`,
  close:`Thank you for looking closely with me. I hope you noticed something new in ${debutWork.title}. You can revisit this display-only artwork in the Café Sativa Gallery. That brings our fifteen-minute session to a close. Enjoy the rest of your visit.`,
} as const
const exact=(v:unknown,keys:string[]):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)&&
  Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const nonnegative=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
function counts(v:unknown) {
  if(!exact(v,['saxophone','sunset','something-else']))return null
  const a=v.saxophone,b=v.sunset,c=v['something-else']
  if(!nonnegative(a)||!nonnegative(b)||!nonnegative(c)||!Number.isSafeInteger(a+b+c))return null
  return {saxophone:a,sunset:b,other:c,total:a+b+c}
}

// No public event, model calls, guest text, or arbitrary host text enters
// this reader. The closed canonical run card and exact approved artwork
// supply fixed speech; the database supplies only a sealed voting aggregate
// and selected-question count. Every reserve and consume rereads this source.
export async function readGalleryCanonicalCue(bound:Bound,cue:Cue,db:DB,now:()=>number) {
  try {
    if(!bound.ready()||!isCanonicalGalleryArtwork(bound.approval))return null
    if(cue!=='tally'&&cue!=='question-fallback')return fixed[cue]??null
    const {data,error}=await db.rpc('cs_read_gallery_worker_question_summary',{
      ...bound.common,p_startup_ref:bound.worker.startupRef,
      p_participant_sid_sha256:bound.worker.participantSidSha256,p_track_sid_sha256:bound.worker.trackSidSha256,
      p_moderator_sha256:galleryModeratorDigest(bound.moderator)})
    const instant=now(),start=bound.booking.startsAtMs
    if(error||!bound.ready()||!Number.isSafeInteger(instant)||instant<start+600000||instant>=start+840000||
      !exact(data,['occurrenceKey','sealedAtMs','questionCount','counts'])||data.occurrenceKey!==bound.common.p_occurrence_key||
      !nonnegative(data.sealedAtMs)||data.sealedAtMs<start+600000||data.sealedAtMs>instant||
      !nonnegative(data.questionCount)||data.questionCount>2||!exact(data.counts,['first','second']))return null
    const first=counts(data.counts.first),second=counts(data.counts.second)
    if(!first||!second)return null
    if(cue==='question-fallback')return data.questionCount===0?fixed['question-fallback']:null
    if(!first.total||!second.total)return null
    const round=(c:NonNullable<ReturnType<typeof counts>>)=>`${c.saxophone} for the saxophone, ${c.sunset} for the sunset, and ${c.other} for something else`
    return `Here are the two voting rounds. First: ${round(first)}. Second: ${round(second)}. These are aggregate votes, not a record of whether any individual changed their mind. Thank you for sharing what drew your eye.`
  }catch{return null}
}
