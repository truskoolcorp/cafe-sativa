export type Purpose = 'host-dialogue' | 'gallery-walkthrough' | 'ambient-room' | 'scheduled-room-card'
export type Vendor = 'heygen' | 'higgsfield' | 'openart' | 'local'
export type Capability = 'exact-voice-sync' | 'canonical-motion' | 'controlled-walkthrough' | 'deterministic-layout'
export type Job = { purpose:Purpose, canonicalApproved:boolean, voiceApproved:boolean, seconds:number, maxCents:number, now:number }
export type Engine = {
 vendor:Vendor, model:string, capabilities:readonly Capability[], maxSeconds:number,
 // The runtime records the exact connected account, never the chat connector's allowance.
 executable:boolean, approvedScope:boolean, walletVerified:boolean, noWatermark:boolean,
 quoteCents:number, quoteExpires:number, balanceCents:number
}
const preference:Record<Purpose,readonly Vendor[]> = {
 'host-dialogue':['heygen','higgsfield','openart'],
 'gallery-walkthrough':['higgsfield','openart'],
 'ambient-room':['higgsfield','openart','local'],
 'scheduled-room-card':['local']
}
const needs:Record<Purpose, Capability> = {
 'host-dialogue':'exact-voice-sync','gallery-walkthrough':'controlled-walkthrough',
 'ambient-room':'canonical-motion','scheduled-room-card':'deterministic-layout'
}
const nonnegative=(n:number)=>Number.isSafeInteger(n)&&n>=0
export function selectCharacterRender(job:Job, available:readonly Engine[]) {
 if(!job.canonicalApproved || (job.purpose==='host-dialogue'&&!job.voiceApproved) ||
    !nonnegative(job.now)||!nonnegative(job.maxCents)||!nonnegative(job.seconds)||job.seconds===0)
  return {status:'held', reason:'unapproved-or-invalid-input'} as const
 const ranked=preference[job.purpose]
 const candidates=available.filter(e=>ranked.includes(e.vendor)&&e.capabilities.includes(needs[job.purpose])
   && e.executable&&e.approvedScope&&e.noWatermark&&nonnegative(e.maxSeconds)&&e.maxSeconds>=job.seconds
   && nonnegative(e.quoteCents)&&nonnegative(e.quoteExpires)&&e.quoteExpires>job.now&&e.quoteCents<=job.maxCents
   && (e.vendor==='local'?e.quoteCents===0:e.walletVerified&&nonnegative(e.balanceCents)&&e.balanceCents>=e.quoteCents))
 candidates.sort((a,b)=>ranked.indexOf(a.vendor)-ranked.indexOf(b.vendor)||a.quoteCents-b.quoteCents||(a.model<b.model?-1:a.model>b.model?1:0))
 return candidates[0]?{status:'selected',vendor:candidates[0].vendor,model:candidates[0].model,quotedCents:candidates[0].quoteCents} as const:
  {status:'held',reason:'no-eligible-engine'} as const
}
// Do not fall back after an uncertain submission: the first vendor could already be rendering.
export const canSelectAgain=(outcome:'not-submitted'|'submitted'|'uncertain')=>outcome==='not-submitted'
