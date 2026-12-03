type AudienceState = 'available'|'no_rows'|'unavailable'
export type AudienceRow = {kind:'Instagram Reel'|'YouTube video'; id:string; url:string|null; views:number|null; averageSeconds:number|null; watchMinutes:number|null}
export type AudienceSource = {status:AudienceState; rows:AudienceRow[]}
export type SpendCoverage = 'rows_returned'|'no_rows'|'unavailable'
const zone='America/Chicago'
const dparts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'})
const offset=new Intl.DateTimeFormat('en-US',{timeZone:zone,timeZoneName:'longOffset'})
function bound(date:string,end:boolean) {
 const time=end?'23:59:59':'00:00:00'
 const guess=new Date(date+'T'+(end?'23:59:59':'05:00:00')+'Z')
 const a=offset.formatToParts(guess).find(p=>p.type==='timeZoneName')?.value?.slice(3)
 if(!a||!/^[-+]\d\d:\d\d$/.test(a))throw Error('Missing Dallas timezone offset')
 const at=new Date(date+'T'+time+a)
 const b=offset.formatToParts(at).find(p=>p.type==='timeZoneName')?.value?.slice(3)
 if(!b||!/^[-+]\d\d:\d\d$/.test(b))throw Error('Missing Dallas timezone offset')
 return date+'T'+time+b
}
export function completedDallasWindow(now:Date,days:number) {
 const parts=Object.fromEntries(dparts.formatToParts(now).map(p=>[p.type,p.value]))
 const today=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day))
 const date=(n:number)=>new Date(today-n*86400000).toISOString().slice(0,10)
 const start=date(days),end=date(1)
 return {start,end,from:bound(start,false),to:bound(end,true)}
}
const record=(v:unknown):Record<string,unknown>|null => v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:null
const qty=(v:unknown)=>{
  const n=typeof v==='number'?v:typeof v==='string'&&/^-?\d+(?:\.\d+)?$/.test(v)?Number(v):null
  return n!==null&&Number.isFinite(n)&&Math.abs(n)<=Number.MAX_SAFE_INTEGER?n:null
}
export const missingAudience=():AudienceSource=>({status:'unavailable',rows:[]})
export function parseAudience(input:unknown,network:'yt'|'ig'):AudienceSource {
 const rows=record(input)?.rows
 if(!Array.isArray(rows)||rows.length>500)return missingAudience()
 if(!rows.length)return {status:'no_rows',rows:[]}
 const found:AudienceRow[]=[],seen=new Set<string>()
 for(const row of rows) {
   if(!Array.isArray(row)||row.length!==5||typeof row[0]!=='string')return missingAudience()
   const [id,link,v,a,w]=row
   if((network==='yt'?!/^[A-Za-z0-9_-]{11}$/.test(id):!/^\d{5,24}$/.test(id))||seen.has(id))return missingAudience()
   seen.add(id)
   let url=null
   if(network==='yt')url='https://www.youtube.com/watch?v='+id
   else if(typeof link==='string'&&/^https:\/\/www\.instagram\.com\/(?:reel|p)\/[A-Za-z0-9_-]+\/?$/.test(link))url=link
   const views=qty(v),avg=qty(a),watch=qty(w)
   if(views===null&&avg===null&&watch===null)continue
   found.push({kind:network==='yt'?'YouTube video':'Instagram Reel',id,url,views:views!==null&&Number.isSafeInteger(views)?views:null,averageSeconds:avg!==null&&avg>=0?avg:null,watchMinutes:watch!==null&&watch>=0?(network==='ig'?watch/60:watch):null})
 }
 if(!found.length)return missingAudience()
 return {status:'available',rows:found.sort((a,b)=>(b.watchMinutes??-1)-(a.watchMinutes??-1)).slice(0,8)}
}
export function parseSpendCoverage(input:unknown):SpendCoverage {
 const rows=record(input)?.rows
 if(!Array.isArray(rows)||rows.length>500)return 'unavailable'
 if(!rows.length)return 'no_rows'
 // The provider field does not carry account currency or paid conversion evidence. Never sum or label an amount from these rows.
 return rows.every(row=>Array.isArray(row)&&row.length===1&&qty(row[0])!==null)?'rows_returned':'unavailable'
}
export type CurrencySpend = {status:'verified'; currency:string;cents:number}|{status:'no_rows'|'incomplete'|'unavailable'}
export function parseCurrencySpend(input:unknown):CurrencySpend {
 const rows=record(input)?.rows
 if(!Array.isArray(rows)||rows.length>500)return {status:'unavailable'}
 if(!rows.length)return {status:'no_rows'}
 let currency:string|undefined,cents=0
 const ids=new Set<string>()
 for(const row of rows) {
   if(!Array.isArray(row)||row.length!==3||typeof row[0]!=='string'||!/^\d{5,24}$/.test(row[0])||ids.has(row[0])||
     typeof row[1]!=='string'||!/^[A-Z]{3}$/.test(row[1]))return {status:'incomplete'}
   // Report only USD-cent data with defined units; no implicit exchange-rate conversions.
   if(row[1]!=='USD'||(currency&&currency!==row[1]))return {status:'incomplete'}
   const amount=qty(row[2]),minor=amount===null?null:Math.round(amount*100)
   if(amount===null||minor===null||!Number.isSafeInteger(minor)||minor<0||Math.abs(amount*100-minor)>.00001||!Number.isSafeInteger(cents+minor))return {status:'incomplete'}
   ids.add(row[0]);currency=row[1];cents+=minor
 }
 return currency?{status:'verified',currency,cents}:{status:'incomplete'}
}
