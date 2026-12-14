import test from 'node:test'
import assert from 'node:assert/strict'
import {verifyCommunityMailOperator} from '../lib/communityMailOperator'
test('mail metadata is insufficient without current active community administrator role',async()=>{
 const user={id:'synthetic',app_metadata:{mail_role:'admin'}}
 for(const role of ['User','CORE_TEAM',null,undefined,'SUPER_ADMIN'])assert.equal((await verifyCommunityMailOperator(user,async()=>role))?.app_metadata?.mail_role,null)
 for(const role of ['Admin','Super Admin'])assert.equal((await verifyCommunityMailOperator(user,async()=>role))?.app_metadata?.mail_role,'admin')
 await assert.rejects(verifyCommunityMailOperator(user,async()=>{throw Error('unavailable')}))
 assert.equal((await verifyCommunityMailOperator(user,async()=>null))?.app_metadata?.mail_role,null)
})
