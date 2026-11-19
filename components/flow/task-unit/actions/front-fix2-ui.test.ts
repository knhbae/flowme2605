import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newFolderId,newTaskId } from '../../../../lib/flow/task-unit/model/ids';
import { createTuStore } from '../../../../lib/flow/task-unit/store/create-store';
import { memoryDatabase } from '../../../../lib/flow/task-unit/store/idb';
import { blockKey,buildTaskBlocks } from '../../../../lib/flow/task-unit/compute/today-window';
import { addDays,localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { deleteFolderForUndo } from './folder-delete';
import { splitPlan,splitSiblingPlace } from '../line/split-merge';

const req=createRequire(__filename);req.extensions['.css']=m=>{m.exports={};};Object.assign(globalThis,{React});
const {TaskActionToast}=req('./TaskActions') as typeof import('./TaskActions');
const {MoveSheet}=req('../today/MoveSheet') as typeof import('../today/MoveSheet');
const {LineMenu}=req('../today/LineMenu') as typeof import('../today/LineMenu');
const {DayBlock}=req('../today/DayBlock') as typeof import('../today/DayBlock');
const today='2026-11-18',noop=()=>{};
async function open(){
  const storage=new Map<string,string>();
  return createTuStore({owner:'front-fix2-static-ui',database:memoryDatabase({durable:true}),tabs:{},autoSync:false,online:()=>false,
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:key=>storage.get(key)??null,setItem:(key,v)=>{storage.set(key,v);},removeItem:key=>{storage.delete(key);}}});
}
test('rendered folder notice exposes exactly one Undo after the local write and disappears immediately after Undo or held rejection',async()=>{
  const store=await open();
  try{
    const id=newFolderId();await store.putFolder(id,'새 폴더','M');
    const target=await deleteFolderForUndo(store,id,false),notice={text:'이 기기에서 폴더를 지웠습니다.',folderDelete:target};
    const render=(s=store)=>renderToStaticMarkup(React.createElement(TaskActionToast,{store:s,notice,dismiss:noop,failed:noop}));
    const out=render();assert.match(out,/role="status"/);assert.match(out,/이 기기에서 폴더를 지웠습니다/);assert.equal(out.match(/되돌리기/g)?.length,1);
    const held={cmdId:'held',ops:[{kind:'folder.delete' as const,id,at:0,base:0,opId:'op',deleteBatch:target.deleteBatch,withTasks:false}],reason:'invalid',heldAt:0};
    assert.equal(render({...store,getHeld:()=>[held]}),'');
    await store.undo(target);assert.equal(render(),'');
  }finally{store.close();}
});
test('partial tasks have one move menu and the move and copy date rows start with tomorrow under the task title',async()=>{
  const store=await open();
  try{
    const id=newTaskId(),today=localToday(),tomorrow=addDays(today,1);
    await store.putTask(id,{title:'도서관 들르기',sort_key:'A',do_unit:'day',do_date:today});
    await store.setProgress(id,40,today);
    const task=store.getTask(id)!;
    const menu=renderToStaticMarkup(React.createElement(LineMenu,{task,choose:noop,close:noop}));
    assert.match(menu,/>옮기기<\/button>/);assert.doesNotMatch(menu,/내일 이어 하기/);
    for(const mode of ['move','copy'] as const){
      const out=renderToStaticMarkup(React.createElement(MoveSheet,{title:task.title,when:task,mode,folders:[],direct:noop,choose:noop,chooseFolder:noop,close:noop,maxDay:tomorrow}));
      assert.match(out,/<h2>도서관 들르기<\/h2>/);
      const week=out.split('aria-label="하는 날 고르기">')[1].split('</div>')[0];
      const buttons=[...week.matchAll(/<button([^>]*)>([^<]+)<small>(\d+)<\/small><\/button>/g)];
      assert.equal(buttons.length,7);assert.equal(buttons[0][2],'내일');
      for(const [i,button] of buttons.entries()){
        assert.equal(Number(button[3]),Number(addDays(tomorrow,i).slice(8)));
        assert.equal(button[1].includes('disabled'),i>0);
      }
    }
  }finally{store.close();}
});
test('today block renders the original deadline and a newly split sibling with no inherited deadline',async()=>{
  const store=await open();
  try{
    const id=newTaskId(),p={do_unit:'none' as const,do_date:null,due_date:today,parent_id:null,folder_id:null,sort_key:'F'};
    await store.putTask(id,{...p,title:'보고서자료',memo:'원문 메모'});
    const row=store.getTask(id)!;const plan=splitPlan(id,row,['보고서','자료'],p,[],'YY',row.seq,splitSiblingPlace(p,today));
    await store.commitOps(plan.ops);
    const block=buildTaskBlocks(store.getTasks(),store.getFolders(),today).get(blockKey('day',today))!;
    const markup=renderToStaticMarkup(React.createElement(DayBlock,{block,today,store,menu:noop,menuBlock:null,childOf:null,memoId:null,onMemoClose:noop,editing:noop,
      heldIds:new Set<string>(),conflicts:new Map(),showHeld:noop,choose:noop,moveGroup:noop,showBlank:false}));
    assert.ok(markup.includes('data-tu-line="'+id+'"'));assert.ok(markup.includes('data-tu-line="'+plan.focusId+'"'));
    assert.ok(markup.includes('보고서'));assert.ok(markup.includes('자료'));assert.ok(markup.includes('원문 메모'));
    assert.equal(markup.match(/마감일 오늘/g)?.length,1);
  }finally{store.close();}
});
