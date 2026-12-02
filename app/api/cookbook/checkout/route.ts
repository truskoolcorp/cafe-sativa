import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { db, observe, readPdf, stripeClient, verifiedAccount, type Order } from '@/lib/cookbook/server'
import { cookbookSource, commerceConfig, NO_STORE, PATH, SKU, validSession } from '@/lib/cookbook/policy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const fail = (status: number) => NextResponse.json({error:'Cookbook checkout is unavailable.'},{status,headers:NO_STORE})
const redirect = (url:string) => NextResponse.redirect(url,{status:303,headers:NO_STORE})

export async function POST(request:Request) {
  const c = commerceConfig(process.env,request.url,true)
  if (!c) return fail(503)
  if(request.headers.get('origin')!==c.origin) return fail(403)
  try {
    const source=cookbookSource(new URL(request.url).searchParams.get('from'))
    const {data:{user},error:authError}=await createClient().auth.getUser()
    if(authError || !user) return redirect(c.origin+'/auth/signin?next='+encodeURIComponent(PATH+'?from='+source))
    const admin=db(), stripe=stripeClient(c)
    if(!(await verifiedAccount(stripe,c,true))) return fail(503)
    const {data,error}=await admin.rpc('cookbook_reserve',{
      p_buyer:user.id,p_edition:c.edition,p_merchant:c.merchant,p_live:c.live,p_price:c.cents,p_source:source,p_hash:c.sha256
    }).single()
    const o=data as Order|null
    if(error || !o || o.buyer_id!==user.id || o.edition!==c.edition || o.merchant_id!==c.merchant || o.livemode!==c.live) return fail(503)
    const orderURL=c.origin+PATH+'/order?id='+encodeURIComponent(o.id)
    if(o.state==='paid' || o.state==='refunded') return redirect(orderURL)
    if(o.state!=='pending' || o.price_cents!==c.cents || o.pdf_sha256!==c.sha256) return fail(409)
    let session
    if(o.stripe_session_id){
      session=await stripe.checkout.sessions.retrieve(o.stripe_session_id)
      if(!validSession(session,o)) return fail(503)
      if(session.status==='complete') return redirect(orderURL)
      if(session.status==='expired') {
        if(session.payment_status!=='unpaid') return fail(503)
        const abandoned=typeof session.payment_intent==='string'?session.payment_intent:session.payment_intent?.id
        if(abandoned){
          const intent=await stripe.paymentIntents.retrieve(abandoned)
          if(intent.livemode!==c.live || intent.status!=='canceled' || intent.amount_received!==0) return fail(503)
        }
        if(!(await observe(admin,o,'expire',session.id,null))) return fail(503)
        return redirect(c.origin+PATH+'?from='+o.source+'&checkout=expired')
      }
    }else{
      const expiresAt=Math.floor(new Date(o.created_at).getTime()/1000)+7200
      if(!Number.isSafeInteger(expiresAt) || expiresAt-Math.floor(Date.now()/1000)<1900) return fail(409)
      if(!(await readPdf(admin,o.pdf_sha256))) return fail(503)
      const metadata={kind:'cookbook_order',sku:SKU,order_id:o.id,edition:o.edition}
      session=await stripe.checkout.sessions.create({
        mode:'payment', ui_mode:'hosted', payment_method_types:['card'],
        client_reference_id:o.id, customer_creation:'always',
        automatic_tax:{enabled:c.live}, adaptive_pricing:{enabled:false}, expires_at:expiresAt,
        line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:o.price_cents,
          ...(c.live?{tax_behavior:'exclusive' as const}:{}),
          product_data:{name:c.live?'Five Tables, One Kitchen':'Sandbox fixture (not the cookbook)',...(c.live?{tax_code:c.taxCode}:{})}}}],
        metadata,payment_intent_data:{metadata},
        success_url:orderURL,
        cancel_url:c.origin+PATH+'?from='+o.source,
      },{idempotencyKey:'cookbook-'+o.id})
      if(!validSession(session,o) || !(await observe(admin,o,'bind',session.id,null))) return fail(503)
    }
    if(session.status!=='open'||!session.url || new URL(session.url).origin!=='https://checkout.stripe.com') return fail(503)
    return redirect(session.url)
  } catch {
    return fail(503)
  }
}
