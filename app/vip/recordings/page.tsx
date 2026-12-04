'use client'
import { useEffect,useState } from 'react'
import Link from 'next/link'
import { createReplaySelection } from '@/lib/events/vip-replay-selection'

const replayId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i

type Replay={id:string;title:string;description:string|null;release_at:string}
export default function VIPReplaysPage(){
 const [requested,setRequested]=useState<string|null>(null)
 const [signInRequired,setSignInRequired]=useState(false)
 const [items,setItems]=useState<Replay[]>([])
 const [entitled,setEntitled]=useState<boolean|null>(null)
 const [message,setMessage]=useState('Checking your membership and approved recordings…')
 const [selection]=useState(createReplaySelection)
 const [playback,setPlayback]=useState<{ id:string; url:string }|null>(null)
 useEffect(()=>{
  let active=true
  const show=new URLSearchParams(window.location.search).get('show')
  const target=show && replayId.test(show) ? show.toLowerCase() : null
  setRequested(target)
  fetch('/api/account/replays',{cache:'no-store'}).then(async r=>{
   if(!active)return
   if(r.status===401){setSignInRequired(true);setMessage('');return}
   const body=await r.json()
   if(!active)return
   if(!r.ok)throw Error(body.error||'Unable to load recordings')
   const catalog:Replay[]=body.items||[]
   const match=target ? catalog.find(item=>item.id===target) : undefined
   setEntitled(body.entitled)
   setItems(match ? [match,...catalog.filter(item=>item.id!==target)] : catalog)
   setMessage('')
  }).catch(e=>{if(active)setMessage(e instanceof Error?e.message:'Replay library unavailable')})
  return()=>{active=false;selection.cancel()}
 },[selection])
 function play(id:string){
  setPlayback(null)
  setMessage('Checking replay access…')
  return selection.select(async signal=>{
   const r=await fetch('/api/account/replays?play='+encodeURIComponent(id),{cache:'no-store',signal})
   const body=await r.json()
   if(!r.ok || typeof body.url!=='string' || !body.url)throw Error(body.error||'Replay unavailable')
   return {id,url:body.url as string}
  },selected=>{
   setPlayback(selected)
   setMessage('Playback link is temporary; reopen this replay if it expires.')
  },error=>setMessage(error instanceof Error?error.message:'Replay unavailable'))
 }
 const returnTo=requested ? `/vip/recordings?show=${encodeURIComponent(requested)}` : '/vip/recordings'
 return <main className="min-h-screen bg-background pt-24 pb-16"><div className="max-w-4xl mx-auto px-4">
  <p className="text-xs uppercase tracking-widest text-primary font-semibold">Your Café Sativa</p><h1 className="font-heading text-4xl font-bold mt-3">VIP past recordings</h1>
  <p className="mt-3 text-muted-foreground">Watch released recordings included with an active VIP membership. Unapproved or unreleased sessions are never listed.</p>
  <Link href="/account" className="inline-block mt-5 text-primary underline">← Your Dashboard</Link>
  {message && <p role="status" className="mt-6 text-sm text-muted-foreground">{message}</p>}
  {signInRequired && <p className="mt-6 rounded-xl border border-border p-6"><Link href={`/auth/signin?next=${encodeURIComponent(returnTo)}`} className="text-primary underline">Sign in to open VIP recordings</Link>{' · '}<Link href="/membership" className="text-primary underline">Explore VIP membership</Link></p>}
  {entitled===true && requested && !items.some(item=>item.id===requested) && <p role="status" className="mt-6 text-sm text-muted-foreground">That recording isn’t currently available in your library.</p>}
  {entitled===false && <p className="mt-6 rounded-xl border border-border p-6">VIP access is required for this library. <Link href="/membership" className="text-primary underline">View membership options</Link>.</p>}
  {entitled===true && !items.length && <p className="mt-6 rounded-xl border border-border p-6">Our first live-event recordings are still ahead. When a Café Sativa event is recorded, reviewed, and approved for VIP release, you will find it here. Your membership access is recognized.</p>}
  {entitled===true && items.length>0 && <div className="mt-6 space-y-4">{items.map(item=><article key={item.id} className="rounded-xl border border-border bg-card p-5">{requested===item.id && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-primary">Selected replay</p>}<h2 className="font-heading text-xl font-bold">{item.title}</h2>{item.description&&<p className="mt-2 text-sm text-muted-foreground">{item.description}</p>}<p className="mt-2 text-xs text-muted-foreground">Released {new Date(item.release_at).toLocaleDateString()}</p><button className="mt-3 text-primary underline" onClick={()=>void play(item.id)}>Watch recording</button>{playback?.id===item.id && <video key={playback.url} className="w-full mt-4 rounded-lg" controls preload="metadata" src={playback.url}/>}</article>)}</div>}
 </div></main>
}
