import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {accountEntryTimeoutMs,readAccountEntry} from '../../integrated-poc/alpha-account-entry';
import {AlphaWritingBoundary} from '../../integrated-poc/AlphaWritingBoundary';

const identity={userId:'test-owner',accessToken:'fixture-token'};
const invitation={owner:identity.userId,state:'legacy',heading:'새 화면으로 옮길 수 있어요',showWithEditor:true,links:[{href:'/alpha/migration',label:'미리 보기'}]};
const moved={owner:identity.userId,state:'moved',heading:'새 화면으로 옮긴 계정입니다',archiveId:'archive',
  links:[{href:'/alpha',label:'새 화면 열기'},{href:'/alpha/migration?view=archive',label:'예전 글 보기'}]};
async function read(make:()=>Response,afterFailure?:()=>Response){
  let calls=0;
  const entry=await readAccountEntry(identity,new AbortController().signal,async()=>++calls===1||!afterFailure?make():afterFailure());
  return {calls,entry};
}
test('explicit 401, no notice, invitation and this owner’s moved notice each settle on the first response',async()=>{
  assert.deepEqual(await read(()=>new Response(null,{status:401})),{calls:1,entry:'unauthenticated'});
  assert.deepEqual(await read(()=>new Response(null,{status:204})),{calls:1,entry:null});
  for(const receipt of [invitation,moved])assert.deepEqual(await read(()=>Response.json(receipt)),{calls:1,entry:receipt});
});
test('a failed observation retries once, then uses the old editor on HTTP, network, JSON, routing or identity errors',async()=>{
  for(const failure of [
    ()=>new Response(null,{status:503}),()=>new Response(null,{status:403}),()=>{throw TypeError('offline');},
    ()=>new Response('{'),()=>Response.json({}),()=>Response.json({...moved,owner:'another-owner'}),
    ()=>Response.json({...moved,archiveId:undefined}),()=>Response.json({...moved,links:[{href:'https://example.invalid',label:'outside'}]}),
  ]){
    assert.deepEqual(await read(failure),{calls:2,entry:null});
  }
  const failed=()=>new Response(null,{status:503});
  assert.deepEqual(await read(failed,()=>Response.json(moved)),{calls:2,entry:moved});
  assert.deepEqual(await read(failed,()=>new Response(null,{status:401})),{calls:2,entry:'unauthenticated'});
});
test('the six-second deadline covers both response headers and the streaming body, with two attempts in total',async()=>{
  assert.equal(accountEntryTimeoutMs,6000);
  for(const responseHeadersArrived of [false,true]){
    const attempts:AbortSignal[]=[];
    const result=await readAccountEntry(identity,new AbortController().signal,async(_,options)=>{
      const signal=options!.signal!;attempts.push(signal);
      if(!responseHeadersArrived)return new Promise<Response>((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
      return new Response(new ReadableStream({start(controller){
        signal.addEventListener('abort',()=>controller.error(signal.reason),{once:true});
      }}));
    },5);
    assert.equal(result,null);assert.equal(attempts.length,2);assert.ok(attempts.every(signal=>signal.aborted));
  }
});
test('an unknown, missing or contradictory v2 state cannot establish migration, even with genuine owner and destination links',async()=>{
  for(const payload of [
    {...moved,state:undefined},{...moved,state:'future'},{...moved,state:'legacy'},{...moved,showWithEditor:true},
    {...invitation,state:undefined},{...invitation,state:'moved'},{...invitation,archiveId:null},
  ])assert.deepEqual(await read(()=>Response.json(payload)),{calls:2,entry:null});
});
test('account switch or unmount cancels the in-flight request and does not retry or admit the retired owner',async()=>{
  const scope=new AbortController();let calls=0;
  const pending=readAccountEntry(identity,scope.signal,async(_,options)=>{
    calls++;return new Promise<Response>((_,reject)=>options!.signal!.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));
  });
  scope.abort();await assert.rejects(pending,{name:'AbortError'});assert.equal(calls,1);
});
test('a failed lazy editor offers a full document reload, which can fetch a new build after a missing chunk',()=>{
  const boundary=new AlphaWritingBoundary({children:'편집기'});
  assert.equal(boundary.render(),'편집기');
  boundary.state=AlphaWritingBoundary.getDerivedStateFromError();
  const fallback=boundary.render() as React.ReactElement<{children:React.ReactElement[]}>;
  assert.match(renderToStaticMarkup(fallback),/작성 화면을 불러오지 못했습니다/);
  const retry=fallback.props.children[1] as React.ReactElement<{onClick:()=>void;children:string}>;
  assert.equal(retry.props.children,'다시 불러오기');
  const old=Object.getOwnPropertyDescriptor(globalThis,'window');let reloads=0;
  try{
    Object.defineProperty(globalThis,'window',{value:{location:{reload:()=>reloads++}},configurable:true});
    retry.props.onClick();assert.equal(reloads,1);
  }finally{if(old)Object.defineProperty(globalThis,'window',old);else Reflect.deleteProperty(globalThis,'window');}
});
