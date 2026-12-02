const assert=require('node:assert/strict')
const test=require('node:test')
const {readFileSync}=require('node:fs')
const {createHash}=require('node:crypto')
const {resolve,dirname}=require('node:path')
const vm=require('node:vm')
const ts=require('typescript')
const Stripe=require('stripe')
const pdf=Buffer.from('%PDF-1.4\n% synthetic test fixture\n%%EOF\n')
const sha=createHash('sha256').update(pdf).digest('hex')
const buyer='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const id='cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const origin='http://127.0.0.1:3210'
const env={NEXT_PUBLIC_SUPABASE_URL:'http://127.0.0.1:54321',COOKBOOK_CHECKOUT_MODE:'test',COOKBOOK_SALES_ENABLED:'true',COOKBOOK_STRIPE_ACCOUNT_ID:'acct_fixture',
  COOKBOOK_STRIPE_SECRET_KEY:'sk_test_fixture',COOKBOOK_STRIPE_WEBHOOK_SECRET:'whsec_fixture',COOKBOOK_EDITION:'test-v1',
  COOKBOOK_PRICE_CENTS:'1195',COOKBOOK_PDF_SHA256:sha}
function load(path, imports={}, environment=env){
  const abs=resolve(__dirname,'..',path)
  const m={exports:{}}
  const out=ts.transpileModule(readFileSync(abs,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText
  vm.runInThisContext('(function(exports,require,module,process){'+out+'\n})',{filename:abs})(m.exports,(k)=>imports[k]??require(k),m,{env:environment})
  return m.exports
}
const policy=load('lib/cookbook/policy.ts')
const metadata={kind:'cookbook_order',sku:policy.SKU,edition:'test-v1',order_id:id}
const template={id,buyer_id:buyer,merchant_id:'acct_fixture',livemode:false,edition:'test-v1',state:'pending',price_cents:1195,
  pdf_sha256:sha,source:'kitchen',stripe_session_id:null,stripe_payment_id:null,created_at:new Date().toISOString()}
const baseSession={id:'cs_test_fixture',client_reference_id:id,mode:'payment',livemode:false,currency:'usd',amount_subtotal:1195,amount_total:1195,metadata}
const intent={id:'pi_fixture',metadata,livemode:false,currency:'usd',status:'succeeded',amount_received:1195}
function setup(opts={}){
  const state={o:{...template,...opts.order},session:opts.session,actor:opts.actor===undefined?buyer:opts.actor,creates:[],actions:[],refundOnRead:false}
  const actual=new Stripe(env.COOKBOOK_STRIPE_SECRET_KEY)
  const db={rpc(name,data){assert.equal(name,'cookbook_reserve');assert.equal(data.p_buyer,buyer);state.reservedSource=data.p_source;state.o.source=data.p_source;return {single:async()=>({data:state.o})}},
    from(table){assert.equal(table,'cookbook_orders');const eqs={};return {select(){return this},eq(k,v){eqs[k]=v;return this},maybeSingle:async()=>({data:Object.entries(eqs).every(([k,v])=>state.o[k]===v)?{...state.o}:null})}}}
  const stripe={webhooks:actual.webhooks,checkout:{sessions:{
    create:async(x,o)=>{state.creates.push([x,o]);state.session={...baseSession,status:'open',payment_status:'unpaid',url:'https://checkout.stripe.com/c/pay/cs_test_fixture'};return state.session},
    retrieve:async()=>state.session}},
    paymentIntents:{retrieve:async()=>({...intent,...opts.intent})}}
  const api={
    '@/lib/cookbook/policy':policy,
    '@/lib/cookbook/server':{db:()=>db,stripeClient:()=>stripe,verifiedAccount:async()=>!opts.wrongAccount,
      readPdf:async()=>{if(state.refundOnRead) state.o.state='refunded';return opts.badPdf?null:pdf},
      observe:async(_db,o,a,s,p)=>{assert.equal(o.id,id);state.actions.push([a,s,p]);
        if(s) state.o.stripe_session_id=s
        if(p) state.o.stripe_payment_id=p
        if(a==='paid'&&state.o.state==='pending') state.o.state='paid'
        if(a==='expire'&&state.o.state==='pending') state.o.state='expired'
        if(a==='refund') state.o.state='refunded'
        return true}},
    '@/lib/supabase/server':{createClient:()=>({auth:{getUser:async()=>({data:{user:state.actor?{id:state.actor}:null}})}})}
  }
  api['@/lib/cookbook/webhook']=load('lib/cookbook/webhook.ts',api)
  const route=()=>({checkout:load('app/api/cookbook/checkout/route.ts',api,opts.env).POST,
    webhook:load('app/api/cookbook/webhook/route.ts',api,opts.env).POST,
    download:load('app/api/cookbook/download/route.ts',api,opts.env).GET})
  const request=(suffix,host=origin)=>new Request(host+'/api/cookbook/checkout?from='+suffix,{method:'POST',headers:{origin}})
  const hook=(type,obj,overrides={},badSignature=false)=>{
    const payload=JSON.stringify({id:'evt_fixture',type,livemode:false,data:{object:obj},...overrides})
    const header=actual.webhooks.generateTestHeaderString({payload,secret:badSignature?'whsec_other':env.COOKBOOK_STRIPE_WEBHOOK_SECRET})
    return new Request(origin+'/api/cookbook/webhook',{method:'POST',headers:{'stripe-signature':header},body:payload})
  }
  return {state,request,hook,...route()}
}
const downloadReq=()=>new Request(origin+'/api/cookbook/download?id='+id)
const complete={...baseSession,status:'complete',payment_status:'paid',payment_intent:'pi_fixture'}
const fullyRefunded={refunded:true,amount_refunded:1195,amount:1195,currency:'usd',livemode:false,payment_intent:'pi_fixture'}
test('production and local modes have independent, fail-closed sales settings',()=>{
  assert.equal(policy.commerceConfig({},origin,true),null)
  assert.ok(policy.commerceConfig(env,origin,true))
  assert.equal(policy.commerceConfig(env,policy.CANONICAL,true),null)
  assert.equal(policy.commerceConfig({...env,NEXT_PUBLIC_SUPABASE_URL:'https://remote.invalid'},origin,true),null)
  assert.equal(policy.commerceConfig({...env,VERCEL_ENV:'preview'},origin,true),null)
  assert.equal(policy.commerceConfig({...env,COOKBOOK_SALES_ENABLED:'false'},origin,true),null)
  assert.equal(policy.commerceConfig({...env,COOKBOOK_EDITION:'real-edition'},origin,true),null)
  const live={...env,NEXT_PUBLIC_SUPABASE_URL:'https://db.invalid',COOKBOOK_SUPABASE_ORIGIN:'https://db.invalid',VERCEL_ENV:'production',COOKBOOK_CHECKOUT_MODE:'live',COOKBOOK_EDITION:'v1',
    STRIPE_SECRET_KEY:'sk_live_fixture',STRIPE_WEBHOOK_SECRET:'whsec_livefixture',COOKBOOK_LAUNCH_APPROVED:'true',COOKBOOK_STRIPE_TAX_CODE:'txcd_12345678'}
  assert.equal(policy.commerceConfig(live,policy.CANONICAL,true).live,true)
  assert.equal(policy.commerceConfig({...live,COOKBOOK_LAUNCH_APPROVED:'false'},policy.CANONICAL,true),null)
  assert.equal(policy.commerceConfig({...live,COOKBOOK_LAUNCH_APPROVED:'false'},policy.CANONICAL).sell,false)
  assert.equal(policy.cookbookSource('search'), 'direct')
})
test('creates once, uses a stable Stripe idempotency key and does not send buyer email', async()=>{
  const x=setup()
  for(let i=0;i<2;i++) {
    const r=await x.checkout(x.request('kitchen'))
    assert.equal(r.status,303)
    assert.equal(new URL(r.headers.get('location')).origin,'https://checkout.stripe.com')
  }
  assert.equal(x.state.creates.length,1)
  const [params,options]=x.state.creates[0]
  assert.equal(params.line_items[0].price_data.unit_amount,1195)
  assert.equal(params.line_items[0].price_data.product_data.name,'Sandbox fixture (not the cookbook)')
  assert.equal(options.idempotencyKey,'cookbook-'+id)
  assert.equal(params.customer_email,undefined)
  assert.equal(params.payment_intent_data.metadata.order_id,id)
})
test('sales off, wrong merchant, unavailable PDF and foreign origin do not create a checkout',async()=>{
  for(const [opts,status] of [[{env:{}},503],[{wrongAccount:true},503],[{badPdf:true},503],[{actor:null},303]]){
    const x=setup(opts);assert.equal((await x.checkout(x.request('kitchen'))).status,status);assert.equal(x.state.creates.length,0)
  }
  const x=setup()
  const req=new Request(origin+'/api/cookbook/checkout',{method:'POST',headers:{origin:'https://other.invalid'}})
  assert.equal((await x.checkout(req)).status,403)
})
test('only signed exact-account paid evidence grants, one buyer can download, and full refund revokes',async()=>{
  const x=setup()
  assert.equal((await x.download(downloadReq())).status,404)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',complete,{},true))).status,400)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',complete,{livemode:true}))).status,400)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',complete,{account:'acct_unrelated'}))).status,400)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',{...complete,amount_subtotal:1300}))).status,409)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',{...complete,payment_status:'unpaid'}))).status,409)
  assert.equal(x.state.o.state,'pending')
  for(let i=0;i<2;i++) assert.equal((await x.webhook(x.hook('checkout.session.completed',complete))).status,204)
  x.state.actor=other
  assert.equal((await x.download(downloadReq())).status,404)
  x.state.actor=null
  assert.equal((await x.download(downloadReq())).status,404)
  x.state.actor=buyer
  const dl=await x.download(downloadReq())
  assert.equal(dl.status,200);assert.equal(dl.headers.get('content-type'),'application/pdf')
  assert.match(dl.headers.get('cache-control'),/no-store/)
  assert.equal(createHash('sha256').update(Buffer.from(await dl.arrayBuffer())).digest('hex'),sha)
  assert.equal((await x.webhook(x.hook('charge.refunded',{...fullyRefunded,refunded:false,amount_refunded:700}))).status,204)
  assert.equal(x.state.o.state,'paid')
  assert.equal((await x.webhook(x.hook('charge.refunded',fullyRefunded))).status,204)
  assert.equal((await x.download(downloadReq())).status,404)
  assert.equal((await x.webhook(x.hook('checkout.session.completed',complete))).status,204)
  assert.equal((await x.download(downloadReq())).status,404)
})
test('refund arriving during asset read denies delivery; invalid artifact never streams',async()=>{
  const x=setup({order:{state:'paid'}});x.state.refundOnRead=true
  assert.equal((await x.download(downloadReq())).status,404)
  const y=setup({order:{state:'paid'},badPdf:true})
  assert.equal((await y.download(downloadReq())).status,503)
})
test('storage adapter checks bucket privacy, size, PDF bytes, and exact approved digest',async()=>{
  const s=load('lib/cookbook/server.ts',{'@/lib/supabase/admin':{createAdminClient(){}},'./policy':policy})
  const adapter=(isPublic,body=pdf)=>({storage:{getBucket:async()=>({data:{id:policy.BUCKET,public:isPublic}}),from:()=>({download:async()=>({data:new Blob([body])})})}})
  assert.equal(await s.readPdf(adapter(true),sha),null)
  assert.equal(await s.readPdf(adapter(false,Buffer.from('%PDF-1.4\nwrong bytes\n')),sha),null)
  assert.deepEqual(Buffer.from(await s.readPdf(adapter(false),sha)),pdf)
})
test('expired, unpaid Checkout can release checkout slot, not grant download',async()=>{
  const x=setup()
  assert.equal((await x.webhook(x.hook('checkout.session.expired',{...baseSession,status:'expired',payment_status:'unpaid',payment_intent:null}))).status,204)
  assert.equal(x.state.o.state,'expired')
  assert.equal((await x.download(downloadReq())).status,404)
})

test('Saturday event source survives the sign-in return and reaches the reserved order', async()=>{
  const x=setup({actor:null})
  const first=await x.checkout(x.request('saturday_kitchen_bar'))
  assert.equal(first.status,303)
  const login=new URL(first.headers.get('location'))
  assert.equal(login.origin,origin)
  assert.equal(login.pathname,'/auth/signin')
  const back=new URL(login.searchParams.get('next'),origin)
  assert.equal(back.pathname,policy.PATH)
  assert.equal(back.searchParams.get('from'),'saturday_kitchen_bar')
  assert.equal(x.state.reservedSource,undefined)
  assert.equal(x.state.creates.length,0)
  x.state.actor=buyer
  const checkout=await x.checkout(x.request(back.searchParams.get('from')))
  assert.equal(checkout.status,303)
  assert.equal(x.state.reservedSource,'saturday_kitchen_bar')
  assert.equal(x.state.creates.length,1)
  assert.equal(new URL(x.state.creates[0][0].cancel_url).searchParams.get('from'),'saturday_kitchen_bar')
})

test('new-account links preserve only the exact cookbook return and allowed sources',()=>{
  const {cookbookAuthHref}=load('lib/cookbook/auth-return.ts',{'./policy':policy})
  for(const source of ['direct','kitchen','saturday_kitchen_bar']){
    const next=policy.PATH+'?from='+source
    const signup=new URL(cookbookAuthHref('signup',next),origin)
    assert.equal(signup.pathname,'/auth/signup')
    assert.equal(signup.searchParams.get('next'),next)
    const signin=new URL(cookbookAuthHref('signin',signup.searchParams.get('next')),origin)
    assert.equal(signin.pathname,'/auth/signin')
    assert.equal(signin.searchParams.get('next'),next)
  }
  for(const next of [null,'/account',policy.PATH+'?from=other']){
    assert.equal(cookbookAuthHref('signup',next),'/auth/signup')
    assert.equal(cookbookAuthHref('signin',next),'/auth/signin')
  }
})

test('the existing webhook verifies signatures before routing only cookbook payment or refund events',async()=>{
  const existingSecret='whsec_shared_fixture'
  const stripe=new Stripe('sk_test_fixture')
  const seen=[]
  const webhook=load('app/api/webhooks/stripe/route.ts',{
    '@/lib/cookbook/webhook':{receiveLiveCookbookEvent:async(e,url)=>{seen.push([e.type,url]);return new Response(null,{status:204})}},
    '@/lib/supabase/admin':{createAdminClient:()=>({})},
    '@/lib/sync-membership':{syncCafeMembership:async()=>{}}
  },{STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:existingSecret}).POST
  const path='https://www.cafe-sativa.com/api/webhooks/stripe'
  const deliver=(type,object,secret=existingSecret)=>{
    const payload=JSON.stringify({id:'evt_fixture',type,livemode:true,data:{object}})
    const signature=stripe.webhooks.generateTestHeaderString({payload,secret})
    return webhook(new Request(path,{method:'POST',body:payload,headers:{'stripe-signature':signature}}))
  }
  assert.equal((await deliver('checkout.session.completed',complete,'whsec_wrong')).status,400)
  assert.equal(seen.length,0)
  assert.equal((await deliver('checkout.session.completed',{...complete,payment_status:'unpaid',metadata:{kind:'ticket'}})).status,200)
  assert.equal(seen.length,0)
  assert.equal((await deliver('checkout.session.completed',complete)).status,204)
  assert.equal((await deliver('charge.refunded',{...fullyRefunded,metadata})).status,204)
  assert.deepEqual(seen,[['checkout.session.completed',path],['charge.refunded',path]])
})
