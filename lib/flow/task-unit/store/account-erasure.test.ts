import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {ALPHA_AUTH_STORAGE_KEY} from '../../integrated-poc/alpha-auth/config';
import {confirmedOwner,currentTicket,erasureTag,finishLocalErasure,prepared,readTicket,rememberTicket,removeOwnerDb,removeOwnerSession,tabTicketKey,ticketKey} from './account-erasure';

function storage(){
  const values=new Map<string,string>();
  return {values,get length(){return values.size;},key(i:number){return [...values.keys()][i]??null;},getItem:(k:string)=>values.get(k)??null,
    setItem(k:string,v:string){values.set(k,v);},removeItem(k:string){values.delete(k);}};
}
const ticket={owner:'owner-A',proof:'e1.'+'s'.repeat(120),expiresAt:'2099-11-19T01:05:00Z'};
const tag=createHash('sha256').update('tu-account-erasure:v1\n'+ticket.owner+'\n'+ticket.proof).digest('hex');
const deleted={ok:true,value:{state:'deleted',ownerTag:tag}};
const counts={tasks:8,folders:3,repeats:2,dayMemos:1,publishedFlows:1,legacyDocuments:7};
test('preparation verifies all count fields, proof and account revision without interpreting a denial as success',()=>{
  const info={proof:ticket.proof,expiresAt:ticket.expiresAt,epoch:2,cursor:17,counts};
  assert.deepEqual(prepared({ok:true,value:info}),info);
  for(const patch of [{proof:''},{counts:{...counts,folders:-1}},{cursor:1.2},{expiresAt:'bad'}])assert.throws(()=>prepared({ok:true,value:{...info,...patch}}));
  assert.throws(()=>prepared({ok:false,reason:'approval-required'}),/approval-required/);
});
test('restore pending lookup after logout in the requesting tab only; switching to B never submits or exposes the A proof',()=>{
  const local=storage(),tab=storage(),otherTab=storage();rememberTicket(ticket,local,tab);
  assert.deepEqual(currentTicket(null,local,tab),ticket);assert.deepEqual(currentTicket(ticket.owner,local,otherTab),ticket);
  assert.equal(currentTicket(null,local,otherTab),null);assert.equal(currentTicket('owner-B',local,tab),null);
  local.setItem(ticketKey('owner-B'),JSON.stringify(ticket));assert.equal(currentTicket('owner-B',local,tab),null);
  assert.equal(readTicket('{bad}'),null);assert.equal(readTicket(JSON.stringify({...ticket,owner:'owner-A:other'})),null);
});
test('mismatched owner, substituted proof, unknown result and expired receipt cannot close a store or remove any files',async()=>{
  assert.equal(await erasureTag(ticket.owner,ticket.proof),tag);const local=storage(),tab=storage(),calls:string[]=[];
  local.setItem('flowme:tu:lines:owner-A','original');
  const ports={close:(id:string)=>{calls.push(id);},removeDb:async(id:string)=>{calls.push(id);},local,tab};
  for(const bad of [{...ticket,owner:'owner-B'},{...ticket,proof:ticket.proof+'x'}])await assert.rejects(finishLocalErasure(bad,deleted,ports),/receipt-mismatch/);
  for(const reply of [{ok:true,value:{state:'deleted'}},{ok:false,reason:'expired'},{}])await assert.rejects(finishLocalErasure(ticket,reply,ports));
  assert.equal(await finishLocalErasure(ticket,{ok:true,value:{state:'unconfirmed'}},ports),false);
  assert.equal(local.getItem('flowme:tu:lines:owner-A'),'original');assert.equal(calls.length,0);
});
test('only a verified receipt removes that owner’s database, local journaling, drafts and old writing; a newly signed-in B survives repeated cleanup',async()=>{
  const local=storage(),tab=storage();const db=new Map([['owner-A',new Map([['outbox','A'],['held','A'],['rows','A'],['meta','A']])],['owner-B',new Map([['rows','B']])]]);
  const alpha='flow:poc:personal-workspace:v1:',journal='flowme:tu:lines:';
  const locals=(o:string)=>[journal+o,journal+o+'|v',journal+o+'|entry|op-1','flowme:tu:day-memo:'+o+':device-1:memo','flowme:tu:notifications:'+o+':device-1',
    'flowme:tu:migration-banner:'+o+':m',alpha+'alpha-m1:'+o,alpha+'alpha-ui-recovery-keep:v3:'+o+':tab-1:seq.1'];
  const sessions=(o:string)=>['flowme:take:write:'+o+':flow:v:public',alpha+'alpha-ui-recovery:v1:'+o+':slot',alpha+'alpha-m3:recovery:slot:'+encodeURIComponent(alpha+'alpha-m1:'+o)];
  for(const o of ['owner-A','owner-B','owner-A1']){for(const k of locals(o))local.setItem(k,o);for(const k of sessions(o))tab.setItem(k,o);}
  local.setItem('flowme:take:public-flow','anonymous choice');local.setItem(ALPHA_AUTH_STORAGE_KEY,JSON.stringify({user:{id:'owner-B'}}));
  local.setItem(ALPHA_AUTH_STORAGE_KEY+'-code-verifier','another sign-in');tab.setItem(alpha+'alpha-m3:tab','shared device slot');
  const closed:string[]=[];
  for(let n=0;n<2;n++)assert(await finishLocalErasure(ticket,deleted,{close:o=>{closed.push(o);},removeDb:async o=>{db.delete(o);},local,tab}));
  assert.deepEqual(closed,['owner-A','owner-A']);assert.deepEqual([...db.keys()],['owner-B']);
  for(const k of locals('owner-A'))assert.equal(local.getItem(k),null);for(const k of sessions('owner-A'))assert.equal(tab.getItem(k),null);
  for(const o of ['owner-B','owner-A1']){for(const k of locals(o))assert.equal(local.getItem(k),o);for(const k of sessions(o))assert.equal(tab.getItem(k),o);}
  assert.equal(local.getItem('flowme:take:public-flow'),'anonymous choice');assert.equal(tab.getItem(alpha+'alpha-m3:tab'),'shared device slot');
  assert.deepEqual(JSON.parse(local.getItem(ALPHA_AUTH_STORAGE_KEY)!),{user:{id:'owner-B'}});assert.equal(local.getItem(ALPHA_AUTH_STORAGE_KEY+'-code-verifier'),'another sign-in');
});
test('blocked local cleanup is not reported as success. A later retry clears only a matching session, including split user storage',async()=>{
  const local=storage(),tab=storage(),removed:string[]=[];const raw=JSON.stringify({user:{id:ticket.owner}});
  local.setItem(ALPHA_AUTH_STORAGE_KEY,raw);local.setItem(ALPHA_AUTH_STORAGE_KEY+'-user',raw);local.setItem('flowme:tu:lines:'+ticket.owner,'unsent');
  const fail={deleteDatabase(name:string){removed.push(name);const req={onblocked:()=>{}};queueMicrotask(()=>req.onblocked());return req;}} as unknown as IDBFactory;
  await assert.rejects(finishLocalErasure(ticket,deleted,{local,tab,close:()=>{},removeDb:o=>removeOwnerDb(fail,o)}),/device-blocked/);
  assert.deepEqual(removed,['flowme-tu-owner-A']);assert.equal(local.getItem('flowme:tu:lines:'+ticket.owner),'unsent');
  removeOwnerSession(local,ticket.owner);assert.equal(local.getItem(ALPHA_AUTH_STORAGE_KEY),null);assert.equal(local.getItem(ALPHA_AUTH_STORAGE_KEY+'-user'),null);
  assert.equal(await confirmedOwner(ticket,deleted),true);
});
test('account erasure removes owned detail drafts and its old device-only key before dropping its device mapping',async()=>{
  const local=storage(),tab=storage(),prefix='flowme:v4:detail-pending:';
  for(const key of ['owner-A:device-A','device-A','owner-A:device-extra','owner-B:device-B','device-B'])local.setItem(prefix+key,'미전송');
  const order:string[]=[];
  await finishLocalErasure(ticket,deleted,{local,tab,close:()=>{},readDeviceId:async()=>{order.push('read');return 'device-A';},
    removeDb:async()=>{order.push('delete');assert.equal(local.getItem(prefix+'device-A'),null);}});
  assert.deepEqual(order,['read','delete']);
  assert.deepEqual([...local.values.keys()],[prefix+'owner-B:device-B',prefix+'device-B']);
});

