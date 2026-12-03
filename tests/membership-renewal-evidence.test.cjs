const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {test} = require('node:test')
const {runInNewContext} = require('node:vm')
const ts = require('typescript')
const source = ts.transpileModule(readFileSync('lib/content/membership-renewal-evidence.ts','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},
}).outputText
const merchant = 'acct_site'
const now = new Date('2026-12-03T08:00:00Z')
const from = new Date('2026-11-03T08:00:00Z')
const created = now.getTime()/1000-60
const customer = 'cus_member'
const price = {id:'price_regular'}
const baseCharge = {id:'ch_good',payment_intent:'pi_good', livemode:true,currency:'usd', captured:true,
  paid:true,status:'succeeded',amount_captured:1200,amount_refunded:300,payment_method_details:{type:'card'},
  balance_transaction:{id:'txn_fee',source:'ch_good',currency:'usd',amount:1200,fee:64}}
const baseInvoice = {id:'in_good',livemode:true,created,parent:{subscription_details:{subscription:'sub_member'}},
  customer,billing_reason:'subscription_cycle',currency:'usd',status:'paid',amount_paid:1200,issuer:{type:'self'},
  lines:{has_more:false,data:[{pricing:{price_details:{price:price.id}},
    parent:{type:'subscription_item_details',subscription_item_details:{proration:false,subscription:'sub_member'}}}]}}
const basePayment = {status:'paid',livemode:true,is_default:true,invoice:'in_good',currency:'usd',amount_paid:1200,
  payment:{type:'payment_intent',payment_intent:'pi_good'}}
const baseLink = {stripe_subscription_id:'sub_member',stripe_customer_id:customer}
function loader({links=[baseLink],count=links.length,account=merchant,invoices=[baseInvoice],payments=[basePayment],
  charge=baseCharge,hasMore=false,token='sk_live_fixture'}={}) {
  const calls = []
  const stripe = {
    accounts:{retrieve:async()=>({id:account})},
    subscriptions:{retrieve:async()=>({id:'sub_member',livemode:true,customer,items:{has_more:false,data:[{price}]}})},
    invoices:{list:async params=>{calls.push(params);return {data:invoices,has_more:hasMore}}},
    invoicePayments:{list:async()=>({data:payments,has_more:false})},
    paymentIntents:{retrieve:async()=>({id:'pi_good',livemode:true,customer,currency:'usd',status:'succeeded',amount_received:1200,latest_charge:charge})},
    refunds:{list:async()=>({data:[{id:'re_success',charge:'ch_good',currency:'usd',status:'succeeded',amount:300},
      {id:'re_failed',charge:'ch_good',currency:'usd',status:'failed',amount:250}],has_more:false})},
  }
  const exportObject = {}
  const db = {from(){return this},select(){return this},in(){return this},not(){return this},
    limit:async()=>({count,data:links})}
  const imports = {'server-only':{},stripe:function(){return stripe},'@/lib/supabase/admin':{createAdminClient:()=>db},
    '@/lib/membership-prices':{cafeSubscriptionTier:s=>s.items.data[0]?.price.id===price.id?'regular':null},
    './revenue-dashboard':{cookbookMerchant:merchant}}
  runInNewContext(source,{exports:exportObject,require:key=>imports[key],process:{env:{STRIPE_SECRET_KEY:token}}})
  return [()=>exportObject.loadMembershipRenewals(from,now),calls]
}
test('verified empty linked cohort returns zero; unavailable, partial and wrong merchant do not',async()=>{
  const [empty,calls] = loader({links:[]})
  const result = await empty()
  assert.equal(result.linkedSubscriptions,0)
  assert.equal(result.verifiedPaidRenewals,0)
  assert.equal(calls.length,0)
  for(const opts of [{account:'acct_other'},{count:2},{hasMore:true},{token:'sk_test_example'}])
    assert.equal(await loader(opts)[0](),null)
})
test('only captured single-price card cycle counts, with succeeded refunds and charge fee separate',async()=>{
  const [load,calls] = loader({invoices:[baseInvoice,{...baseInvoice,id:'in_initial',billing_reason:'subscription_create'}]})
  const r = await load()
  assert.deepEqual([r.renewalInvoices,r.verifiedPaidRenewals,r.grossChargeCents,r.recordedSucceededRefundCents,r.stripeFeeCents,r.excludedRenewalInvoices],[1,1,1200,300,64,0])
  assert.equal(calls[0].created.gte,from.getTime()/1000)
  assert.equal(calls[0].created.lt,now.getTime()/1000)
  assert.ok(!JSON.stringify(r).includes('ch_good'))
})
test('omits unsupported paid and noncash invoices, and refuses duplicate evidence',async()=>{
  for(const opts of [
    {charge:{...baseCharge,payment_method_details:{type:'customer_balance'}}},
    {payments:[{...basePayment,is_default:false}]},
    {invoices:[{...baseInvoice,status:'open'}]},
    {invoices:[{...baseInvoice,lines:{...baseInvoice.lines,data:[...baseInvoice.lines.data,...baseInvoice.lines.data]}}]},
  ]){
    const r=await loader(opts)[0]()
    assert.equal(r.verifiedPaidRenewals,0)
    assert.equal(r.excludedRenewalInvoices,1)
  }
  assert.equal((await loader({charge:{...baseCharge,balance_transaction:null}})[0]()).stripeFeeCents,null)
  assert.equal(await loader({invoices:[baseInvoice,baseInvoice]})[0](),null)
})
