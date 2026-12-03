import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { newRepeatId,newOpId,newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { getDraft,setOccurrence,splitSeries,stopSeries } from '../../../../lib/flow/task-unit/repeat/commands';

// Node's static React renderer has no browser stylesheet loader.
const req=createRequire(__filename);
req.extensions['.css']=m=>{m.exports={};};
Object.assign(globalThis,{React});
const {RepeatList,FolderRepeats}=req('./RepeatList') as typeof import('./RepeatList');
const {RepeatRuleSheet}=req('./RepeatRuleSheet') as typeof import('./RepeatRuleSheet');
const {PropertyBar}=req('../line/PropertyBar') as typeof import('../line/PropertyBar');
const {LineMenu}=req('../today/LineMenu') as typeof import('../today/LineMenu');
const html=(type:React.ElementType,props:object)=>renderToStaticMarkup(React.createElement(type,props));
const today='2026-11-18',day='2026-11-19',noop=()=>{};
function renderTree<P>(Comp:(props:P)=>React.ReactNode,props:P):React.ReactNode{
  const internals=(React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?:{H?:unknown};
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prev=internals?.H;
  const dispatcher={
    useState:(init:unknown)=>[typeof init==='function'?(init as ()=>unknown)():init,()=>{}],
    useMemo:(fn:()=>unknown)=>fn(),
    useCallback:(fn:unknown)=>fn,
    useRef:(init:unknown)=>({current:init}),
    useEffect:()=>{},
    useLayoutEffect:()=>{},
    useContext:(ctx:{_currentValue?:unknown})=>ctx._currentValue,
    useSyncExternalStore:(_sub:unknown,getSnap:()=>unknown)=>getSnap(),
  };
  if(internals)internals.H=dispatcher;
  try{return Comp(props);}finally{if(internals)internals.H=prev;}
}
function findElement(node:React.ReactNode,pred:(el:React.ReactElement<Record<string,unknown>>)=>boolean):React.ReactElement<Record<string,unknown>>|null{
  if(!node || typeof node!=='object')return null;
  if(Array.isArray(node)){for(const child of node){const hit=findElement(child,pred);if(hit)return hit;}return null;}
  const el=node as React.ReactElement<Record<string,unknown>>;
  if(pred(el))return el;
  return el.props && 'children' in el.props ? findElement(el.props.children as React.ReactNode,pred) : null;
}
async function sample(run:(store:TuStore,rule:TuRepeat)=>Promise<void>|void){
  const storage=new Map<string,string>();
  const store=await createTuStore({owner:'s3-static-ui',database:memoryDatabase({durable:true}),autoSync:false,tabs:{},
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>{storage.set(k,v);},removeItem:k=>{storage.delete(k);}},
    transport:async()=>{throw Error('unexpected request');},wait:async()=>{}});
  try{
    const id=newRepeatId();await store.commitOps([{kind:'repeat.put',id,opId:newOpId(),at:Date.now(),row:{title:'검토하기',rule:{freq:'weekly',weekdays:[1,4]},
      start_date:today,ends:{kind:'none'},folder_id:null,checklist:[{id:newTaskId(),title:'메모 읽기'}],time:'08:30'}}]);
    await run(store,store.getRepeats()[0]);
  }finally{store.close();}
}
test('today/calendar project an editable virtual row with stable repeat and day identities, no generic task editor or writes',async()=>{
  await sample((store,repeat)=>{
    const list=html(RepeatList,{store,from:day,to:day,unit:'day',today});
    assert.ok(list.includes('data-tu-repeat="'+repeat.id+'"'));assert.ok(list.includes('data-tu-occ-day="'+day+'"'));
    for(const label of ['검토하기','메모 읽기','08:30','반복 할 일 메뉴'])assert.ok(list.includes(label),label);
    assert.doesNotMatch(list,/data-tu-title|data-tu-blank/);assert.deepEqual(store.getOccurrences(),[]);
    assert.equal(html(RepeatList,{store,from:today,to:today,today}),'');
    assert.equal(html(RepeatList,{store,from:day,to:day,unit:'week',today}),'');
    assert.equal(html(RepeatList,{store,from:day,to:day,folderId:'elsewhere',today}),'');
  });
});
test('folder rule header opens the same editor that the writing bar exposes; picker renders saved controls and cancellation',async()=>{
  await sample((store,repeat)=>{
    assert.ok(html(FolderRepeats,{store,folderId:null,today}).includes('매주 월·목'));
    // Folder rule header (RepeatList.tsx) and the writing line (TuLine.tsx) both open RuleEditor, which lazy-loads RepeatRuleSheet.
    assert.match(fs.readFileSync(path.join(__dirname,'RepeatList.tsx'),'utf8'),/<RuleEditor\b/);
    assert.match(fs.readFileSync(path.join(__dirname,'../line/TuLine.tsx'),'utf8'),/<RuleEditor\b/);
    assert.match(fs.readFileSync(path.join(__dirname,'RuleEditor.tsx'),'utf8'),/import\(['"]\.\/RepeatRuleSheet['"]\)/);
    const rule=html(RepeatRuleSheet,{draft:repeat,minDay:today,save:async()=>{},close:noop});
    for(const text of ['매일','평일마다','매주','매달','매달 말일','매년','월요일','목요일','시작하는 날','끝 없음','날짜까지','몇 번','이 반복은 알림 끄기','취소','저장'])
      assert.ok(rule.includes(text),text);
    assert.match(rule,/aria-label="목요일" aria-pressed="true"/);assert.match(rule,/aria-label="화요일" aria-pressed="false"/);
    let saved=false,closed=false;
    const tree=renderTree(RepeatRuleSheet,{draft:repeat,minDay:today,save:async()=>{saved=true;},close:()=>{closed=true;}});
    const cancelBtn=findElement(tree,el=>el.type==='button' && el.props.children==='취소');
    assert.ok(cancelBtn,'cancel button rendered');
    (cancelBtn.props.onClick as ()=>void)();
    assert.equal(closed,true,'cancel closes the sheet');
    assert.equal(saved,false,'cancel does not save');
    const bar=html(PropertyBar,{when:{do_unit:'day',do_date:today,do_time:null},due:null,folderId:null,folders:[],
      onDay:noop,onDue:noop,onFolder:noop,onRepeat:noop,createFolder:noop,close:noop});
    assert.match(bar,/>반복<\/button>/);
    assert.deepEqual(store.getOccurrences(),[]);
    assert.deepEqual(store.getRepeats().map(r=>({id:r.id,rule:r.rule,time:r.time})),[{id:repeat.id,rule:repeat.rule,time:repeat.time}]);
  });
});
test('changing the folder rule after checking today, then stopping it, leaves one checked row bound to the original occurrence',async()=>{
  await sample(async(store,repeat)=>{
    await setOccurrence(store,repeat,day,{item:{id:repeat.checklist[0].id,done:true}});
    await splitSeries(store,repeat,day,{...getDraft(repeat),time:'14:00',start_date:day});
    const next=store.getRepeats().find(r=>r.prev_repeat_id===repeat.id)!;
    const verify=()=>{
      for(const markup of [html(FolderRepeats,{store,folderId:null,today:day}),html(RepeatList,{store,from:day,to:day,today:day})]){
        assert.equal(markup.match(/data-tu-occ-day=/g)?.length,1);assert.ok(markup.includes('data-tu-repeat="'+repeat.id+'"'));
        assert.match(markup,/data-tu-occ-status="done"/);assert.match(markup,/08:30/);assert.doesNotMatch(markup,/14:00/);
      }
    };
    verify();await stopSeries(store,next,day,day);verify();
    assert.equal(store.getOccurrences().filter(o=>o.status==='done').length,1);
  });
});
test('timed normal tasks expose the notification toggle and edited occurrences render their own status and title',async()=>{
  await sample(async(store,repeat)=>{
    const tid=newTaskId();await store.putTask(tid,{title:'약속',sort_key:'K',do_unit:'day',do_date:today,do_time:'09:55'});
    const task=store.getTask(tid)!;
    assert.ok(html(LineMenu,{task,choose:noop,close:noop}).includes('이 일은 알리지 않기'));
    assert.ok(html(LineMenu,{task:{...task,notify_off:true},choose:noop,close:noop}).includes('알림 받기'));
    await store.commitOps([{kind:'occ.put',id:repeat.id,opId:newOpId(),at:Date.now(),day,base:0,value:{status:'skipped',title_snapshot:'이번 제목',time:null}}]);
    const rendered=html(RepeatList,{store,from:day,to:day,today});
    assert.match(rendered,/이번 제목/);assert.match(rendered,/이번은 안 함/);assert.doesNotMatch(rendered,/08:30/);
    assert.match(html(RepeatList,{store,from:'2026-11-23',to:'2026-11-23',today}),/검토하기/);
  });
});
test('rule editor: a 매주/매달 안에 series names the week or month it starts with under 시작하는 날',()=>{
  const base={title:'걷기',folder_id:null,memo:null,time:null,checklist:[],notify_off:false,ends:{kind:'none'} as const};
  const week=html(RepeatRuleSheet,{draft:{...base,rule:{freq:'weekly',period_only:true},start_date:'2026-11-25'},minDay:'2026-11-25',save:async()=>{},close:noop});
  assert.match(week,/data-tu-period-start="">11\/23\(월\) 주부터</);assert.ok(week.includes('시작하는 날'));
  const month=html(RepeatRuleSheet,{draft:{...base,rule:{freq:'monthly',period_only:true},start_date:'2026-11-25'},minDay:'2026-11-25',save:async()=>{},close:noop});
  assert.match(month,/data-tu-period-start="">11월부터</);
  const days=html(RepeatRuleSheet,{draft:{...base,rule:{freq:'weekly',weekdays:[3]},start_date:'2026-11-25'},minDay:'2026-11-25',save:async()=>{},close:noop});
  assert.doesNotMatch(days,/data-tu-period-start/);
});
