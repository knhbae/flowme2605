/** TU_NEXT39=<checkout> node --import tsx --test scripts/alpha/tu-i3-parity.test.cjs
 * Identical clocks, IDs and inputs. No files written to the reference checkout. */
'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const {setImmediate:tick}=require('node:timers/promises');
require.extensions['.css']=m=>{m.exports={};};
const monday='2026-12-14',sunday='2026-12-13',now=Date.parse(monday+'T03:00Z'),owner='tu-parity';

// Read the local handlers and the existing React sheet test driver from each checkout.
// Fail if their source boundaries change. Copying the handlers would not test UI parity.
function bind(file,start,end,name,scope){
  const source=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
  const i=source.indexOf(start),j=source.indexOf(end,i+start.length);
  assert(i>=0 && j>i,'missing '+name+' in '+file);
  const body=ts.transpileModule(source.slice(i,j),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
  return Function(...Object.keys(scope),body+'\nreturn '+name)(...Object.values(scope));
}

async function scenario(root,kind,t){
  const use=createRequire(path.join(root,'package.json'));
  const lib=file=>use('./lib/flow/task-unit/'+file);
  const ui=file=>use('./components/flow/task-unit/'+file);
  const file=name=>path.join(root,'components/flow/task-unit/today',name);
  const React=use('react');
  const {newTaskId,newTimeBlockId,newFolderId,newSeriesId,newOpId}=lib('model/ids');
  const {createTuStore}=lib('store/create-store');
  const {memoryDatabase}=lib('store/idb');
  const {TuMemoryBackend}=lib('server/memory-backend');
  const {PreviewContext,SNACK_EVENT,snack}=ui('today/preview-context');
  const undoLast=fs.existsSync(file('undo-last.ts')) ? ui('today/undo-last').undoLast : undefined;
  const notices=[],ops=[],results=[],history=[],network=[];
  const server=new TuMemoryBackend([owner],()=>now);
  let counter=0,clock=now,local;
  const random=t.mock.method(crypto,'randomUUID',()=> '00000000-0000-4000-8000-'+String(++counter).padStart(12,'0'));
  const date=t.mock.method(Date,'now',()=>clock);
  const globals={React,window:new EventTarget(),CSS:{supports:()=>true},HTMLElement:class {}};
  const saved=Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]);
  Object.assign(globalThis,globals);
  const {BusyTodayOverdue}=ui('today/TodayV14Parts');
  window.addEventListener(SNACK_EVENT,e=>notices.push(e.detail));
  const database=memoryDatabase({durable:true,beforeComplete:kind=>kind==='local'?local?.():undefined});
  const device=async (main,storage=new Map())=>createTuStore({owner,autoSync:false,tabs:{},now:()=>clock,wait:async()=>{},
    database:main?database:memoryDatabase({durable:true}),
    open:{exists:true,state:'moved',epoch:1,seq:0,purgeFloor:0,settings:{},schemaVersion:1},
    storage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    transport:async r=>{
      const reply=server.handle(owner,r);
      if(main&&r.kind==='apply'){
        assert(reply.ok);ops.push(r.batch.commands);results.push(reply.value.results);
      }
      if(main)network.push(r.kind);
      return reply;
    }});
  const a=await device(true),b=await device(false);
  const snapshot=async stage=>{
    const s=await database.read();
    history.push({stage,undo:s.meta.undo,peek:a.peekUndo(),tasks:a.getTasks(),blocks:a.getTimeBlocks(),
      series:a.getAnchorSeries(),conflicts:a.getConflicts(),held:a.getHeld(),syncNotice:a.getSyncNotice(),
      receipts:s.meta.recordReceipts,dates:s.meta.dateReceipts,queue:[...s.outbox.values()]});
  };
  const settle=async predicate=>{
    for(let n=0;n<150;n++){
      await tick();await a.flush();await tick();
      if(predicate())return;
      await new Promise(resolve=>setTimeout(resolve,5));
    }
    assert.fail('timeout '+kind+' '+JSON.stringify(notices));
  };
  const start=async()=>{
    await a.flush();await b.flush();
    ops.length=results.length=network.length=0;
    await snapshot('before');
  };
  const block=(targetId,start,day=sunday)=>({kind:'block.put',opId:newOpId(),id:newTimeBlockId(),at:now,target:'task',targetId,day,start,minutes:60});
  const ctrlZ=()=>{
    const key=bind(file('TuToday.tsx'),'const key=(event:KeyboardEvent)=>{',"\n    window.addEventListener('keydown',key)",'key',
      {store:a,preview:true,wide:false,snack,undoLast});
    key({key:'z',ctrlKey:true,preventDefault(){}});
  };
  let sheet;
  try {
    if(kind==='conflict'||kind==='limit'){
      const ids=Array.from({length:4},()=>newTaskId());
      for(const [i,id] of ids.entries())await a.putTask(id,{title:'할 일 '+(i+1),do_unit:'day',do_date:sunday,do_time:'10:00',sort_key:'ABCD'[i]});
      const slot=block(ids[0],720);
      await a.commitOps([slot]);await start();
      const mount=bind(file('today2-d4.test.tsx'),'function mountBusySheet(',"\ntest('next14c r3 #2",'mountBusySheet',
        {React,BusyTodayOverdue,assert,...lib('compute/overdue')});
      sheet=mount(a,monday);
      const toast=()=>sheet.textOf(sheet.find('data-v14-busy-toast'));
      sheet.click('data-v14-busy-bulk-today');
      await settle(()=>sheet.find('data-v14-busy-toast-undo'));
      await b.flush();
      notices.push({toast:toast()});
      assert(ids.every(id=>b.getTask(id).do_date===monday));
      assert(b.getTimeBlocks().find(x=>x.id===slot.id).deleted_at);
      await snapshot('moved');
      if(kind==='conflict'){
        await b.moveTask(ids[1],{do_unit:'day',do_date:monday,do_time:'11:00'},'B',monday);
        await b.flush();ctrlZ();
        await settle(()=>!!a.getConflicts().length);
        await b.flush();
        assert.equal(b.getTask(ids[0]).do_date,sunday);
        assert.equal(b.getTask(ids[1]).do_time.slice(0,5),'11:00');
        assert.equal(b.getTimeBlocks().find(x=>x.id===slot.id).deleted_at,null);
        assert.match(notices.at(-1).text,/되돌렸어요/);
      } else {
        await b.commitOps([480,540,600,660].map(x=>block(ids[0],x)));
        await b.flush();sheet.click('data-v14-busy-toast-undo');
        await settle(()=>toast().includes('되돌리지 못했어요'));
        await b.flush();notices.push({toast:toast()});
        assert(ids.every(id=>b.getTask(id).do_date===monday));
        assert(results.at(-1).every(x=>x.result==='rejected'&&x.reason==='limit'));
      }
      assert.deepEqual(ops.at(-1).flatMap(cmd=>cmd.ops.map(o=>o.kind)).sort(),
        ['block.put','task.move','task.move','task.move','task.move']);
      assert.equal(ops.at(-1).length,1);
    } else if(kind==='timetable'){
      const id=newTaskId();
      await a.putTask(id,{title:'대표 시간',do_unit:'day',do_date:monday,do_time:'10:00',sort_key:'A'});
      const slot=block(id,720,monday);
      await a.commitOps([slot]);await a.flush();
      await a.commitOps([{...slot,opId:newOpId(),start:600}]);await start();
      const commit=bind(file('MobileTimetable.tsx'),'async function commit(res: TtResult', '\n  // ---- long press','commit',{store:a,snack});
      const task=a.getTask(id);
      await commit(ui('today/timetable-actions').ttClearTime(a,{kind:'task',task,baseSeq:task.seq},monday,monday));
      await a.flush();await b.flush();
      assert.equal(notices[0].text,'이 칸 시간을 뺐어요');
      assert.deepEqual(results.flat().map(x=>x.result),['noop','applied','applied']);
      assert.equal(b.getTask(id).own_values.duration,'1시간');
      assert(b.getTimeBlocks().find(x=>x.id===slot.id).deleted_at);
      await snapshot('promoted');
      await a.undo(notices[0].undo);await a.flush();
    } else if(kind==='paste'){
      const {createLineInput,holdLines}=ui('line/use-line-keys');
      const id=newTaskId(),area=Object.assign(new EventTarget(),{value:'항공권\n숙소',isConnected:true,selectionStart:6,selectionEnd:6,blur(){},setSelectionRange(){}});
      const keys=createLineInput(()=>({id,store:a,field:{current:area},place:()=>({parent_id:null,folder_id:null,do_unit:'none',do_date:null,do_time:null,sort_key:'M'})}));
      await start();
      local=()=>{throw Error('synthetic local failure');};
      const parts=area.value.split('\n').map((title,i)=>({kind:'task.put',id:i?newTaskId():id,at:now,opId:newOpId(),
        row:{title,do_unit:'none',sort_key:i?'N':'M'}}));
      await assert.rejects(a.commitOps(parts),/synthetic local failure/);
      assert.equal(a.getTasks().length,0);
      keys.begin();holdLines(id);
      // next39 ends the edit on blur. The new menu takes it first and the unmount ends it mid-save.
      const menu=async()=>{if(keys.settleFolderTitle)return keys.settleFolderTitle(area);keys.end();await tick();};
      let startWrite,release;
      const writing=new Promise(r=>{startWrite=r;});
      const gate=new Promise(r=>{release=r;});
      local=()=>{startWrite();return gate;};
      const retry=menu();
      await writing;
      clock+=100;area.isConnected=false;
      if(keys.settleFolderTitle)keys.end();
      release();await retry;await tick();await a.flush();
      assert.deepEqual(a.getTasks().map(x=>x.title).sort(),['숙소','항공권']);
      assert.equal(new Set(ops.flat(1).flatMap(cmd=>cmd.ops.map(o=>o.id))).size,2);
    } else {
      const id=newTaskId(),folder=newFolderId();
      await a.putFolder(folder,'시험 준비','A');
      await a.putTask(id,{title:'시험 날',folder_id:folder,do_unit:'none',sort_key:'A'});
      await a.flush();
      if(kind==='series'){
        await a.commitOps([{kind:'task.set',group:'extra',id,base:a.getTask(id).seq,opId:newOpId(),at:now,value:{own_values:{milestone:true}}}]);
        await a.flush();
        await a.commitOps([{kind:'series.put',id:newSeriesId(),at:now,opId:newOpId(),base:0,row:{
          folder_id:folder,anchor_task_id:id,anchor_title:'시험 날',start_unit:'day',start_offset:-14,end_count:7,until_offset:null,
          definition:{title:'단어 외우기',rule:{freq:'daily'}},origin:null,ext:{},projection_id:null}}]);
      }
      await start();
      if(kind==='series')assert.equal(a.getAnchorSeries().length,1);
      const {TaskActionsProvider}=ui('actions/TaskActions');
      const hooks=React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
      const states=[];
      function render(){
        let i=0;
        const prev=hooks.H;
        hooks.H={
          useState(init){
            const n=i++;
            if(!(n in states))states[n]=typeof init==='function'?init():init;
            return [states[n],v=>{states[n]=typeof v==='function'?v(states[n]):v;}];
          },
          useContext:ctx=>ctx===PreviewContext||ctx._currentValue,
          useRef:current=>({current}),useMemo:f=>f(),useCallback:f=>f,useEffect(){},useLayoutEffect(){},
          useSyncExternalStore:(_,get)=>get(),
        };
        try{return TaskActionsProvider({store:a,children:null});}finally{hooks.H=prev;}
      }
      function find(node){
        if(Array.isArray(node))return node.map(find).find(Boolean);
        if(!React.isValidElement(node))return;
        if(node.props.id===id && node.props.move)return node.props;
        return find(node.props.children);
      }
      render().props.value.openWhen(id);
      find(render()).move({do_unit:'day',do_date:'2026-12-17'});
      for(let n=0;n<200&&!notices.length;n++)await new Promise(r=>setTimeout(r,10));
      assert(notices[0]?.undo?.firstOpId,'expected original snackbar and undo');
      await a.flush();await b.flush();
      assert.equal(b.getTask(id).do_date,'2026-12-17');
      assert.equal(!!a.peekUndo().guardedDate,false);
      await snapshot('moved');
      if(kind==='series'){
        assert.deepEqual(results[0].map(x=>x.result),['applied','noop']);
        await a.undo(notices[0].undo);
      }else{
        await b.commitOps([{kind:'task.set',group:'order',id,opId:newOpId(),base:b.getTask(id).seq,at:now,value:{sort_key:'Z'}}]);
        await b.flush();await a.flush();
        ctrlZ();await tick();
      }
      await a.flush();await b.flush();
      assert.equal(b.getTask(id).do_date,null);
      if(kind==='series')assert.deepEqual(ops.at(-1)[0].ops.map(x=>x.kind),['task.move','series.put']);
    }
    await snapshot('after');
    assert(!ops.flat().some(cmd=>cmd.cmdId.startsWith('cmd-i3-')));
    return {ops,results,history,notices,network};
  } finally {
    sheet?.unmount();a.close();b.close();
    date.mock.restore();random.mock.restore();
    for(const [key,desc] of saved)if(desc)Object.defineProperty(globalThis,key,desc);else delete globalThis[key];
  }
}

for(const kind of ['conflict','paste','series','limit','timetable','normal']){
  test('next39 vs candidate / '+kind,{timeout:20000},async t=>{
    t.mock.timers.enable({apis:['Date'],now});
    const reference=process.env.TU_NEXT39;
    const candidate=path.resolve(__dirname,'../..');
    const run=async (root,label)=>{
      const result=await scenario(root,kind,t);
      if(process.env.TU_PARITY_OUTPUT)fs.writeFileSync(path.join(process.env.TU_PARITY_OUTPUT,kind+'-'+label+'.json'),JSON.stringify(result,null,2));
      return result;
    };
    const before=reference&&await run(reference,'next39');
    const after=await run(candidate,'candidate');
    if(before){
      assert.equal(JSON.stringify(after.ops),JSON.stringify(before.ops));
      assert.deepEqual(after.results,before.results);
      assert.deepEqual(after.network,before.network);
      assert.deepEqual(after.notices,before.notices);
      assert.deepEqual(after.history,before.history);
    }
  });
}
