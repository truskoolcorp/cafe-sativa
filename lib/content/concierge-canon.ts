import { ZARIA_VOICE, zariaChatEnabled } from '@/lib/gallery/zaria'
import { liveGlyphCharacters } from '@/lib/content/glyph-live'
import { PUBLIC_HOST_CHARACTERS } from '@/lib/content/host-portraits'
import type { RoomTextHostId } from '@/lib/concierge/request'
export async function canonicalConciergeHost(host:string, signal?: AbortSignal) {
  if(!Object.prototype.hasOwnProperty.call(PUBLIC_HOST_CHARACTERS,host))return null
  if(host==='zaria'&&!zariaChatEnabled())return null
 const source=await liveGlyphCharacters(signal)
  const id=PUBLIC_HOST_CHARACTERS[host as keyof typeof PUBLIC_HOST_CHARACTERS]
  const row=source.characters.find((c:any)=>c.id===id)
  if(source.live!==true || row?.production_ready!==true || row.rights_status!=='approved' || !row.canonical_context || row.voice_status!=='canonical' || !row.voice_id)return null
  if(host==='zaria'&&row.voice_id!==ZARIA_VOICE.id)return null
  return {id:row.id,context:row.canonical_context,voiceId:row.voice_id}
}

const ROOM_TEXT_CHARACTERS = {
  andromeda: 'andromeda-zouganelis',
  aurelio: 'aurelio',
  zaria: 'zaria-solenne',
} as const satisfies Record<RoomTextHostId, string>

export async function canonicalRoomTextHosts(signal?: AbortSignal) {
  const source = await liveGlyphCharacters(signal)
  const result: Partial<Record<RoomTextHostId, { id: string; context: string }>> = {}
  if (source.live !== true) return result
  for (const [host, id] of Object.entries(ROOM_TEXT_CHARACTERS) as [RoomTextHostId, string][]) {
    const matches = source.characters.filter((row: { id: string }) => row.id === id)
    if (matches.length !== 1) continue
    const row = matches[0]
    if (row.production_ready === true && row.rights_status === 'approved' &&
      typeof row.canonical_context === 'string' && row.canonical_context.trim()) {
      result[host] = { id, context: row.canonical_context }
    }
  }
  return result
}
