import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectCafePublisher,inspectCafeWallet } from '../lib/content/character-production-launch-readiness.ts'

const profile='d61468fdf18c4b478f27857337ddd1ea'
const wrap=(wallet,extra={})=>({data:{username:profile,billing_type:'wallet',wallet,...extra}})
test('an exact prepaid wallet reports only bounded billing metadata',()=>{
 assert.deepEqual(inspectCafeWallet(wrap({remaining_balance:24.13,currency:'usd',auto_reload:{enabled:false},sensitive:'hidden'})),
  {status:'prepaid_balance_reported',balanceCents:2413})
 assert.deepEqual(inspectCafeWallet(wrap({remaining_balance:0,currency:'USD',auto_reload:{enabled:false}})), {status:'empty',balanceCents:0})
})
test('unverified billing never implies prepaid allowance',()=>{
 const wallet={remaining_balance:24.13,currency:'USD',auto_reload:{enabled:false}}
 assert.equal(inspectCafeWallet(wrap(wallet,{username:'wrong'})).status,'account_mismatch')
 assert.equal(inspectCafeWallet(wrap(wallet,{billing_type:'subscription'})).status,'api_wallet_not_reported')
 assert.equal(inspectCafeWallet(wrap({...wallet,auto_reload:{enabled:true}})).status,'auto_reload_enabled')
 for(const w of [{...wallet,auto_reload:null},{...wallet,currency:'credits'},{...wallet,remaining_balance:'24.13'}, {...wallet,remaining_balance:-1}, {...wallet,remaining_balance:Infinity}])
   assert.equal(inspectCafeWallet(wrap(w)).status,'unverified')
 assert.equal(inspectCafeWallet({error:'secret',...wrap(wallet)}).status,'unverified')
})
test('selects only the exact Café brand within a shared Metricool login',()=>{
 const legacy={id:5373515,userId:4174093,timezone:'America/Chicago',networksData:{facebookData:'146219355471397',threadsData:'truskoolcorp'}}
 const cafe={id:7605217,userId:4174093,timezone:'America/Chicago',networksData:{facebookData:'105363501666032',instagramData:'cafesativainc',youtubeData:'UCmtX5NDPrW0YVDGfhJtXwLQ'}}
 assert.deepEqual(inspectCafePublisher({data:[legacy,cafe]}),{status:'cafe_brand_verified',youtubeMatched:true})
 assert.equal(inspectCafePublisher([legacy]).status,'cafe_brand_missing_or_ambiguous')
 assert.equal(inspectCafePublisher([cafe,{...cafe,userId:123}]).status,'cafe_brand_missing_or_ambiguous')
 assert.equal(inspectCafePublisher([{...cafe,networksData:legacy.networksData}]).status,'cafe_destination_mismatch')
 assert.equal(inspectCafePublisher([{...cafe,timezone:'Europe/Berlin'}]).status,'cafe_destination_mismatch')
 assert.equal(inspectCafePublisher(null).status,'unverified')
})
