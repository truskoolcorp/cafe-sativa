// Aggregate only. Never persist URLs, visitor IDs, chat or raw provider payloads.
export const AUDIENCE_ROOMS = ['stage','kitchen','bar','gallery','cigar_lounge','community'] as const
export type AudienceRoom = typeof AUDIENCE_ROOMS[number]
export const CAFÉ_BRAND = '7605217'
const DAY = 86400000
// Exact public room landing pages only. Descendants may be private rehearsal,
// checkout, download, order, or unknown dynamic paths. Expanding the allowlist
// requires separate verification of each public editorial route.
const roomPaths = new Map<string, AudienceRoom>([['/stage','stage'],['/kitchen','kitchen'],['/bar','bar'],['/gallery','gallery'],['/cigar-lounge','cigar_lounge'],['/at-the-table','community']])
const empty = () => Object.fromEntries(AUDIENCE_ROOMS.map(room=>[room,0])) as Record<AudienceRoom,number>
const obj = (x: unknown) => x && typeof x==='object' && !Array.isArray(x) ? x as Record<string,unknown> : null
const count = (x: unknown) => {
  if(!(typeof x==='number' || typeof x==='string' && /^\d+(?:\.0+)?$/.test(x))) return null
  const n=Number(x)
  return Number.isSafeInteger(n) && n>=0 && n<=100000000 ? n : null
}
export function audienceWindows(now: Date) {
  const end = Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate())
  const window=(until:number)=>({from:new Date(until-7*DAY).toISOString(),to:new Date(until-1).toISOString()})
  return {recent:window(end),previous:window(end-7*DAY)}
}
// Only an exact canonical website connection is eligible for automated use.
// The provider may otherwise aggregate paths from a preview or another hostname.
export function verifiedAudienceBrand(data: unknown) {
  const rows=Array.isArray(data)?data:obj(data)?.data
  if(!Array.isArray(rows)) return false
  const found=rows.map(obj).filter(x=>String(x?.id)===CAFÉ_BRAND)
  if(found.length!==1 || String(found[0]?.userId)!=='4174093') return false
  const web=obj(found[0]?.networksData)?.webData
  return web==='https://www.cafe-sativa.com' || web==='https://www.cafe-sativa.com/'
}
export type AudienceWindow = { pageViews:number; visits:number; rooms:Record<AudienceRoom,number>; kitchenBar:number }
// Metricool's website evolution and page connectors have independent row counts.
// A truncated, duplicated or incomplete table must not be interpreted as zero.
export function readAudienceWindow(input:unknown, window:{from:string;to:string}):AudienceWindow|null {
  const data=obj(input), headers=data?.headers, rows=data?.rows
  if(!Array.isArray(headers)||headers.length!==2||!Array.isArray(rows)||rows.length>10000)return null
  const expected=[['WTEV01','WTEV02','evdate'],['WTPA01','WTPA02']]
  const counts=headers.map((value,i)=>{
    const h=obj(value)
    return JSON.stringify(h?.columns)===JSON.stringify(expected[i]) ? count(h?.rowCount) : null
  })
  if(counts[0]!==7 || counts[1]===null || rows.length!==7+counts[1])return null
  const start=Date.parse(window.from), end=Date.parse(window.to)
  if(!Number.isFinite(start)||end!==start+7*DAY-1||start%DAY!==0)return null
  const dates=new Set(Array.from({length:7},(_,i)=>new Date(start+i*DAY).toISOString().slice(0,10).replaceAll('-','')))
  let pageViews=0,visits=0
  for(const row of rows.slice(0,7)){
    if(!Array.isArray(row)||row.length!==3||!dates.delete(String(row[2])))return null
    const pv=count(row[0]), v=count(row[1])
    if(pv===null||v===null||v>pv)return null
    pageViews+=pv;visits+=v
  }
  const seen=new Set<string>(),rooms=empty()
  let sum=0,kitchenBar=0
  for(const row of rows.slice(7)){
    if(!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||row[0].length>2000||seen.has(row[0]))return null
    seen.add(row[0]);const n=count(row[1]);if(n===null)return null
    sum+=n
    const path=row[0]
    // No query strings, arbitrary event slugs, private or preview paths.
    // Keep the cross-room series distinct rather than counting it twice.
    if(path==='/events/kitchen-and-bar') kitchenBar+=n
    else {
      const room=roomPaths.get(path)
      if(room)rooms[room]+=n
    }
  }
  if(sum!==pageViews)return null
  return {pageViews,visits,rooms,kitchenBar}
}

export type AudienceInventory = {site_category:string|null;site_key:string|null;status:string;published_at:string|null;title:string|null}
// The server may cap returned rows below the requested limit. Require the
// exact count from the same query, even when the response is empty.
export function completeAudienceInventory(data:unknown,total:unknown): data is AudienceInventory[] {
  return Array.isArray(data) && typeof total==='number' && Number.isSafeInteger(total) && total>=0 && total<=1000 && data.length===total
}
type Brief = {title:string;copy:string;agent:string}
const briefs:Record<AudienceRoom,Brief[]> = {
  stage:[{title:'Make a three-minute open-mic set your own',agent:'ahnika',copy:'Choose one song, poem or story and decide what you want the audience to feel. Rehearse a clear opening line, keep the middle focused and finish with one memorable image. Try timing yourself for three minutes, then ask a friend what stayed with them. This is a practice guide, not a booked performance.'}],
  kitchen:[{title:'Build a Mediterranean pantry meal',agent:'commander',copy:'Start with a pulse or grain, add something bright such as lemon, then a savory ingredient such as tomatoes or olives. Finish with herbs and a contrasting texture. Taste before seasoning. Build your own combination from what you already have, and pair it with an alcohol-free spritz.'}],
  bar:[{title:'Find the balance in an alcohol-free spritz',agent:'commander',copy:'Start with a chilled sparkling base. Add citrus a little at a time, then a touch of sweetness if needed. Smell a sprig of mint or rosemary before adding it. Compare two small glasses with different citrus levels and choose the balance you enjoy.'}],
  gallery:[{title:'A close look: read a work of art in three passes',agent:'commander',copy:'First notice the shapes, light and colors without looking for a meaning. Next follow the edges and textures that draw your eye. Finally ask what mood or memory the work evokes. There is no single correct answer; write down one detail you would like to revisit.'}],
  cigar_lounge:[{title:'A lounge conversation: describe craft without jargon',agent:'laviche',copy:'Explore how makers talk about materials, construction and regional traditions. Compare the language of two maker descriptions, distinguish a documented detail from a personal impression, and keep a note of the questions you would ask an artisan. This is an educational discussion, not a tasting or a product offer.'}],
  community:[{title:'At the Table: the places that make us feel welcome',agent:'laviche',copy:'Think of a place where you felt comfortable joining a conversation. Was it the music, the layout, a kind introduction or simply being listened to? Write down one detail you would bring into a gathering of your own. Invite someone to share their answer and make space for a different perspective.'}],
}
// A small sample is a question, not proof of popularity. Prefer the least
// recently served room for exploration, with bounded preference for actual
// comparable traffic share once the sample is adequate. Never rank by raw
// visitor identities, fabricated retention, or unconfirmed external trends.
export function chooseAudienceDraft(recent:AudienceWindow, previous:AudienceWindow, inventory:readonly AudienceInventory[], now:Date) {
  const week=new Date(now.getTime()-(now.getUTCDay()+6)%7*DAY).toISOString().slice(0,10)
  const key='audience-week:'+week
  if(inventory.some(x=>x.site_key===key || x.site_key?.startsWith('audience-week:') && ['pending_approval','approved','scheduled'].includes(x.status)))return null
  const total=(a:AudienceWindow)=>Object.values(a.rooms).reduce((s,n)=>s+n,0)+a.kitchenBar
  const qualified=recent.visits>=50&&previous.visits>=50&&total(recent)>=50&&total(previous)>=50
  const ranked=AUDIENCE_ROOMS.flatMap(room=>{
    const items=inventory.filter(x=>x.site_category===room)
    if(items.some(x=>['pending_approval','approved','scheduled'].includes(x.status)))return []
    const brief=briefs[room].find(b=>!items.some(x=>x.title===b.title))
    if(!brief)return []
    const latest=Math.max(0,...items.filter(x=>x.status==='published'&&x.published_at).map(x=>Date.parse(x.published_at!)).filter(Number.isFinite))
    const days=latest?Math.max(0,Math.floor((now.getTime()-latest)/DAY)):365
    const growth=qualified&&recent.rooms[room]>=10&&previous.rooms[room]>=5?(recent.rooms[room]/total(recent)-previous.rooms[room]/total(previous)):0
    const score=Math.min(days,90)+Math.max(-10,Math.min(10,growth*50))
    return [{room,brief,score,days,growth}]
  }).sort((a,b)=>b.score-a.score)
  const chosen=ranked[0]
  if(!chosen)return null
  return {site_key:key,site_category:chosen.room,title:chosen.brief.title,copy_draft:chosen.brief.copy,agent:chosen.brief.agent,
    channel:'lounge_announcement',status:'pending_approval',scheduled_at:now.toISOString(),
    decision_notes:`Audience exploration; ${qualified?'comparable room traffic eligible for bounded prioritization':'insufficient room traffic for demand ranking'}; room views ${previous.rooms[chosen.room]} → ${recent.rooms[chosen.room]}. Gap: ${chosen.days} days since published feature (365 means no record). Views are not dwell time or repeat visitors. Review source, originality, accuracy and release before public use.`}
}
