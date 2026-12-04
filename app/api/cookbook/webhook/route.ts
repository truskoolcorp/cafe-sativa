import type Stripe from 'stripe'
import { commerceConfig, NO_STORE } from '@/lib/cookbook/policy'
import { applySignedCookbookEvent } from '@/lib/cookbook/webhook'
import { stripeClient } from '@/lib/cookbook/server'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const response=(status:number)=>new Response(null,{status,headers:NO_STORE})

export async function POST(request:Request) {
  const c=commerceConfig(process.env,request.url)
  const signature=request.headers.get('stripe-signature')
  if(!c || c.live) return response(503)
  if(!signature||signature.length>4096) return response(400)
  const stripe=stripeClient(c)
  let event:Stripe.Event
  try {
    const declared=Number(request.headers.get('content-length')??0)
    if(!Number.isFinite(declared)||declared>262144) return response(413)
    const reader=request.body?.getReader()
    if(!reader) return response(400)
    const chunks:Buffer[]=[]
    let total=0
    try {
      while(true){
        const {done,value}=await reader.read()
        if(done) break
        total+=value.byteLength
        if(total>262144){await reader.cancel();return response(413)}
        chunks.push(Buffer.from(value))
      }
    }finally{reader.releaseLock()}
    event=stripe.webhooks.constructEvent(Buffer.concat(chunks,total),signature,c.secret)
  }catch{return response(400)}
  return applySignedCookbookEvent(event,c)
}
