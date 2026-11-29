import { loadZariaGallery, zariaGalleryGroundRules } from './zaria-catalog'
export async function zariaGrounding(selection: unknown) {
 const gallery=await loadZariaGallery(selection)
 return {...gallery,liveProgramming:zariaGalleryGroundRules+'\nGallery catalogue: '+gallery.context}
}

type HistoryMessage = {role:string;content:string;created_at:string}
type VoiceHistoryRow = {utterance:string;speech:string|null;created_at:string}
type Admin = ReturnType<typeof import('@/lib/supabase/admin').createAdminClient>

// Call only after verifying ownership of the active Zaria conversation.
// Scope to BOTH conversation and owner, never a grant nonce or user alone.
// Separate ledgers preserve replay/usage accounting; pending turns are excluded.
export async function loadZariaVoiceHistory(db:Admin,environment:'production'|'preview',userId:string,conversationId:string) {
 const table=environment==='production'?'zaria_voice_turns':'zaria_preview_voice_turns'
 return db.from(table).select('utterance,speech,created_at').eq('conversation_id',conversationId).eq('user_id',userId)
  .not('speech','is',null).order('created_at',{ascending:false}).order('event_id',{ascending:false}).limit(7)
}

export function mergeZariaVoiceHistory(text:HistoryMessage[],voice:VoiceHistoryRow[]):HistoryMessage[] {
 const rows:HistoryMessage[]=[...text]
 for(const turn of [...voice].reverse()) {
  if(typeof turn.speech!=='string'||!turn.speech.trim())continue
  rows.push({role:'user',content:turn.utterance,created_at:turn.created_at},
   {role:'assistant',content:turn.speech,created_at:turn.created_at})
 }
 return rows.sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at))
}
