import assert from 'node:assert/strict'
import {test} from 'node:test'
import {completedDallasWindow,parseAudience,parseSpendCoverage,parseCurrencySpend} from '../lib/content/revenue-audience.ts'

test('uses complete Dallas calendar days, including offset changes',()=>{
 assert.deepEqual(completedDallasWindow(new Date('2026-03-10T01:00Z'),2),{start:'2026-03-07',end:'2026-03-08',from:'2026-03-07T00:00:00-06:00',to:'2026-03-08T23:59:59-05:00'})
 assert.deepEqual(completedDallasWindow(new Date('2026-12-03T02:00Z'),7),{start:'2026-11-25',end:'2026-12-01',from:'2026-11-25T00:00:00-06:00',to:'2026-12-01T23:59:59-06:00'})
})
test('keeps show-specific units, provider zero and reported negatives distinct from missing',()=>{
 const ig=parseAudience({rows:[['18121663673001985','https://www.instagram.com/reel/DgV2OGnh-PD/','10','9.931','69.521']]},'ig')
 assert.equal(ig.rows[0].watchMinutes,69.521/60)
 assert.equal(ig.rows[0].averageSeconds,9.931)
 let a=parseAudience({rows:[['Ab0_WxYz9E-','https://example.com','-2','0','0']]},'yt')
 assert.equal(a.rows[0].views,-2);assert.equal(a.rows[0].averageSeconds,0);assert.equal(a.rows[0].url,'https://www.youtube.com/watch?v=Ab0_WxYz9E-')
})
test('does not report missing, corrupt, duplicated or currency-less data as zero',()=>{
 assert.equal(parseAudience({rows:[]},'ig').status,'no_rows')
 assert.equal(parseAudience(null,'ig').status,'unavailable')
 const r=['18121663673001985','bad','10','9','69']
 assert.equal(parseAudience({rows:[r,r]},'ig').status,'unavailable')
 assert.equal(parseAudience({rows:[['foo',null,'10','9','69']]},'ig').status,'unavailable')
 assert.equal(parseSpendCoverage({rows:[]}), 'no_rows')
 assert.equal(parseSpendCoverage({rows:[['340.35']]}), 'rows_returned')
 assert.equal(parseSpendCoverage({rows:[['NaN']]}), 'unavailable')
})

test('requires complete, exact currency and unique campaign IDs before showing spend',()=>{
 const a=['1682718292499458','USD',null]
 assert.deepEqual(parseCurrencySpend({rows:[a]}),{status:'incomplete'})
 assert.deepEqual(parseCurrencySpend({rows:[['1682718292499458','USD','0.00']]}),{status:'verified',currency:'USD',cents:0})
 assert.deepEqual(parseCurrencySpend({rows:[['1682718292499458','USD','4.00'],['1682718292499458','USD','4.00']]}),{status:'incomplete'})
 assert.deepEqual(parseCurrencySpend({rows:[['1682718292499458','EUR','4.00']]}),{status:'incomplete'})
})
