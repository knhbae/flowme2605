'use client';
import { useEffect,useRef,useState } from 'react';
import { flowTaskUnit,resolveFlowSelection } from '../../../../lib/flow/task-unit/flow/projection';
import { periodEnd } from '../../../../lib/flow/task-unit/compute/dates';
import { isV14Draft,type FlowPublic,type FlowPublicV14,type TakeChoice,type TakeChoiceV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { FlowImport,FlowReply,FlowState,FlowWrite } from '../../../../lib/flow/task-unit/flow/api';
import type { PrivateCall } from './Access';
import { nextFolderName,visibleDate } from './choices';
import { PastSteps } from './PastSteps';
import { rememberedPreview } from '../../../../lib/flow/task-unit/compute/today-v4';
import { readAnchorName, saveAnchorName, suggestedAnchorName } from './anchor-name';
import { planAnchorName } from '../../../../lib/flow/task-unit/flow/anchor-fixed';
import { ImportV12 } from './ImportV12';
import { V14_UI } from '../v14-flag';
import { FlowImportSheet } from '../import/FlowImportSheet';
import { fromFlowPublic, rereadFlowPreview, type ImportPreviewModel } from '../import/preview-model';
import { startUnclearSteps } from '../../../../lib/flow/task-unit/flow/place-v14';
import { eulReul } from '../../../../lib/flow/task-unit/compute/today-d4';

function stateOf(reply:unknown):FlowState {
  const result=reply as FlowReply|undefined;
  if(!result?.ok)throw Error(result?.reason??'unavailable');
  const value=result.value;
  if(!value||!Number.isSafeInteger(value.epoch)||!Array.isArray(value.imports)||!Array.isArray(value.folderNames)||
    !value.folderNames.every(n=>typeof n==='string')||!value.dayCounts||typeof value.dayCounts!=='object')throw Error('invalid');
  return value;
}
export function importErrorText(error:unknown){
  const reason=error instanceof Error?error.message:'';
  if(['unauthenticated','session-changed'].includes(reason))return '로그인을 다시 확인해 주세요.';
  if(['not-enabled','not-moved'].includes(reason))return '내 공간에서 새 할 일 화면으로 옮긴 뒤 가져올 수 있습니다.';
  if(['folder-name','duplicate-folder'].includes(reason))return '같은 이름의 폴더가 있습니다. 폴더 이름을 바꿔 주세요.';
  if(reason==='stale'||reason==='epoch-mismatch')return '다른 기기에서 상태가 바뀌었습니다. 최신 내용을 확인한 뒤 다시 선택해 주세요.';
  if(reason==='not-found')return '이 판을 가져올 수 없습니다. 공개 링크를 다시 열어 최신 판을 확인해 주세요.';
  if(reason==='limit')return '가져올 수 있는 항목 수를 넘었습니다. 범위를 줄여 주세요.';
  // r5 rule 7 (Codex r4 P1-11): the server cannot write date rules now; a Flow with them is not taken in at all.
  if(reason==='series-off')return '지금은 날짜 규칙이 있는 Flow를 받을 수 없어요 · 잠시 뒤 다시';
  // r5 rule 4 (Codex r4 P0-02): an older screen's 가져오기 되돌리기 (there is none any more).
  if(reason==='gone')return '이미 받은 Flow예요 · 폴더에서 지울 수 있어요';
  if(reason==='invalid')return '가져오지 못했어요. 선택을 확인한 뒤 다시 해 주세요.';
  return '요청 결과를 확인하지 못했습니다. 다시 확인해 주세요.';
}
const errorText=importErrorText;
type Receipt={id:string;folderId:string;seq:number;affected:number;epoch:number};
export function importReceipt(state:FlowState,flow:FlowPublic|FlowPublicV14):Receipt {
  const row=state.imports.find(r=>r.id===state.importId&&r.folderId===state.folderId&&r.flowId===flow.flowId&&r.versionId===flow.versionId&&!r.undone);
  if(!row||!Number.isSafeInteger(row.seq)||!Number.isInteger(state.affected)||state.affected!<0)throw Error('invalid');
  return {id:row.id,folderId:row.folderId,seq:row.seq,affected:state.affected!,epoch:state.epoch};
}
type Intent=Omit<Extract<FlowWrite,{kind:'import.create'}>,'requestId'>|Omit<Extract<FlowWrite,{kind:'import.again'}>,'requestId'>;
type Remembered=Intent & {requestId:string};
export function durableRequest(intent:Intent,key:string,storage:Pick<Storage,'getItem'|'setItem'>):Remembered {
  const raw=storage.getItem(key);
  if(raw){
    const cached=JSON.parse(raw) as Remembered;
    if(JSON.stringify({...cached,requestId:undefined})!==JSON.stringify(intent))throw Error('pending');
    if(typeof cached.requestId==='string')return cached;
    throw Error('pending');
  }
  const request={...intent,requestId:crypto.randomUUID()};
  storage.setItem(key,JSON.stringify(request));return request;
}
export function placement(flow:FlowPublic,choice:TakeChoice,today:string){
  const counts=new Map<string,{date:string|null;end:string|null;count:number}>();
  for(const row of resolveFlowSelection(flow,choice,today).steps){
    const end=periodEnd(row.wasPast&&!row.done||row.step.when.unit==='none'?'day':flowTaskUnit(row.step.when.unit),row.date);
    const key=(row.date??'')+'/'+(end??''),old=counts.get(key);
    if(old)old.count++;else counts.set(key,{date:row.date,end,count:1});
  }
  return [...counts].sort(([a],[b])=>a.localeCompare(b)).map(([,value])=>value);
}
export function importListEffectKey(flowId:string,versionId:string,previousId:string|undefined,key:string,attempt:number){
  return [flowId,versionId,previousId??'',key,attempt].join('\0');
}
export type ImportWriteOutcome={kind:'aborted'}|{kind:'ok';receipt:Receipt;state:FlowState}|{kind:'rejected';reason:string;clearPending:boolean};
export async function runImportWrite(args:{
  request:Remembered;key:string;flow:FlowPublic|FlowPublicV14;call:PrivateCall;signal:AbortSignal;
  storage:Pick<Storage,'removeItem'>;
}):Promise<ImportWriteOutcome>{
  const reply=await args.call(args.request,args.signal) as FlowReply;
  if(args.signal.aborted)return {kind:'aborted'};
  if(reply?.ok===false){
    const clearPending=!['unavailable','unauthenticated'].includes(reply.reason);
    if(clearPending)args.storage.removeItem(args.key);
    return {kind:'rejected',reason:reply.reason,clearPending};
  }
  const nextState=stateOf(reply);
  const receipt=importReceipt(nextState,args.flow);
  try{args.storage.removeItem(args.key);}catch{/* The confirmed receipt is already visible. */}
  return {kind:'ok',receipt,state:nextState};
}
type Props={owner:string;flow:FlowPublic|FlowPublicV14;choice:TakeChoice|TakeChoiceV14;today:string;call:PrivateCall;onChange:(c:TakeChoiceV14)=>void;
  prepareCreate?:(signal:AbortSignal)=>Promise<number|null>;
  carried:boolean;onDone:()=>void;onBack:()=>void;previous?:FlowImport;followDates?:boolean};
export function ImportFolder({owner,flow,choice,today,call,prepareCreate,onChange,carried,onDone,onBack,previous,followDates}:Props){
  const v14=isV14Draft(flow);
  const [state,setState]=useState<FlowState|null>(null),[name,setName]=useState(''),[message,setMessage]=useState('');
  const [busy,setBusy]=useState(false),[attempt,refresh]=useState(0),[receipt,setReceipt]=useState<Receipt|null>(null);
  const [pending,setPending]=useState<Remembered|null>(null);
  const job=useRef<AbortController|null>(null),locked=useRef(false);
  const callRef=useRef(call);callRef.current=call;
  const flowRef=useRef(flow);flowRef.current=flow;
  const previousRef=useRef(previous);previousRef.current=previous;
  const started=useRef(choice);
  // flow-import-v1: preview accounts (the device copy of the account's preview flag) get the new form.
  const [preview]=useState(()=>typeof window!=='undefined'&&rememberedPreview(window.localStorage,owner));
  const [anchorName,setAnchorNameState]=useState(()=>v14?((flow as FlowPublicV14).anchors?.[0]?.label??''):((typeof window!=='undefined'&&readAnchorName(window.localStorage,flow.flowId))||planAnchorName(flow.planText)||suggestedAnchorName(flow as FlowPublic)));
  const setAnchorName=(n:string)=>{setAnchorNameState(n);if(typeof window!=='undefined')saveAnchorName(window.localStorage,flow.flowId,n);};
  const key='flowme:take:write:'+owner+':'+flow.flowId+':'+flow.versionId+':'+(previous?.id??'public');
  const listKey=importListEffectKey(flow.flowId,flow.versionId,previous?.id,key,attempt);
  useEffect(()=>()=>{job.current?.abort();},[]);
  useEffect(()=>{
    const controller=new AbortController();setMessage('');
    const currentFlow=flowRef.current,currentPrev=previousRef.current;
    void callRef.current({kind:'list'},controller.signal).then(reply=>{
      if(controller.signal.aborted)return;
      const current=stateOf(reply);
      const raw=window.sessionStorage.getItem(key);
      if(raw){
        const cached=JSON.parse(raw) as Remembered;
        if(typeof cached?.requestId!=='string'||!Number.isSafeInteger(cached.epoch))throw Error('invalid');
        // r5 rule 4: a 되돌리기 an older screen kept is dropped, not sent (there is none any more).
        if((cached.kind as string)==='import.undo')window.sessionStorage.removeItem(key);
        else{
          const matched=cached.kind==='import.create' ? cached.flowId===currentFlow.flowId&&cached.versionId===currentFlow.versionId&&!currentPrev : cached.importId===currentPrev?.id;
          if(!matched)throw Error('invalid');
          setPending(cached);setName(cached.folderName);
        }
      }
      setState(current);setName(prior=>prior||nextFolderName(currentFlow.title,current.folderNames));
      setReceipt(old=>{
        if(!old)return old;
        const latest=current.imports.find(r=>r.id===old.id);
        return latest&&!latest.undone?{...old,seq:latest.seq,epoch:current.epoch}:old;
      });
    }).catch(error=>{if(!controller.signal.aborted)setMessage(errorText(error));});
    return ()=>{controller.abort();};
  },[listKey]);
  let plan:ReturnType<typeof placement>|null=null;
  if(!v14)try{plan=placement(flow as FlowPublic,choice,today);}catch{/* Show the editable choices that need a new day. */}
  // `sent`: the choice a sheet just built (FlowImportV14Bridge), not yet in this render's `choice`.
  async function write(sent?:TakeChoiceV14){
    const chosen=sent??choice;
    const ready=v14?chosen.selected.length>0:!!plan?.length;
    if(!state||locked.current||(!pending&&(receipt||!ready||!name.trim())))return;
    locked.current=true;setBusy(true);setMessage('');
    const controller=new AbortController();job.current=controller;
    try{
      // A new workspace gets its epoch on confirmation, before saving consent and the durable import request.
      // A retry always keeps the original epoch and request id.
      let epoch=state.epoch;
      if(epoch===0){
        if(previous||pending||!prepareCreate)throw Error('epoch-mismatch');
        const started=await prepareCreate(controller.signal);
        if(controller.signal.aborted)return;
        if(!started)throw Error('not-enabled');
        epoch=started;
        setState({...state,epoch});
      }
      const prev=previousRef.current,curFlow=flowRef.current;
      const take={epoch,choice:chosen,folderName:name.trim(),today};
      const intent:Intent=prev?{kind:'import.again',importId:prev.id,base:state.imports.find(r=>r.id===prev.id)?.seq??prev.seq,...take}
        :{kind:'import.create',flowId:curFlow.flowId,versionId:curFlow.versionId,...(followDates?{firstCut:true as const}:{}),...take};
      const request=pending??durableRequest(intent,key,window.sessionStorage);
      setPending(request);
      const outcome=await runImportWrite({request,key,flow:curFlow,call:callRef.current,signal:controller.signal,storage:window.sessionStorage});
      if(outcome.kind==='aborted')return;
      if(outcome.kind==='rejected'){if(outcome.clearPending)setPending(null);throw Error(outcome.reason);}
      setState(outcome.state);setReceipt(outcome.receipt);onDone();
      if(preview)saveAnchorName(window.localStorage,outcome.receipt.id,anchorName);
      setPending(null);
    }catch(error){if(!controller.signal.aborted)setMessage(errorText(error));}
    finally{if(job.current===controller)job.current=null;if(!controller.signal.aborted){locked.current=false;setBusy(false);}}
  }
  if(pending)return <section><h2>가져온 결과 확인</h2>
    <p>{pending.folderName} · 선택한 단계 {pending.choice.selected.filter(id=>pending.choice.past[id]?.action!=='omit').length}개</p>
    {busy?<p role="status">요청을 확인하고 있습니다.</p>:<button type="button" onClick={()=>void write()}>같은 요청으로 결과 확인</button>}
    {message&&<p role="alert">{message}</p>}</section>;
  // FLOW-A2-SPEC 2-2: the steps asked about and left on 오늘 are named once ("'버릴 짐 정리'를 오늘부터 시작하도록 가져왔어요.").
  const today2=receipt&&v14&&(choice as TakeChoiceV14).early!=='anchor'?startUnclearSteps(flow as FlowPublicV14).filter(s=>choice.selected.includes(s.id)):[];
  if(receipt)return <section><h2>내 폴더에 가져왔습니다</h2><p>{name} · {receipt.affected}개</p>
    {today2.length>0&&<p data-import-started-today={today2.length}>{today2.length>1?`'${today2[0].title}' 외 ${today2.length-1}개를`:`'${today2[0].title}'${eulReul(today2[0].title)}`} 오늘부터 시작하도록 가져왔어요.</p>}
    <a href={'/alpha?'+new URLSearchParams({folderId:receipt.folderId})}>가져온 폴더 열기</a>
    {message&&<p role="alert">{message} <button type="button" onClick={()=>refresh(n=>n+1)}>최신 내용 확인</button></p>}</section>;
  if(v14||(preview&&V14_UI))return <section>{state?<FlowImportV14Bridge {...{flow,choice,today,onChange,anchorName,busy,followDates}} folderName={name} setFolderName={setName}
      onBack={onBack} write={sent=>void write(sent)}/>:!message&&<p role="status">내 폴더와 일정을 읽고 있습니다.</p>}
    {message&&<p role="alert">{message} <button type="button" onClick={()=>refresh(n=>n+1)}>다시 확인</button></p>}
    <button type="button" disabled={busy} onClick={onBack}>다른 곳에 넣기</button></section>;
  const legacyFlow=flow as FlowPublic;
  if(preview)return <section>{state?<ImportV12 {...{flow:legacyFlow,choice,today,onChange,anchorName,setAnchorName,busy}} folderName={name} setFolderName={setName}
      dayCounts={state.dayCounts} ready={!!plan?.length&&!!name.trim()} write={()=>void write()}/>:!message&&<p role="status">내 폴더와 일정을 읽고 있습니다.</p>}
    {message&&<p role="alert">{message} <button type="button" onClick={()=>refresh(n=>n+1)}>다시 확인</button></p>}
    <button type="button" disabled={busy} onClick={onBack}>다른 곳에 넣기</button></section>;
  return <section><h2>내 폴더로 가져오기</h2>
    {state?<fieldset disabled={busy}><label>폴더 이름<input value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
      <label>기준일 {carried&&choice.anchor&&choice.anchor===started.current.anchor&&<small>(앞에서 넣음)</small>}<input type="date" value={choice.anchor??''} onChange={e=>onChange({...choice,anchor:e.target.value||null})}/></label>
      <details><summary>가져갈 단계 {choice.selected.length}개 {carried&&'(앞에서 고름)'}</summary>{legacyFlow.steps.map(step=><label key={step.id}>
        <input type="checkbox" checked={choice.selected.includes(step.id)} onChange={e=>onChange({...choice,selected:e.target.checked?[...choice.selected,step.id]:choice.selected.filter(id=>id!==step.id)})}/>{step.title}</label>)}</details>
      <PastSteps {...{flow:legacyFlow,choice,today,onChange,carried}}/>
      <h3>이렇게 놓입니다</h3>{!choice.anchor&&<p>기준일을 비우면 폴더에 날짜 없이 들어갑니다.</p>}
      {plan?.length?<ul>{plan.map(({date,end,count})=>{
        const period=!!end&&!!date&&end!==date;
        const own=date&&period?Object.entries(state.dayCounts).reduce((sum,[day,n])=>sum+(date<=day&&day<=end?n:0),0):date?state.dayCounts[date]??0:0;
        return <li key={(date??'')+'/'+end}>{date?visibleDate(date,today):'날짜 없음'}{period?' ~ '+visibleDate(end,today):''} · {count}개
          {date?' · '+(period?'이 기간에 ':'')+'원래 있던 내 할 일 '+own+'개':''}</li>;
      })}</ul>:<p>{plan?'가져갈 단계를 골라 주세요.':'지난 일의 날짜를 다시 골라 주세요.'}</p>}
      <button className="tuTakePrimary" disabled={!plan?.length||!name.trim()} type="button" onClick={()=>void write()}>가져오기</button></fieldset>
      :!message&&<p role="status">내 폴더와 일정을 읽고 있습니다.</p>}
    {message&&<p role="alert">{message} <button type="button" onClick={()=>refresh(n=>n+1)}>다시 확인</button></p>}
    <button type="button" disabled={busy} onClick={onBack}>다른 곳에 넣기</button></section>;
}

function FlowImportV14Bridge({flow,choice,today,onChange,anchorName,folderName,setFolderName,busy,onBack,write,followDates}:{
  flow:FlowPublic|FlowPublicV14;choice:TakeChoiceV14;today:string;onChange:(c:TakeChoiceV14)=>void;anchorName:string;
  folderName:string;setFolderName:(n:string)=>void;busy:boolean;onBack:()=>void;write:(sent?:TakeChoiceV14)=>void;followDates?:boolean;
}){
  // One calculation path (Codex int-v14 r1 FIX 4): the model shown is always read from the Flow and the choice sent
  // (rereadFlowPreview; a Flow without v1.4 keys is placed as the import saves it), past lines go as done on their day.
  const [model,setModel]=useState<ImportPreviewModel>(()=>rereadFlowPreview(flow,fromFlowPublic(flow,choice,today,{folderName,anchorName,followDates}),today,{anchorName,followDates},choice).model);
  const handleChange=(next:ImportPreviewModel)=>{
    const read=rereadFlowPreview(flow,next,today,{anchorName,followDates},choice);
    setModel(read.model);
    if(read.model.folder.name!==folderName)setFolderName(read.model.folder.name);
    onChange(read.choice);
    return read.choice;
  };
  return <FlowImportSheet model={model} onChange={next=>void handleChange(next)} onSubmit={finalModel=>write(handleChange(finalModel))}
    close={onBack} busy={busy} presentation="inline"/>;
}
