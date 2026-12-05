const { test } = require('node:test')
const assert = require('node:assert/strict')
const { checkStageMetricoolAccount, readStageMetricoolAccount } = require('../lib/content/stage-metricool-account.ts')

const stage = { id:7605217, userId:4174093, timezone:'America/Chicago',
  networksData:{ facebookData:'105363501666032', instagramData:'cafesativainc', threadsData:'other-lane' } }
const truSkool = { id:5373515, userId:4174093, timezone:'America/Chicago',
  networksData:{ facebookData:'146219355471397', instagramData:'truskoolcorp' } }

test('requires the separate Stage brand and both exact connected accounts, not just shared ownership', () => {
  const result = checkStageMetricoolAccount({ data:[truSkool,stage] })
  assert.deepEqual(result, {state:'matched',account:{
    brandId:'7605217', userId:'4174093', timezone:'America/Chicago',
    facebookAccountId:'105363501666032', instagramUsername:'cafesativainc',
  }})
  assert.deepEqual(checkStageMetricoolAccount([truSkool]), {state:'held',reason:'brand'})
  assert.equal(checkStageMetricoolAccount([{ ...stage, id:'7605217', userId:'4174093' }]).state,'matched')
  assert.deepEqual(checkStageMetricoolAccount([stage, { ...stage, id:'7605217' }]), {state:'held',reason:'brand'})
  assert.deepEqual(checkStageMetricoolAccount([{ ...stage, userId:12 }]), {state:'held',reason:'account'})
  assert.deepEqual(checkStageMetricoolAccount([{ ...stage, timezone:'UTC' }]), {state:'held',reason:'timezone'})
  for (const networksData of [null, truSkool.networksData,
    { ...stage.networksData, facebookData:'1172464628642964' },
    { ...stage.networksData, instagramData:'cafesativa' },
  ]) assert.deepEqual(checkStageMetricoolAccount([{...stage,networksData}]), {state:'held',reason:'destination'})
})

test('read-only provider preflight makes one settings call and never exposes a provider error', async () => {
  const calls = []
  const matched = await readStageMetricoolAccount({ call: async (...args) => { calls.push(args); return [stage] } })
  assert.equal(matched.state,'matched')
  assert.deepEqual(calls,[['getBrandSettings', {}]])
  const failed = await readStageMetricoolAccount({ call: async () => { throw Error('provider body must stay private') } })
  assert.deepEqual(failed,{state:'held',reason:'unavailable'})
  assert.deepEqual(checkStageMetricoolAccount({data:'unexpected'}),{state:'held',reason:'unavailable'})
})
