import {useState} from 'react';
import type {FlowDraft,FlowStep} from '../../../../lib/flow/task-unit/flow/types';
import type {OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import {ruleLabel} from '../../../../lib/flow/task-unit/repeat/engine';
import {folderDraft,importOrigin,type FolderOrigin} from '../../../../lib/flow/task-unit/flow/tasks';
import {offsetWords} from '../../../../lib/flow/task-unit/flow/projection';
import type {FlowImport} from '../../../../lib/flow/task-unit/flow/api';
import {cleanSource} from '../../../../lib/flow/task-unit/flow/source';
import {validPage} from '../../../../lib/flow/task-unit/server/flow-wire';
import type {TuStore} from '../../../../lib/flow/task-unit/model/store-port';
import type {FlowCommand,SendCommand} from './FlowContext';
import {originalWhen} from './run-model';
import {usePreview} from '../today/preview-context';
import v4 from '../today/TuTodayV4.module.css';

export function signableDraft(store:TuStore,folderId:string,anchor:'first'|'last',origin:FolderOrigin|null=null){
  return folderDraft({tasks:[...store.getTasks()],folders:[...store.getFolders()],dayRecords:[],repeats:[...store.getRepeats()]},folderId,origin?.anchor??anchor,origin);
}
/**
 * 초안 만들기 (공개 Flow v4.2, 총괄 11/24): a folder that 계획 만들기 put in on this device also carries its plan text and
 * page words into the draft, but only while the folder still holds what the text says (the same top titles, 개발-C
 * publishPlanFields `same`). Anything else — another device, a changed folder, no record — gives the draft as before. The
 * publish confirmation then shows the plan text that will go public. The record reader loads only here (first load).
 */
export async function draftWithPlan(store:TuStore,folderId:string,anchor:'first'|'last',storage:Pick<Storage,'getItem'|'setItem'>|null=null,
  imports:readonly FlowImport[]=[]):Promise<FlowDraft>{
  // 12/1 flow-dates: a folder taken from a Flow, or put in from a plan on this device, keeps the day it counted from and
  // its steps' words (flow/tasks FolderOrigin); the chosen basis is for a folder nobody knows that of.
  let draft=signableDraft(store,folderId,anchor,importOrigin(imports,folderId));
  try{
    const {publishPlanFields,planOrigin,planSourceBox}=await import('../../../../lib/flow/task-unit/authoring/plan-source');
    const box=storage??window.localStorage;
    if(!importOrigin(imports,folderId)){const origin=planOrigin(planSourceBox(box,store.deviceId).get(folderId));if(origin)draft=signableDraft(store,folderId,anchor,origin);}
    const fields=publishPlanFields(box,store.deviceId,folderId,draft.steps.map(st=>st.title));
    if(!fields?.same)return draft;
    return {...draft,planText:fields.planText,...(validPage(fields.page)?{page:fields.page}:{})};
  }catch{return draft;}
}
export function editDraftStep(draft:FlowDraft,id:string,change:Partial<FlowStep>):FlowDraft{
  return {...draft,steps:draft.steps.map(step=>step.id===id?{...step,...change}:step)};
}
/** Steps compared by value, as the wire sends them (key order and undefined fields aside). */
const canon=(x:unknown)=>JSON.stringify(x,(_k,v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v);
export function sameSteps(a:readonly FlowStep[],b:readonly FlowStep[]):boolean{return canon(a)===canon(b);}
/**
 * Codex int-e r3 P2 (11/24): a version's plan text is what its public page shows and what 넣기 dates from, so it goes only
 * with the steps it came with. Once a step changes here (its day, time, repeat, title or checks, the order, a step added or
 * taken out), the saved draft drops the text and page words (null removes them on the server): the public page then shows
 * the steps the publish confirmation lists, and 넣기 dates from them.
 */
export function savedDraft(opened:FlowDraft,draft:FlowDraft):FlowDraft{
  return typeof draft.planText==='string'&&!sameSteps(opened.steps,draft.steps)?{...draft,planText:null,page:null}:draft;
}
export function chooseStepUnit(step:FlowStep,unit:FlowStep['when']['unit']):Partial<FlowStep>{
  return {when:{unit,offset:unit==='none'?0:step.when.offset},time:unit==='day'||unit==='monthday'?step.time:null,...(unit==='none'?{repeat:null}:{})};
}
export function chooseStepRepeat(step:FlowStep,freq:NonNullable<FlowStep['repeat']>['rule']['freq']|''):Partial<FlowStep>{
  if(!freq)return {repeat:null};
  return {...(step.when.unit==='none'?{when:{unit:'day' as const,offset:0}}:{}),
    repeat:{rule:{freq,...(freq==='weekly'?{weekdays:[1]}:freq==='monthly'?{month_day:1}:freq==='yearly'?{month:1,month_day:1}:{})},untilOffset:null,count:null}};
}
export function StepRepeatSelect({step,editStep}:{step:FlowStep;editStep:(id:string,change:Partial<FlowStep>)=>void}){
  const rule=step.repeat?.rule;
  return <><label>반복<select value={rule?.interval?'interval':rule?.freq??''} onChange={e=>{
    const value=e.currentTarget.value;
    if(value!=='interval')editStep(step.id,chooseStepRepeat(step,value as NonNullable<FlowStep['repeat']>['rule']['freq']|''));
  }}>
    <option value="">반복 없음</option>
    {rule?.interval&&<option value="interval">{ruleLabel(rule)}</option>}
    <option value="daily">매일</option><option value="weekdays">평일</option><option value="weekly">매주</option>
    <option value="monthly">매달</option><option value="yearly">매년</option>
  </select></label>{rule&&!rule.interval&&<small>{ruleLabel(rule)}</small>}</>;
}
export function authorCommand(folderId:string,draft:FlowDraft,owned?:Pick<OwnedFlow,'id'|'seq'|'draft'>):FlowCommand{
  if(owned?.draft)return {kind:'draft.save',flowId:owned.id,base:owned.seq,draft};
  return {kind:'draft.create',folderId,draft,...(owned?{flowId:owned.id,base:owned.seq}:{})};
}
function newStep():FlowStep{
  return {id:'step-'+crypto.randomUUID(),title:'',description:'',completion:'',sourceUrl:'',caution:'',when:{unit:'none',offset:0},time:null,dueOffset:null,subchecks:[],repeat:null};
}
export function DraftEditor({initial,owned,folderId,send,after,busy}:{initial:FlowDraft;owned?:OwnedFlow;folderId:string;send:SendCommand;after:(id:string)=>void;busy:boolean}){
  const [draft,setDraft]=useState(initial);
  const [original]=useState(owned),[opened]=useState(initial);
  const preview=usePreview();
  const dropsPlan=savedDraft(opened,draft)!==draft;
  const set=(change:Partial<FlowDraft>)=>setDraft(current=>({...current,...change}));
  function editStep(id:string,change:Partial<FlowStep>){setDraft(current=>editDraftStep(current,id,change));}
  function shift(index:number,delta:number){const steps=[...draft.steps];[steps[index],steps[index+delta]]=[steps[index+delta],steps[index]];set({steps});}
  const ready=draft.title.trim()&&draft.steps.length&&draft.steps.every(s=>s.title.trim()&&s.subchecks.every(c=>c.title.trim()));
  async function save(){
    const result=await send(authorCommand(folderId,savedDraft(opened,draft),original));
    if(result?.flowId||result&&owned)after(result.flowId??owned!.id);
  }
  return <><h2>Flow 초안 고치기</h2><p>{preview?'폴더 할 일은 그대로 두고, 남에게 줄 초안만 따로 고칩니다.':'여기서 고쳐도 폴더의 할 일은 그대로 남습니다.'}</p>
    <label>Flow 제목<input value={draft.title} onChange={e=>set({title:e.target.value})}/></label>
    <label>소개<textarea value={draft.summary} onChange={e=>set({summary:e.target.value})}/></label>
    <label>작성자 이름<input value={draft.authorLabel} onChange={e=>set({authorLabel:e.target.value})}/></label>
    <label>출처<select value={draft.source.kind} onChange={e=>set({source:cleanSource({...draft.source,kind:e.target.value as FlowDraft['source']['kind']})})}>
      <option value="mine">내가 만든 글</option><option value="official">공식 자료</option><option value="permission">허락받은 자료</option></select></label>
    {draft.source.kind!=='mine'&&<><label>출처 이름<input value={draft.source.label} onChange={e=>set({source:{...draft.source,label:e.target.value}})}/></label>
      <label>출처 주소<input type="url" value={draft.source.url} onChange={e=>set({source:{...draft.source,url:e.target.value}})}/></label></>}
    <p>기준일은 {draft.anchor==='first'?'첫날':'마지막 날'}입니다.</p>
    {draft.steps.map((s,i)=><fieldset key={s.id}><legend>{i+1}단계</legend>
      <label>단계 제목<input value={s.title} onChange={e=>editStep(s.id,{title:e.target.value})}/></label>
      <label>단계 설명<textarea value={s.description} onChange={e=>editStep(s.id,{description:e.target.value})}/></label>
      <label>끝내는 기준<textarea value={s.completion} onChange={e=>editStep(s.id,{completion:e.target.value})}/></label>
      <label>단계 출처 주소<input type="url" value={s.sourceUrl} onChange={e=>editStep(s.id,{sourceUrl:e.target.value})}/></label>
      <label>주의할 점<textarea value={s.caution} onChange={e=>editStep(s.id,{caution:e.target.value})}/></label>
      <label>마감일 (기준일에서 며칠 뒤){typeof s.dueOffset==='object'&&s.dueOffset&&<small> 지금은 개월로 셉니다: {offsetWords(s.dueOffset)}. 숫자를 넣으면 일 수로 바뀝니다.</small>}<input type="number" step="1" min="-36500" max="36500" value={typeof s.dueOffset==='number'?s.dueOffset:''} onChange={e=>editStep(s.id,{dueOffset:e.target.value===''?null:Number(e.target.value)})}/></label>
      <label>시점<select value={s.when.unit} onChange={e=>editStep(s.id,chooseStepUnit(s,e.target.value as FlowStep['when']['unit']))}>
        <option value="none">{s.repeat?'날짜 없음 (반복 해제)':'날짜 없음'}</option><option value="day">일</option><option value="week">주</option><option value="month">달</option>{s.when.unit==='monthday'&&<option value="monthday">개월 (같은 날)</option>}</select></label>
      {s.when.unit!=='none'&&<label>기준일에서 얼마나 떨어져 있나요? (이전은 음수)<input type="number" step="1" value={s.when.offset} onChange={e=>editStep(s.id,{when:{...s.when,offset:Number(e.target.value)}})}/><small>{originalWhen(s.when)}</small></label>}
      {(s.when.unit==='day'||s.when.unit==='monthday')&&<label>시간<input type="time" value={s.time??''} onChange={e=>editStep(s.id,{time:e.target.value||null})}/></label>}
      <label>하위 확인 (한 줄에 하나)<textarea value={s.subchecks.map(c=>c.title).join('\n')} onChange={e=>editStep(s.id,{subchecks:e.target.value?e.target.value.split('\n').map((title,index)=>({title,id:s.subchecks[index]?.id??'check-'+crypto.randomUUID()})):[]})}/></label>
      <StepRepeatSelect step={s} editStep={editStep}/>
      {s.repeat&&<>
        {!s.repeat.rule.interval&&s.repeat.rule.freq==='weekly'&&<div>{['월','화','수','목','금','토','일'].map((label,index)=><label key={label}><input type="checkbox" checked={s.repeat!.rule.weekdays?.includes(index+1)??false} onChange={e=>{const days=new Set(s.repeat!.rule.weekdays??[]);if(e.target.checked)days.add(index+1);else days.delete(index+1);if(days.size)editStep(s.id,{repeat:{...s.repeat!,rule:{...s.repeat!.rule,weekdays:[...days].sort()}}});}}/>{label}</label>)}</div>}
        {!s.repeat.rule.interval&&(s.repeat.rule.freq==='monthly'||s.repeat.rule.freq==='yearly')&&<label>반복일<input type="number" min="1" max="31" value={s.repeat.rule.month_day??''} onChange={e=>editStep(s.id,{repeat:{...s.repeat!,rule:{...s.repeat!.rule,nth:undefined,month_day:Number(e.target.value)}}})}/></label>}
        {s.repeat.rule.freq==='yearly'&&<label>반복 월<input type="number" min="1" max="12" value={s.repeat.rule.month??1} onChange={e=>editStep(s.id,{repeat:{...s.repeat!,rule:{...s.repeat!.rule,month:Number(e.target.value)}}})}/></label>}
        <label>반복 종료일 (기준일에서 며칠 뒤){typeof s.repeat.untilOffset==='object'&&s.repeat.untilOffset&&<small> {s.repeat.untilOffset.months?'지금은 개월로 셉니다':'지금은 계획 글의 기간으로 셉니다'}: {offsetWords(s.repeat.untilOffset)}. 숫자를 넣으면 일 수로 바뀝니다.</small>}<input type="number" min="-36500" max="36500" value={typeof s.repeat.untilOffset==='number'?s.repeat.untilOffset:''} onChange={e=>editStep(s.id,{repeat:{...s.repeat!,untilOffset:e.target.value?Number(e.target.value):null,count:null}})}/></label>
        <label>반복 횟수 (계속하면 비워 두세요)<input type="number" min="1" value={s.repeat.count??''} onChange={e=>editStep(s.id,{repeat:{...s.repeat!,count:e.target.value?Number(e.target.value):null,untilOffset:null}})}/></label></>}
      <button type="button" disabled={!i} onClick={()=>shift(i,-1)}>위로</button><button type="button" disabled={i===draft.steps.length-1} onClick={()=>shift(i,1)}>아래로</button>
      <button type="button" onClick={()=>set({steps:draft.steps.filter(step=>step.id!==s.id)})}>단계 빼기</button>
    </fieldset>)}
    <button type="button" onClick={()=>set({steps:[...draft.steps,newStep()]})}>단계 추가</button>
    {dropsPlan&&<p data-flow-plan-dropped="" role="status">단계를 고쳐서 이 판에는 Flow 글을 싣지 않아요. 공개 페이지와 가져오기는 고친 단계대로 됩니다.</p>}
    {preview?<div className={v4.flowSave} data-flow-savebar=""><button type="button" disabled={!ready||busy} onClick={()=>void save()}>초안 저장</button></div>:
      <button type="button" disabled={!ready||busy} onClick={()=>void save()}>초안 저장</button>}</>;
}

