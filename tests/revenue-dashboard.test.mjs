import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cookbookTotals, reportingWindow } from '../lib/content/revenue-dashboard.ts'

const row = {price_cents:1195,state:'paid',source:'kitchen',stripe_payment_id:'pi_123'}
test('only verified empty result is a real zero',()=>{
  assert.equal(cookbookTotals([],0).retainedCents,0)
  assert.equal(cookbookTotals([],null),null)
  assert.equal(cookbookTotals([row],2),null)
})
test('classifies live catalog cohort values without treating a fully refunded order as retained',()=>{
  const result=cookbookTotals([row,{...row,source:'saturday_kitchen_bar',state:'refunded',stripe_payment_id:'pi_456'}],2)
  assert.deepEqual([result.paid,result.refunded,result.grossCents,result.refundedCents,result.retainedCents],[1,1,2390,1195,1195])
  assert.deepEqual(result.bySource.map(x=>[x.paid,x.refunded,x.retainedCents]),[[1,0,1195],[0,1,0],[0,0,0]])
})
test('rejects duplicate payments, incomplete records, bad cents or unexpected attribution',()=>{
  for(const rows of [[row,row],[{...row,source:'ads' }],[{...row,price_cents:'1195'}],[{...row,stripe_payment_id:null}],[{...row,state:'pending'}]])
    assert.equal(cookbookTotals(rows,rows.length),null)
  assert.equal(reportingWindow('7'),7)
  assert.equal(reportingWindow('90'),90)
  assert.equal(reportingWindow(['7','90']),30)
})
