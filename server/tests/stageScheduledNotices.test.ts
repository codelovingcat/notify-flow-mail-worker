import {test} from 'node:test'
import assert from 'node:assert/strict'
import {stageScheduledNotices} from '../lib/stageScheduledNotices'
test('disabled scheduler skips staging; enabled scheduler stages independently',async()=>{
 let calls=0,warnings=0
 const stage=async()=>{calls++;return true}
 await stageScheduledNotices(false,stage,()=>warnings++)
 assert.equal(calls,0)
 await stageScheduledNotices(true,stage,()=>warnings++)
 assert.equal(calls,1);assert.equal(warnings,0)
})
test('RPC failures are reported without interrupting mail scheduling',async()=>{
 let warnings=0
 await stageScheduledNotices(true,async()=>false,()=>warnings++)
 await stageScheduledNotices(true,async()=>{throw Error('private data')},()=>warnings++)
 assert.equal(warnings,2)
})
