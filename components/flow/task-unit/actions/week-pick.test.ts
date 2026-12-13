import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { weekPickPeriod, weekPickRows } from './week-pick';

const req = createRequire(__filename);
req.extensions['.css'] = m => { m.exports = {}; };
Object.assign(globalThis, { React });
const { SelectBarV2 } = req('./SelectBarV2') as typeof import('./SelectBarV2');

function task(id:string, changes:Partial<TuTask>={}):TuTask {
  return { id, title:id, folder_id:'f', parent_id:null, sort_key:id, status:'open', percent:0, memo:null,
    do_unit:'none', do_date:null, do_time:null, due_date:null, done_on:null, deleted_at:null, delete_batch:null,
    ext:{}, own_values:null, repeat_from:null, origin:null, seq:1, groups:{}, first_date:null, wait_since:null,
    moved_by_hand:false, notify_off:false, postpone_count:0, created_at:'', updated_at:'', ...changes };
}
function store(rows:TuTask[]) {
  return {deviceId:'device-a',getTask:(id:string)=>rows.find(r=>r.id===id),getTasks:()=>rows,getFolders:()=>[],
    getRepeats:()=>[],subscribe:()=>()=>{}} as unknown as TuStore;
}
const gap={months:0,days:-2};
const tasks=[task('항공권'),task('숙소',{due_date:'2026-12-18',own_values:{due_base:{id:'기준 날',gap}}}),
  task('이동',{folder_id:'other'}),task('끝냄',{status:'done'}),task('안 함',{status:'skipped'}),
  task('지움',{deleted_at:'2026-12-10'}),task('하위',{parent_id:'항공권'}),task('날짜',{do_unit:'day',do_date:'2026-12-13'}),
  task('일정',{ext:{event:{v:1}}}),task('반복',{repeat_from:{migration_series:'반복'}}),task('기준 날',{own_values:{milestone:true}}),
  task('하는 중',{ext:{ongoing:{mode:'active',started_on:'2026-12-01',active_since:'2026-12-01'}}}),
  task('기다림',{own_values:{base:{id:'기준 날',gap}}})];

for (const weekly of [false, true]) test((weekly ? '주' : '일반') + ' 고르기에서 두 행의 터치 시작을 취소하지 않고 클릭으로 선택한다', t => {
  const {TaskActionsProvider} = req('./TaskActions') as typeof import('./TaskActions');
  const {PreviewContext} = req('../today/preview-context') as typeof import('../today/preview-context');
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Element');
  class Target {
    constructor(readonly dataset: {tuLine:string}) {}
    closest(selector:string) { return ['[data-tu-line]', '[data-tu-select-line]'].includes(selector) ? this : null; }
  }
  Object.defineProperty(globalThis, 'Element', {configurable:true, value:Target});
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'Element', previous); else Reflect.deleteProperty(globalThis, 'Element'); });
  const data = store(tasks), rows = weekPickRows(tasks, 'f');
  let count = 0;
  function Capture() {
    const {value,children} = TaskActionsProvider({store:data,children:null}).props;
    if (!value.selecting) {
      if (weekly) value.beginWeekSelect({folderId:'f',rows:()=>rows});
      else value.beginSelect();
    } else {
      count = value.selected.size;
      if (count === 2) return null;
      const target = new Target({tuLine:rows[count].id});
      const event = {target, pointerType:'touch', preventDefault:t.mock.fn(), stopPropagation:t.mock.fn()};
      children.props.onPointerDownCapture(event);
      assert.equal(event.preventDefault.mock.callCount(), 0);
      children.props.onClickCapture(event);
      assert.equal(event.stopPropagation.mock.callCount(), 1);
    }
    return null;
  }
  renderToStaticMarkup(React.createElement(PreviewContext.Provider,{value:true},React.createElement(Capture)));
  assert.equal(count, 2);
});

test('주간 모두는 이 폴더의 날짜 없는 할 일과 마감만 있는 일을 고른다', () => {
  const chosen=weekPickRows(tasks,'f');
  assert.deepEqual(chosen.map(r=>r.id),['항공권','숙소']);
  const to={do_unit:'week' as const,do_date:'2026-12-14',do_time:null};
  const ops=transferTasks(store(tasks),chosen.map(r=>r.id),{when:to},'move','2026-12-13');
  assert.equal(ops.length,2);
  for(const op of ops){assert.equal(op.kind,'task.move');if(op.kind==='task.move')assert.deepEqual(op.to,to);}
  assert.equal(tasks[1].due_date,'2026-12-18');
});

type Button=React.ReactElement<{children?:React.ReactNode;onClick:()=>void;'data-v2-act'?:string;'data-v2-all'?:string}>;
function buttons(node:React.ReactNode):Button[] {
  return React.Children.toArray(node).flatMap(child=>{
    if(!React.isValidElement<Button['props']>(child))return [];
    return child.type==='button'?[child]:buttons(child.props.children);
  });
}
test('토요일에 열린 막대는 자정을 넘기면 새 기간을 보여 주고 일요일에는 다음 주 버튼 하나만 쓴다',t=>{
  const saturday=new Date(2026,11,12,23,59), sunday=new Date(2026,11,13,0,1);
  t.mock.timers.enable({apis:['Date'],now:saturday});
  let dates:string[]=[],selected=new Set<string>(['숙소']);
  const rows=weekPickRows(tasks,'f');
  function render(){
    let found:Button[]=[];
    function Capture(){found=buttons(SelectBarV2({store:store(tasks),selected,setSelected:next=>{selected=next;},
      order:()=>rows.map(r=>r.id),cancel:()=>{},moveDate:()=>{},weekMove:(_ids,p)=>dates.push(p.start)}));return null;}
    renderToStaticMarkup(React.createElement(Capture));
    return found;
  }
  const all=render().find(b=>b.props['data-v2-all']==='');
  all!.props.onClick();
  assert.deepEqual([...selected],['항공권','숙소']);
  const first=render().find(b=>b.props['data-v2-act']==='week')!;
  assert.equal(first.props.children,'이번 주 안에 12/7~12/13');
  t.mock.timers.setTime(+sunday);
  first.props.onClick();
  assert.deepEqual(dates,[]);
  const sundayButtons=render(), period=sundayButtons.filter(b=>b.props['data-v2-act']==='week');
  assert.equal(period.length,1);
  assert.equal(period[0].props.children,'다음 주 안에 12/14~12/20');
  assert.ok(sundayButtons.some(b=>b.props['data-v2-act']==='date'));
  period[0].props.onClick();
  assert.deepEqual(dates,['2026-12-14']);
  assert.equal(weekPickPeriod('2027-01-01').label,'이번 주 안에 12/28~1/3');
});

test('주간 지정 명령의 500개 한도를 저장 전에 확인한다',()=>{
  const rows=Array.from({length:501},(_,n)=>task('t'+n)), data=store(rows);
  const dest={when:{do_unit:'week' as const,do_date:'2026-12-14'}};
  const ids=rows.map(r=>r.id);
  assert.equal(transferTasks(data,ids.slice(0,500),dest,'move').length,500);
  assert.throws(()=>transferTasks(data,ids,dest,'move'),/한 번에/);
});

for(const action of ['week','date','delete','folder']) test('folder-move-after-select filters '+action+' at the final tap',async t=>{
  const rows = [task('항공권'),task('숙소')];
  const data = store(rows);
  let selected = new Set(rows.map(r=>r.id));
  const applied:string[] = [], messages:string[] = [];
  const events = new EventTarget();
  const previous=Object.getOwnPropertyDescriptor(globalThis,'window');
  Object.defineProperty(globalThis,'window',{configurable:true,value:events});
  t.after(()=>{if(previous)Object.defineProperty(globalThis,'window',previous);else Reflect.deleteProperty(globalThis,'window');});
  const {SNACK_EVENT}=req('../today/preview-context') as typeof import('../today/preview-context');
  events.addEventListener(SNACK_EVENT, e=>messages.push((e as CustomEvent).detail.text));
  data.commitOps=async ops=>{applied.push(...ops.map(op=>op.id));};
  const take=(ids:string[])=>{applied.push(...ids);};
  let tap:()=>unknown=()=>assert.fail('missing action');
  let stage=0;
  function Capture(){
    const bar=SelectBarV2({store:data,selected,setSelected:s=>{selected=s;},
      order:()=>weekPickRows(rows,'f').map(r=>r.id),cancel:()=>{},moveDate:take,weekMove:take});
    const button=buttons(bar).find(b=>b.props['data-v2-act']===action);
    if(action!=='folder'){tap=button!.props.onClick;return null;}
    // Open the real picker and confirm sheet before sync changes the folder.
    const parts=React.Children.toArray(bar.props.children).filter(React.isValidElement) as React.ReactElement<{
      pick?:(id:null)=>void;go?:()=>Promise<void>}>[];
    if(stage===0){stage++;button!.props.onClick();}
    else if(stage===1){stage++;parts.find(p=>p.props.pick)!.props.pick!(null);}
    else tap=parts.find(p=>p.props.go)!.props.go!;
    return null;
  }
  renderToStaticMarkup(React.createElement(Capture));
  assert.deepEqual(applied,[]);
  rows[1]={...rows[1],folder_id:'other',seq:2};
  await tap();
  assert.deepEqual([...selected],['항공권']);
  assert.deepEqual([...new Set(applied)],['항공권']);
  assert.ok(messages.includes('1개는 다른 기기에서 바뀌어 뺐어요'));
});
