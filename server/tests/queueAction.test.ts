import test from 'node:test'
import assert from 'node:assert/strict'
import {queueAction,remainingWait} from '../../src/lib/queueAction'
test('scheduled mail cannot be manually sent before due time; unknown states fail closed',()=>{
 const now=Date.parse('2026-12-10T12:00:00Z'), row={status:'pending',attempt_count:0,next_attempt_at:'2026-12-11T13:00:00Z'}
 assert.equal(queueAction(row,now),'scheduled')
 assert.equal(remainingWait(row.next_attempt_at,now),'1 gün 1 sa')
 assert.equal(queueAction({...row,attempt_count:1},now),'retry')
 assert.equal(queueAction({...row,next_attempt_at:'2026-12-10T12:00:00Z'},now),'send')
 assert.equal(queueAction({...row,status:'sent'},now),'sent')
 assert.equal(queueAction({...row,status:'failed'},now),'failed')
 assert.equal(queueAction({...row,delivery_state:'review'},now),'review')
 assert.equal(queueAction({...row,delivery_claimed_at:'x'},now),'processing')
 assert.equal(queueAction({...row,next_attempt_at:null},now),'unavailable')
})

import {plannedTimeLabel} from '../../src/lib/queueAction'
test('cancelled mail retains historical date without a future estimate label',()=>{assert.equal(plannedTimeLabel({status:'failed',cancelled:true,estimated_at:'2026-12-20'}),'Gönderilmeyecek');assert.equal(plannedTimeLabel({status:'failed',cancelled:true}),'Gönderilmeyecek');assert.equal(plannedTimeLabel({status:'pending',estimated_at:'2026-12-20'}),'Tahmini');assert.equal(plannedTimeLabel({status:'failed',estimated_at:'2026-12-20'}),'Tahmini');assert.notEqual(plannedTimeLabel({status:'sent',cancelled:true}),'Gönderilmeyecek')});
