import type Stripe from 'stripe'
import { commerceConfig, matchesEnvironment, NO_STORE, SKU, validSession, UUID } from '@/lib/cookbook/policy'
import { db, observe, stripeClient, verifiedAccount, type Order } from '@/lib/cookbook/server'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const response=(status:number)=>new Response(null,{status,headers:NO_STORE})
const incomingTypes=new Set(['checkout.session.completed','checkout.session.expired','charge.refunded'])
const relevant=(m:Stripe.Metadata|null|undefined)=>m?.kind==='cookbook_order' && m.sku===SKU && UUID.test(m.order_id??'')
const intentId=(value:string|{id:string}|null)=>typeof value==='string'?value:value?.id

export async function POST(request:Request) {
  const c=commerceConfig(process.env,request.url)
  const signature=request.headers.get('stripe-signature')
  if(!c) return response(503)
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
  if(event.livemode!==c.live || (event.account && event.account!==c.merchant)) return response(400)
  if(!incomingTypes.has(event.type)) return response(204)
  try {
    if(!(await verifiedAccount(stripe,c))) return response(503)
    let meta:Stripe.Metadata|null
    let sessionId:string|null=null, paymentId:string|null=null
    let action:'expire'|'paid'|'refund'
    let s:Stripe.Checkout.Session|undefined
    let pi:Stripe.PaymentIntent|undefined
    if(event.type==='charge.refunded'){
      const charge=event.data.object
      if(!charge.refunded || charge.amount_refunded!==charge.amount) return response(204)
      const id=intentId(charge.payment_intent)
      if(!id) return response(204)
      pi=await stripe.paymentIntents.retrieve(id)
      meta=pi.metadata
      if(!relevant(meta)) return response(204)
      if(pi.livemode!==c.live || charge.livemode!==c.live || pi.amount_received!==charge.amount || pi.currency!=='usd' || charge.currency!=='usd') return response(409)
      paymentId=pi.id
      action='refund'
    }else if(event.type==='checkout.session.completed'||event.type==='checkout.session.expired'){
      s=event.data.object
      meta=s.metadata
      if(!relevant(meta)) return response(204)
      sessionId=s.id
      if(event.type==='checkout.session.completed'){
        const id=intentId(s.payment_intent)
        if(s.status!=='complete'||s.payment_status!=='paid'||!id||!Number.isSafeInteger(s.amount_total)) return response(409)
        pi=await stripe.paymentIntents.retrieve(id)
        if(pi.livemode!==c.live || pi.status!=='succeeded' || pi.currency!=='usd'||pi.amount_received!==s.amount_total ||
          !relevant(pi.metadata)||pi.metadata.order_id!==meta!.order_id||pi.metadata.edition!==meta!.edition) return response(409)
        paymentId=pi.id
        action='paid'
      }else{
        if(s.status!=='expired'||s.payment_status!=='unpaid') return response(409)
        const abandoned=intentId(s.payment_intent)
        if(abandoned){
          const intent=await stripe.paymentIntents.retrieve(abandoned)
          if(intent.livemode!==c.live || intent.status!=='canceled' || intent.amount_received!==0) return response(409)
        }
        action='expire'
      }
    }else return response(204)
    if(!relevant(meta)) return response(204)
    const admin=db()
    const {data,error}=await admin.from('cookbook_orders').select('*').eq('id',meta!.order_id).maybeSingle()
    if(error) return response(503)
    const o=data as Order|null
    if(!o || o.merchant_id!==c.merchant || o.livemode!==c.live || o.edition!==meta!.edition || !matchesEnvironment(o.edition,c.live)) return response(409)
    if(s && !validSession(s,o)) return response(409)
    if(pi && pi.amount_received<o.price_cents) return response(409)
    if(!(await observe(admin,o,action,sessionId,paymentId))) return response(409)
    return response(204)
  }catch{return response(503)}
}
