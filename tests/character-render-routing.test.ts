import test from 'node:test'
import assert from 'node:assert/strict'
import {selectCharacterRender as pick, canSelectAgain, type Engine, type Job} from '../lib/content/character-render-routing.ts'
const job:Job={purpose:'host-dialogue',canonicalApproved:true,voiceApproved:true,seconds:12,maxCents:40,now:100}
const hey:Engine={vendor:'heygen',model:'avatar_iv',capabilities:['exact-voice-sync'],maxSeconds:30,executable:true,approvedScope:true,walletVerified:true,noWatermark:true,quoteCents:20,quoteExpires:101,balanceCents:100}
const hig:Engine={...hey,vendor:'higgsfield',model:'motion',capabilities:['controlled-walkthrough','canonical-motion']}
const og:Engine={...hig,vendor:'openart',model:'reference-video'}
const local:Engine={...hey,vendor:'local',model:'room-card',capabilities:['deterministic-layout'],quoteCents:0,walletVerified:false}
test('exact speaking use case prefers verified lip sync',()=> assert.equal(pick(job,[hig,hey]).status,'selected'))
test('a gallery walking shot chooses an eligible motion engine instead',()=>assert.deepEqual(pick({...job,purpose:'gallery-walkthrough'},[hey,hig,og]),{status:'selected',vendor:'higgsfield',model:'motion',quotedCents:20}))
test('eligible approved alternative is used when preferred motion adapter unavailable',()=>assert.deepEqual(pick({...job,purpose:'gallery-walkthrough'},[{...hig,executable:false},og]),{status:'selected',vendor:'openart',model:'reference-video',quotedCents:20}))
test('a card uses no paid engine',()=>assert.deepEqual(pick({...job,purpose:'scheduled-room-card',maxCents:0},[hey,local]),{status:'selected',vendor:'local',model:'room-card',quotedCents:0}))
test('unverified wallet, expired or over-cap quote, missing rights or watermark each stop selection',()=>{ for(const bad of [{walletVerified:false},{quoteExpires:100},{quoteCents:41},{balanceCents:19},{approvedScope:false},{noWatermark:false},{maxSeconds:8},{quoteCents:-1}]) assert.equal(pick(job,[{...hey,...bad}]).status,'held') })
test('canonical and voice approval cannot be replaced by engine readiness',()=>{assert.equal(pick({...job,canonicalApproved:false},[hey]).status,'held');assert.equal(pick({...job,voiceApproved:false},[hey]).status,'held')})
test('uncertain provider result cannot route a second render',()=>{assert.equal(canSelectAgain('uncertain'),false);assert.equal(canSelectAgain('submitted'),false);assert.equal(canSelectAgain('not-submitted'),true)})
