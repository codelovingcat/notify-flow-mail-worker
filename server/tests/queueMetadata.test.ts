import test from 'node:test'
import assert from 'node:assert/strict'
import {plannedDeliveryAt,safeDeliveryReason,isCancelledNotice,queueTiming} from '../lib/deliveryState'
test('accurate cancellation reason is allowlisted, legacy ambiguity remains explicit',()=>{
 assert.equal(safeDeliveryReason('Portal notice superseded','assignee_changed'),'Göreve atanan kişi değiştiği için gönderilmedi.')
 assert.match(safeDeliveryReason('Portal notice superseded')??'',/kesin iptal nedeni kaydedilmedi/)
 assert.match(safeDeliveryReason('Portal notice superseded','private-token')??'',/kesin iptal/)
 assert.equal(isCancelledNotice('Provider rejected delivery (HTTP 401)','assignee_changed'),false)
 assert.match(safeDeliveryReason('Task mail link migration missing; install scoped link schema')??'',/migration/)
})
test('initial planned date survives retry; historical unknown is not invented',()=>{
 const row={created_at:'2026-12-18T12:00:00Z',next_attempt_at:'2026-12-18T12:15:00Z',status:'pending',attempt_count:0}
 assert.equal(plannedDeliveryAt(row),'2026-12-18T12:15:00.000Z')
 assert.equal(plannedDeliveryAt({...row,attempt_count:1}),null)
 assert.equal(plannedDeliveryAt({...row,status:'sent'}),null)
 assert.equal(plannedDeliveryAt({...row,attempt_count:2,next_attempt_at:'2026-12-18T14:00:00Z',scheduled_at:'2026-12-18T12:15:00Z'}),'2026-12-18T12:15:00Z')
})

const instant = {
  created_at: '2026-12-18T16:31:05.046Z',
  next_attempt_at: '2026-12-18T16:31:05.046Z',
  status: 'pending', attempt_count: 0,
}

test('unscheduled jobs show one scheduler interval as an estimate, including pre-migration rows', () => {
  for (const scheduled_at of [null, instant.created_at, '2026-12-18T16:31:05.085Z']) {
    const timing = queueTiming({ ...instant, scheduled_at })
    assert.equal(timing.estimated_at, '2026-12-18T16:46:05.046Z')
  }
  assert.equal(queueTiming({ ...instant, status: 'sent', attempt_count: 1 }).estimated_at, '2026-12-18T16:46:05.046Z')
  assert.equal(queueTiming({ ...instant, created_at: 'invalid' }).estimated_at, null)
})

test('stored reminder time wins over the estimate and subsequent retry dates', () => {
  const due = '2026-12-29T07:00:00.000Z'
  const later = '2026-12-29T07:30:00.000Z'
  for (const row of [
    { ...instant, next_attempt_at: due },
    { ...instant, next_attempt_at: due, attempt_count: 1, last_attempt_at: later, status: 'sent' },
    { ...instant, next_attempt_at: later, attempt_count: 2, scheduled_at: due },
  ]) {
    const timing = queueTiming(row)
    assert.equal(timing.scheduled_at, due)
    assert.equal(timing.estimated_at, null)
  }
  const retry = queueTiming({ ...instant, attempt_count: 1, next_attempt_at: later, last_attempt_at: due })
  assert.equal(retry.scheduled_at, null)
  assert.notEqual(retry.estimated_at, later)
})

test('missing settlement changes processing to review after five minutes without losing the first plan', () => {
  const claim = '2026-12-18T16:40:30.000Z'
  const row = { ...instant, delivery_claimed_at: claim, attempt_count: 1 }
  const threshold = Date.parse(claim) + 300_000
  assert.equal(queueTiming(row, threshold - 1).delivery_state, 'processing')
  const timing = queueTiming(row, threshold)
  assert.equal(timing.delivery_state, 'review')
  assert.equal(timing.last_attempt_at, claim)
  assert.equal(timing.estimated_at, '2026-12-18T16:46:05.046Z')
  assert.equal(queueTiming({ ...row, status: 'sent' }, threshold).delivery_state, 'sent')
})
