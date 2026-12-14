'use client';
import { Suspense,lazy,useEffect,useRef,useState } from 'react';
import { flowInfo } from '../../../../lib/flow/task-unit/flow/public-examples';
import { keepPublicPut } from '../../../../lib/flow/task-unit/flow/public-put';
import type { AlphaAuthConfig } from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { publicCalendarSource,publicMemo,resolveFlowSelection } from '../../../../lib/flow/task-unit/flow/projection';
import { isV14Draft,type FlowPublic,type FlowPublicV14,type TakeChoice } from '../../../../lib/flow/task-unit/flow/types';
import { buildPublicCalendar } from '../../../../lib/flow/task-unit/export/calendar';
import { downloadText } from '../migration/client';
import { choiceKey,freshChoice,normalizeChoice,recoverChoice,resumeKey,saveChoice,suggestedAnchor } from './choices';
import { useFlowAccess } from './Access';
import { PastSteps } from './PastSteps';
import { ImportFolder } from './ImportFolder';
import { rememberedPreview } from '../../../../lib/flow/task-unit/compute/today-v4';
import {FlowReading} from './FlowReading';
import {PublicV14Page} from './PublicV14Page';
import { FirstCutContext, useRuntimeCut } from '../FirstCut';
import {plainFlowOnFollowPage} from '../../../../lib/flow/task-unit/flow/follow-sheet';
import {anchorQuestion,suggestedAnchorName} from './anchor-name';
export {FlowReading} from './FlowReading';
export {PublicV14Page} from './PublicV14Page';
import './public.css';
import './import-v12.css';
import '../import/import-v14.css';

type View='read'|'anchor'|'scope'|'past'|'destination'|'memo'|'calendar'|'login'|'import';
export function OutputPreview({format,flow,choice,today,back}:{format:'calendar'|'memo';flow:FlowPublic;choice:TakeChoice;today:string;back:()=>void}){
  const [omitted,setOmitted]=useState<string[]>([]),[result,setResult]=useState(''),[manual,setManual]=useState(false);
  const fallback=useRef<HTMLTextAreaElement>(null);
  let calendar:ReturnType<typeof buildPublicCalendar>|null=null,memo='';
  try{
    if(format==='calendar'){
      const source=publicCalendarSource(flow,choice,today);
      if(source)calendar=buildPublicCalendar(source,{omitSpans:omitted});
    }else memo=publicMemo(flow,choice,today);
  }catch{return <section><p role="alert">이 기준일로 계산할 수 없는 단계가 있습니다. 날짜를 바꿔 주세요.</p>
    <button type="button" onClick={back}>다른 곳에 넣기</button></section>;}
  async function copy(){
    try{await navigator.clipboard.writeText(memo);setResult('메모 글을 복사했습니다.');}
    catch{setManual(true);setTimeout(()=>{fallback.current?.focus();fallback.current?.select();},0);}
  }
  function file(){
    if(!calendar?.eventCount)return;
    try{downloadText(flow.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,'_')+'.ics',calendar.text,'text/calendar;charset=utf-8');
      setResult('일정 '+calendar.eventCount+'개의 캘린더 파일을 받았습니다.');}
    catch{setResult('파일을 받지 못했습니다. 다시 눌러 주세요.');}
  }
  return <section><h2>{format==='memo'?'메모 미리 보기':'캘린더 미리 보기'}</h2>
    {calendar?<><p>일정 {calendar.eventCount}개{calendar.omittedUndated?' · 날짜가 없어 제외한 일 '+calendar.omittedUndated+'개':''}</p>
      {!calendar.eventCount && <p data-public-ics-empty="">날짜가 정해진 일이 없어서 달력에 넣을 일정이 없어요</p>}
      {calendar.spans.map(s=><label key={s.id}><input type="checkbox" checked={!omitted.includes(s.id)} onChange={e=>{
        setOmitted(e.target.checked?omitted.filter(id=>id!==s.id):[...omitted,s.id]);setResult('');
      }}/>{s.from} ~ {s.to} · {s.title} 넣기</label>)}
      <ul>{calendar.preview.map((p,i)=><li key={i}>{p.when} · {p.title}</li>)}</ul>
      <button className="tuTakePrimary" type="button" disabled={!calendar.eventCount} onClick={file}>캘린더 파일 받기</button>
      <details><summary>캘린더에서 여는 방법</summary><p>삼성 캘린더에서는 받은 파일을 누르고 넣을 캘린더를 고른 뒤 저장합니다.</p>
        <p>구글 캘린더와 애플 캘린더에서 이 파일을 여는 방법은 아직 확인 중입니다.</p></details></>
    :format==='memo'?<><pre>{memo}</pre><button className="tuTakePrimary" type="button" onClick={()=>void copy()}>메모 글 복사</button>
      {manual&&<label>길게 눌러 복사하세요<textarea ref={fallback} readOnly value={memo}/></label>}</>:<p>캘린더 파일을 받으려면 기준일을 넣어 주세요.</p>}
    {result&&<p role="status">{result}</p>}<button type="button" onClick={back}>다른 곳에 넣기</button></section>;
}
type Props={visitor?:boolean;flow:FlowPublic|FlowPublicV14;config:AlphaAuthConfig|null;take?:boolean;again?:boolean;today?:string;
  /** 해 본 사람 (flowme_tu_flow_importers_v1: null below 3), read by the page's server route. */
  tried?:number|null;
  /** 부탁 링크: the address had ?ask=1 (the page's server route checked the ask is still open). */
  ask?:boolean};
// 공개 Flow v4.2 (20261124100000): a Flow published with its plan text is shown through the plan engine; every other Flow
// keeps this page as it was. Loaded only for such a Flow, so the page below does not carry the plan engine.
const PublicPlanPage=lazy(()=>import('./PublicPlanPage').then(m=>({default:m.PublicPlanPage})));
const seoulToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export function PublicFlowPage(props:Props){
  const {flow,config}=props;
  const [today]=useState(seoulToday);
  const effectiveToday=props.today??today;
  const cut=useRuntimeCut(config,null,flow.flowId,props.visitor);
  if(isV14Draft(flow)||plainFlowOnFollowPage(flow as FlowPublic,props.ask===true,cut.visitor))
    return <FirstCutContext.Provider value={cut}><PublicV14Page key={String(cut.visitor)} flow={flow} config={config} today={effectiveToday} ask={props.ask===true}/></FirstCutContext.Provider>;
  const legacy=flow as FlowPublic;
  if(!legacy.planText)return <ClassicFlowPage {...props} flow={legacy}/>;
  const text=legacy.planText;
  return <Suspense fallback={null}><PublicPlanPage text={text} info={flowInfo(legacy,props.tried??0)} config={config} today={effectiveToday} initialAnchor={null}
    onPut={async put=>{keepPublicPut(window.localStorage,put,{versionId:legacy.versionId,text});window.location.assign('/alpha');return 'handoff';}}/></Suspense>;
}
function ClassicFlowPage({flow,config,take=false,again=false}:Omit<Props,'flow'>&{flow:FlowPublic}){
  const {owner,call,prepareCreate}=useFlowAccess(config);
  const [view,setView]=useState<View>('read'),[choice,setChoice]=useState<TakeChoice>(()=>freshChoice(flow));
  const [today,setToday]=useState(''),[storageError,warn]=useState(''),[carried,setCarried]=useState(false);
  const panel=useRef<HTMLDivElement>(null),resume=useRef(false),loaded=useRef(false);
  useEffect(()=>{
    const day=localToday();setToday(day);
    try{
      const saved=recoverChoice(flow,window.localStorage);
      if(again){setChoice({...freshChoice(flow),anchor:suggestedAnchor(flow,day)});}
      else setChoice(saved);
      resume.current=localStorage.getItem(resumeKey(flow.flowId))===flow.versionId;
      setCarried(resume.current);
      if(resume.current||take)setView('login');
    }catch{
      warn('기기에서 선택을 보관하지 못했습니다. 이 탭을 계속 사용해 주세요.');
      if(take)setView('login');
    }
    loaded.current=true;
  },[flow,again,take]);
  useEffect(()=>{
    if(view==='login'&&owner&&loaded.current)setView('import');
    if(view==='import'&&!owner)setView('login');
  },[view,owner]);
  useEffect(()=>{
    if(view!=='read')panel.current?.scrollIntoView({block:'start'});
  },[view]);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==='visible')setToday(localToday());};
    window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
    return ()=>{window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
  },[]);
  function change(next:TakeChoice){
    const normalized=normalizeChoice(next);
    setChoice(normalized);
    try{saveChoice(flow,normalized,window.localStorage);}
    catch{warn('기기에서 선택을 보관하지 못했습니다. 이 탭을 계속 사용해 주세요.');}
  }
  function openImport(){
    resume.current=true;setCarried(true);
    try{saveChoice(flow,choice,window.localStorage);localStorage.setItem(resumeKey(flow.flowId),flow.versionId);}
    catch{warn('기기에서 선택을 보관하지 못했습니다. 로그인하는 동안 이 탭을 열어 두세요.');}
    setView(owner?'import':'login');
  }
  function finish(){
    resume.current=false;
    try{localStorage.removeItem(choiceKey(flow.flowId));localStorage.removeItem(resumeKey(flow.flowId));}
    catch{warn('기기에 남은 가져오기 선택을 지우지 못했습니다.');}
  }
  function backToDest(){
    resume.current=false;
    try{localStorage.removeItem(resumeKey(flow.flowId));}catch{}
    setView('destination');
  }
  let past:string[]=[],valid=false;
  if(today){
    try{past=resolveFlowSelection(flow,{...choice,past:{}},today).pastIds;valid=resolveFlowSelection(flow,choice,today).steps.length>0;}catch{/* PastSteps remains editable. */}
  }
  return <main className="tuPublicFlow"><nav className="tuFlowNav"><span>FlowMe</span>{owner&&<a href="/alpha">내 공간으로</a>}</nav>
    <FlowReading flow={flow} anchor={choice.anchor} today={today}>
    <div className="tuTakePanel" ref={panel} aria-label="가져가기">
      {storageError&&<p role="status">{storageError}</p>}
      {/* flow-import-v1: a signed-in preview account goes straight to 내 계획으로 가져오기; the date is asked there by its name. */}
      {view==='read'&&owner&&rememberedPreview(globalThis.localStorage,owner)&&<section data-v12-take="">
        {/* Flow 흐름 v1 (12/1, 4번): the date tried here fills the import's date (사용자 답 2); it can still be changed there. */}
        {flow.steps.some(s=>s.when.unit!=='none')&&<div className="tuTakeTry" data-public-try=""><p>내 날짜 넣어 보기</p>
          <label>{anchorQuestion(suggestedAnchorName(flow))}<input type="date" value={choice.anchor??''} onChange={e=>change({...choice,anchor:e.target.value||null})}/></label>
          {past.length>0&&<p>이미 지난 할 일 {past.length}개는 가져오면 오늘로 와요.</p>}</div>}
        <button type="button" className="tuTakePrimary" disabled={!today} onClick={openImport}>내 폴더로 가져오기</button>
        <p><button type="button" className="tuTakeLink" onClick={()=>setView('scope')}>캘린더나 메모로만 받기</button></p></section>}
      {(view==='read'&&!(owner&&rememberedPreview(globalThis.localStorage,owner))||view==='anchor')&&<section><h2>{view==='anchor'?'기준일':'가져가기'}</h2>
        <label>기준일 <small>나만 보여요</small><input aria-label="기준일" type="date" value={choice.anchor??''} onChange={e=>change({...choice,anchor:e.target.value||null})}/></label>
        <div className="tuTakeButtons"><button type="button" className="tuTakePrimary" disabled={!today} onClick={()=>setView('scope')}>{view==='read'?'가져가기':'범위 고르기'}</button>
          {owner&&view==='read'&&<button type="button" onClick={openImport}>내 폴더로 가져오기</button>}</div></section>}
      {view==='scope'&&<section><h2>범위</h2><label><input type="checkbox" checked={choice.selected.length===flow.steps.length}
        onChange={e=>change({...choice,selected:e.target.checked?flow.steps.map(s=>s.id):[]})}/>전체 단계</label>
        {flow.steps.map(s=><label key={s.id}><input type="checkbox" checked={choice.selected.includes(s.id)}
          onChange={e=>change({...choice,selected:e.target.checked?[...choice.selected,s.id]:choice.selected.filter(id=>id!==s.id)})}/>{s.title}</label>)}
        <p>{flow.steps.length}개 중 {choice.selected.length}개</p>
        <button type="button" className="tuTakePrimary" disabled={!choice.selected.length} onClick={()=>setView(past.length?'past':'destination')}>{past.length?'지난 일 고르기':'넣을 곳 고르기'}</button>
        <button type="button" onClick={()=>setView('anchor')}>기준일 바꾸기</button></section>}
      {view==='past'&&<section><PastSteps flow={flow} today={today} choice={choice} onChange={change}/>
        {!valid&&<p role="status">가져갈 단계와 지난 일의 날짜를 확인해 주세요.</p>}
        <button type="button" className="tuTakePrimary" disabled={!valid} onClick={()=>setView('destination')}>넣을 곳 고르기</button>
        <button type="button" onClick={()=>setView('scope')}>범위 바꾸기</button></section>}
      {view==='destination'&&<section><h2>넣을 곳</h2>
        <button type="button" className="tuTakePrimary" disabled={!choice.anchor||!valid} onClick={()=>setView('calendar')}>캘린더 파일</button>
        {!choice.anchor&&<p>캘린더 파일에는 기준일이 필요합니다.</p>}
        <button type="button" disabled={!valid} onClick={()=>setView('memo')}>메모로 복사</button>
        <button type="button" disabled={!valid} onClick={openImport}>FlowMe</button>
        <button type="button" onClick={()=>setView(past.length?'past':'scope')}>{past.length?'지난 일 바꾸기':'범위 바꾸기'}</button></section>}
      {(view==='calendar'||view==='memo')&&<OutputPreview key={view} format={view} flow={flow} choice={choice} today={today} back={backToDest}/>}
      {view==='login'&&!owner&&<section><h2>내 폴더로 가져오기</h2><p>가입하거나 로그인하면 이 탭에서 앞에서 고른 단계로 이어집니다.</p>
        <a className="tuTakePrimary" href="/alpha/login" target="_blank" rel="noopener noreferrer">가입·로그인 (새 탭)</a>
        <button type="button" onClick={backToDest}>다른 곳에 넣기</button></section>}
      {view==='import'&&owner&&<ImportFolder key={owner} flow={flow} owner={owner} call={call} prepareCreate={prepareCreate} today={today} choice={choice}
        onChange={change} onDone={finish} carried={carried} onBack={backToDest}/>}
    </div></FlowReading></main>;
}
