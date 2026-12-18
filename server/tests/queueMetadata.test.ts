import test from 'node:test'
import assert from 'node:assert/strict'
import {plannedDeliveryAt,safeDeliveryReason,isCancelledNotice} from '../lib/deliveryState'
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
