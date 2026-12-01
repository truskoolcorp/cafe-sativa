import test from 'node:test'
import assert from 'node:assert/strict'
import {summarizeHeyGenBilling as parse,inspectHeyGenBilling as inspect} from '../lib/content/character-production-heygen-billing.ts'

test('wallet only reports balance, unit and exact reload state',()=>{
 const input={data:{username:'do-not-return',email:'private@example.com',billing_type:'wallet',wallet:{currency:'USD',remaining_balance:18.58,auto_reload:{enabled:false,amount_usd:500}},subscription:{credits:{}}}}
 assert.deepEqual(parse(input),{type:'wallet',currency:'usd',remaining:18.58,autoReloadEnabled:false,billingFieldsVerified:true,spendAuthorized:false})
 for(const enabled of [true,'false',null,undefined]){
  const result=parse({data:{...input.data,wallet:{...input.data.wallet,auto_reload:{enabled}}}})
  assert.equal(result.autoReloadEnabled,enabled===true?true:null)
  assert.equal(result.billingFieldsVerified,enabled===true)
  assert.equal(result.spendAuthorized,false)
 }
})
test('unverified currency or malformed amounts are not inferred',()=>{
 for(const remaining_balance of ['3',-1,Infinity,NaN,null]){
  const result=parse({data:{billing_type:'wallet',wallet:{currency:'usd',remaining_balance,auto_reload:{enabled:false}}}})
  assert.equal(result.remaining,null); assert.equal(result.billingFieldsVerified,false)
 }
})
test('metered cap/current are separate, zero distinct from absent',()=>{
 const result=parse({data:{billing_type:'usage_based',usage_based:{spending_current_usd:0,spending_cap_usd:20,remaining_credits:500}}})
 assert.deepEqual(result,{type:'usage_based',spendingCurrentUsd:0,spendingCapUsd:20,remainingCredits:500,billingFieldsVerified:true,spendAuthorized:false})
 assert.equal(parse({data:{billing_type:'usage_based',usage_based:{spending_current_usd:0}}}).billingFieldsVerified,false)
})
test('subscription numbers are never evidence of production funding',()=>{
 const result=parse({data:{billing_type:'subscription',subscription:{credits:{premium_credits:{remaining:3357},add_on_credits:{remaining:0}}}}})
 assert.deepEqual(result,{type:'subscription',premium:3357,addOn:0,billingFieldsVerified:false,spendAuthorized:false})
})
test('unknown or erroneous envelopes fail closed with no arbitrary reflected data',()=>{
 assert.deepEqual(parse({data:{billing_type:'private-raw-string'}}),{type:'unknown',billingFieldsVerified:false,spendAuthorized:false})
 for(const input of [null,[],{data:[]},{data:{},error:{message:'do not echo'}}]) assert.throws(()=>parse(input),/^Error: HeyGen billing not available$/)
})
test('billing only calls account once and releases its signal',async()=>{
 let calls=0, signal:AbortSignal|undefined
 const out=await inspect(async s=>{calls++;signal=s;return {data:{billing_type:null}}})
 assert.equal(calls,1); assert.equal(signal?.aborted,true); assert.equal(out.spendAuthorized,false)
 let errorSignal:AbortSignal|undefined
 await assert.rejects(inspect(async s=>{errorSignal=s;throw Error('down')}))
 assert.equal(errorSignal?.aborted,true)
})
