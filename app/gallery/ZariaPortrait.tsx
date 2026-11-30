'use client'
import Image from 'next/image'
import {useState} from 'react'
import { ZARIA_DISPLAY_PORTRAIT } from '@/lib/gallery/zaria'
export default function ZariaPortrait() {
 const [attempt,setAttempt]=useState(0)
 return <div className="absolute inset-y-0 right-0 w-[44%] overflow-hidden border-l border-border bg-card">
  {attempt >= 2 ? <p role="status" className="p-5 text-muted-foreground">Zaria’s portrait is temporarily unavailable.</p> :
   <Image alt="Zaria Solenne, Café Sativa Gallery curator" key={attempt} src={attempt === 0 ? ZARIA_DISPLAY_PORTRAIT : ZARIA_DISPLAY_PORTRAIT+'?retry=1'} fill unoptimized sizes="(max-width:768px) 44vw, 320px" priority className="object-cover object-[center_28%]" onError={()=>setAttempt(previous=>previous===attempt ? previous+1 : previous)}/>}
 </div>
}
