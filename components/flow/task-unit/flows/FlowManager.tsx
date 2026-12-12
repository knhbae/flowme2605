import {lazy,Suspense,useEffect,useState} from 'react';
// G-02 (Codex combined r4): 다시 가져오기 (the import screen) is not on the first screen. It is its own chunk, fetched once
// this Flow sheet shows an import that can be taken again, so the screen is there by the time it is picked.
const loadRepeatImport=()=>import('../flow-public/RepeatImport');
const RepeatImport=lazy(()=>loadRepeatImport().then(m=>({default:m.RepeatImport})));
import {FlowReading} from '../flow-public/FlowReading';
import {publicFlowPath,type FlowTransport,type ShareBase} from './FlowContext';
import type {FlowImport,FlowState,OwnedFlow} from '../../../../lib/flow/task-unit/flow/api';
import {isV14Draft,V14_DRAFT_TEXT,type FlowDraft,type PastChoice} from '../../../../lib/flow/task-unit/flow/types';
import type {TuStore} from '../../../../lib/flow/task-unit/model/store-port';
import type {SendCommand} from './FlowContext';
import {DraftEditor,draftWithPlan} from './Author';
import {offsetWords} from '../../../../lib/flow/task-unit/flow/projection';
import {anchorPreview,importLines,originalWhen,pushPreview} from './run-model';
import {dayLabel} from '../line/DateSheet';
import {ruleLabel} from '../../../../lib/flow/task-unit/repeat/engine';
import {cleanSource,SOURCE_KIND_LABEL} from '../../../../lib/flow/task-unit/flow/source';
import {isTuDate} from '../../../../lib/flow/task-unit/compute/dates';
import {usePreview} from '../today/preview-context';
import {anchorQuestion,readAnchorName,suggestedAnchorName} from '../flow-public/anchor-name';

import {FOLLOW_COUNT_FAILED,dropFollowCount,followDeviceStore} from '../../../../lib/flow/task-unit/flow/follow-sheet';
import {useFlowNotesCall} from '../loopa/notes-client';
import { useFirstCut } from '../FirstCut';
import { canReview } from '../../../../lib/flow/task-unit/flow/first-cut';

export type FlowScreen={kind:'library'}|{kind:'author-start';folderId:string}|{kind:'edit';id?:string;folderId:string;draft:FlowDraft}|
  {kind:'owned'|'publish'|'withdraw'|'discard';id:string}|{kind:'run'|'anchor'|'resume'|'again'|'copy';folderId:string}|
  {kind:'move';folderId:string;taskId:string;day:string;time:string|null};
type Props={base:ShareBase;screen:FlowScreen;owner:string;call:FlowTransport;store:TuStore;state:FlowState;today:string;show:(s:FlowScreen)=>void;send:SendCommand;close:()=>void;busy:boolean;say:(s:string)=>void;
  /** false: private drafts only (anonymous public Flow pages are not approved); publishing stays closed. */
  publishing?:boolean};
export const PUBLISH_CLOSED='공개는 아직 열려 있지 않습니다. 초안만 만들고 고칠 수 있어요.';
export function FlowManager(p:Props){
  const creator=useFirstCut().creator;
  const {screen,state,show,store,send,busy}=p;
  const [basis,setBasis]=useState<'first'|'last'>('first');
  useEffect(()=>{if(state.imports.some(i=>i.canRepeat))void loadRepeatImport().catch(()=>{});},[state.imports]);
  if(screen.kind==='library'){
    const owned=state.flows.filter(flow=>(!creator||!flow.link)&&(flow.draft||flow.published));
    const undone=state.imports.filter(item=>item.undone);
    return <><h2>{!owned.length&&undone.length?'가져오기 취소한 Flow':'내가 낸 Flow'}</h2>
      {!owned.length&&!undone.length&&<p>폴더에서 ‘Flow로 보내기’를 누르면 초안을 만들 수 있습니다.</p>}
      {owned.map(flow=><button key={flow.id} onClick={()=>show({kind:'owned',id:flow.id})}>{flow.draft?.title??flow.published?.title} · {flow.draft?'초안':flow.link?(flow.archived?'링크 꺼짐':'링크로 보냄'):flow.archived?'내림':'공개 중'}</button>)}
      {owned.length>0&&undone.length>0&&<h3>가져오기 취소한 Flow</h3>}
      {undone.map(i=><button key={i.id} disabled={busy} onClick={()=>void send({kind:'import.restore',importId:i.id,base:i.seq}).then(r=>{if(r)p.say('가져온 폴더를 복구했습니다.');})}>{i.flow.title} 복구</button>)}</>;
  }
  if(screen.kind==='author-start')return <><h2>폴더에서 Flow로 보내기</h2><p>할 일 제목과 하위 확인, 반복, 일정의 간격을 초안에 담습니다. 개인 메모와 진행 기록, 실제 날짜는 공개되지 않습니다.</p>
    <label>날짜를 셀 기준<select value={basis} onChange={e=>setBasis(e.target.value as typeof basis)}><option value="first">첫날</option><option value="last">마지막 날</option></select></label>
    <p>가져온 Flow나 계획 만들기로 넣은 폴더는 원래 기준 날(대회 날, 생일, 이사 날)을 그대로 씁니다.</p>
    <button onClick={()=>void draftWithPlan(store,screen.folderId,basis,null,state.imports).then(draft=>show({kind:'edit',folderId:screen.folderId,draft}))}>초안 만들기</button></>;
  // Codex next1 r1 FIX 4: this editor never edits a v1.4 draft (it would drop the 이정표 and 묶음): shown without a save.
  if(screen.kind==='edit'&&isV14Draft(screen.draft))return <><h2>{screen.draft.title}</h2><p data-flow-v14-draft="">{V14_DRAFT_TEXT}</p>
    <button onClick={()=>show(screen.id?{kind:'owned',id:screen.id}:{kind:'library'})}>돌아가기</button></>;
  if(screen.kind==='edit')return <DraftEditor {...{busy,send}} initial={screen.draft} folderId={screen.folderId} owned={state.flows.find(f=>f.id===screen.id)} after={id=>show({kind:'owned',id})}/>;
  if('id' in screen){const f=state.flows.find(row=>row.id===screen.id&&(!creator||!row.link));return f?f.link?<LinkOwned {...p} flow={f}/>:<Owned {...p} flow={f}/>:<p>이 Flow를 찾지 못했습니다.</p>;}
  const item='folderId' in screen?state.imports.find(i=>i.folderId===screen.folderId&&!i.undone):null;
  return item?<Imported {...p} item={item}/>:<p>가져온 폴더를 찾지 못했습니다.</p>;
}
export function Owned({flow:f,screen,show,send,busy,base,publishing:open}:Props&{flow:OwnedFlow}){
  const data=f.draft??f.published,publishing=open!==false;
  if(!data)return <p>남아 있는 판이 없습니다.</p>;
  const back=()=>show({kind:'owned',id:f.id});
  if(screen.kind==='publish'&&!publishing)return <><p data-flow-publish-closed="">{PUBLISH_CLOSED}</p><button onClick={back}>돌아가기</button></>;
  // Codex security review P2-2 (11/23): every field that goes public is on this screen, the source as it will be published.
  const credit=cleanSource(data.source);
  if(screen.kind==='publish')return <><h2>이 Flow를 공개할까요?</h2><p>링크를 아는 누구나 아래 내용을 보고 가져갈 수 있습니다.</p>
    <dl data-flow-publish-fields=""><dt>제목</dt><dd>{data.title}</dd>{data.summary&&<><dt>소개</dt><dd>{data.summary}</dd></>}
      <dt>작성자</dt><dd>{data.authorLabel||'표시 안 함'}</dd>
      <dt>출처</dt><dd>{SOURCE_KIND_LABEL[credit.kind]}{credit.label&&' · '+credit.label}{credit.url&&' · '+credit.url}</dd>
      <dt>기준일</dt><dd>{data.anchor==='first'?'첫날':'마지막 날'} · {data.steps.length}단계</dd>
      {/* Codex review 11/24 P1: a draft with the plan text and page words shows them, as they will be published. */}
      {data.planText&&<><dt>Flow 글</dt><dd data-flow-publish-plan="" style={{whiteSpace:'pre-wrap'}}>{data.planText}</dd></>}
      {data.page&&<><dt>공개 페이지 정보</dt><dd data-flow-publish-page="">{[data.page.check&&'확인 필요 · '+data.page.check,data.page.warn&&'주의 · '+data.page.warn,
        data.page.where&&'확인할 곳 · '+data.page.where,data.page.left&&'남은 확인 · '+data.page.left,data.page.checkedOn&&'확인 날짜 · '+data.page.checkedOn,
        data.page.cover&&'그림 · '+data.page.cover.label].filter(Boolean).map(line=><p key={line as string}>{line}</p>)}</dd></>}</dl>
    <ol>{data.steps.map(s=><li key={s.id}>{s.title} · {originalWhen(s.when)} {s.time}
      {s.dueOffset!==null&&<small> · 마감 {typeof s.dueOffset==='number'?originalWhen({unit:'day',offset:s.dueOffset}):'기준일에서 '+offsetWords(s.dueOffset)}</small>}
      {s.repeat&&<small> · {ruleLabel(s.repeat.rule)} {s.repeat.count?s.repeat.count+'번':s.repeat.untilOffset!==null?(typeof s.repeat.untilOffset==='number'?originalWhen({unit:'day',offset:s.repeat.untilOffset}):'기준일에서 '+offsetWords(s.repeat.untilOffset))+'까지':''}</small>}
      {s.description&&<p>{s.description}</p>}{s.completion&&<p>끝내는 기준 · {s.completion}</p>}{s.caution&&<p>주의할 점 · {s.caution}</p>}{s.sourceUrl&&<p>단계 출처 · {s.sourceUrl}</p>}{s.subchecks.length>0&&<ul>{s.subchecks.map(c=><li key={c.id}>{c.title}</li>)}</ul>}</li>)}</ol>
    <button disabled={busy} onClick={()=>void send({kind:'flow.publish',flowId:f.id,base:f.seq,confirmed:true}).then(r=>{if(r)back();})}>확인하고 공개하기</button><button onClick={back}>돌아가기</button></>;
  if(screen.kind==='withdraw'||screen.kind==='discard')return <><h2>{screen.kind==='withdraw'?'공개를 내릴까요?':'이 초안을 버릴까요?'}</h2>
    <p>{screen.kind==='withdraw'?'새로 가져갈 수 없게 됩니다. 이미 가져간 사람의 폴더는 그대로 남습니다.':'폴더의 할 일과 이미 공개한 판은 그대로 남습니다.'}</p>
    <button disabled={busy} onClick={()=>void send({kind:screen.kind==='withdraw'?'flow.withdraw':'draft.discard',flowId:f.id,base:f.seq}).then(r=>{if(r)show({kind:'library'});})}>{screen.kind==='withdraw'?'공개 내리기':'초안 버리기'}</button><button onClick={back}>취소</button></>;
  return <><h2>{data.title}</h2><p>{f.draft?'초안 '+f.draft.number+'판':f.archived?'공개 내림':f.published?.number+'판 공개 중'}</p>
    {f.published&&!f.archived&&<a href={publicFlowPath(base,f.id)}>공개 페이지 보기</a>}
    {f.draft?<>{isV14Draft(f.draft)?<p data-flow-v14-draft="">{V14_DRAFT_TEXT}</p>:
      <button onClick={()=>show({kind:'edit',folderId:f.folderId,id:f.id,draft:pickDraft(f.draft!)})}>초안 고치기</button>}
      {publishing?<button onClick={()=>show({kind:'publish',id:f.id})}>공개하기</button>:
        <><button disabled aria-describedby="flow-publish-closed">공개하기</button><p id="flow-publish-closed" data-flow-publish-closed="">{PUBLISH_CLOSED}</p></>}
      <button onClick={()=>show({kind:'discard',id:f.id})}>초안 버리기</button></>:
      isV14Draft(data)?<p data-flow-v14-draft="">{V14_DRAFT_TEXT}</p>:
      <button onClick={()=>show({kind:'edit',id:f.id,folderId:f.folderId,draft:pickDraft(data)})}>새 판으로 다시 내기</button>}
    {f.published&&!f.archived&&<button onClick={()=>show({kind:'withdraw',id:f.id})}>공개 내리기</button>}
    <button onClick={()=>show({kind:'library'})}>내가 낸 Flow 목록</button></>;
}
/** Flow 링크로 보내기 1단계 (12/5, Codex next8 r1 P2): a link is not a public Flow. Its 판 is fixed (a new link is made from
 *  the send sheet), so its page says what the send sheet says: 링크로 보냄, [받는 사람 화면 열기], [링크 끄기] asked first. */
function LinkOwned({flow:f,screen,show,send,busy,base}:Props&{flow:OwnedFlow}){
  const title=f.published?.title??'';
  if(screen.kind==='withdraw'&&!f.archived)return <><h2>링크를 끌까요?</h2><p data-flow-link-off-confirm="">이 주소는 다시 열리지 않아요. 이미 가져간 사람의 할 일은 그대로 남아요.</p>
    <button disabled={busy} onClick={()=>void send({kind:'flow.withdraw',flowId:f.id,base:f.seq}).then(r=>{if(r)show({kind:'library'});})}>링크 끄기</button>
    <button onClick={()=>show({kind:'owned',id:f.id})}>취소</button></>;
  return <><h2>{title}</h2><p data-flow-link-state="">{f.archived?'링크 꺼짐':'링크로 보냄'}</p>
    {!f.archived&&<><a href={publicFlowPath(base,f.id)} target="_blank" rel="noopener noreferrer">받는 사람 화면 열기</a>
      <button onClick={()=>show({kind:'withdraw',id:f.id})}>링크 끄기</button></>}
    <button onClick={()=>show({kind:'library'})}>내가 낸 Flow 목록</button></>;
}
/** The draft the editor starts from. The plan text and page words go along (Codex review 11/24 P1): 초안 고치기 and 새 판으로
 *  다시 내기 keep them; only an explicit null on a save would remove them. */
export function pickDraft(source:FlowDraft):FlowDraft{
  const {title,summary,source:credit,authorLabel,steps,anchor,planText,page}=source;
  return {title,summary,authorLabel,steps,anchor,source:credit,...(typeof planText==='string'?{planText}:{}),...(page?{page}:{})};
}
function Imported({item,screen,store,today,send,show,busy,close,say,owner,call}:Props&{item:FlowImport}){
  const [anchor,setAnchor]=useState(item.anchor??today),[all,setAll]=useState(false),[past,setPast]=useState<Record<string,PastChoice>>({});
  const v4=usePreview();
  // 첫 판 3: '따라 하는 사람 수에서 빼기' (FLOW_FOLLOW_COUNT, off). Only the person's own row; the reply says where it stands now.
  const notes=useFlowNotesCall();
  const [counted,setCounted]=useState<boolean|null>(null),[countBusy,setCountBusy]=useState(false);
  const countOn=canReview(useFirstCut(),item.flowId)&&!!notes&&!item.undone;
  const toggleCount=()=>{
    if(!notes||countBusy)return;
    const next=counted===false;setCountBusy(true);
    void notes({kind:'follow',flowId:item.flow.flowId,counted:next,finished:null}).then(r=>{
      if(r.ok===true&&typeof r.counted==='boolean'){dropFollowCount(followDeviceStore(),item.flow.flowId);setCounted(r.counted);say(r.counted?'따라 하는 사람 수에 다시 더했어요.':'따라 하는 사람 수에서 뺐어요. 숫자에서만 빠지고 내 폴더는 그대로예요.');}
      else say(FOLLOW_COUNT_FAILED);
    },()=>say(FOLLOW_COUNT_FAILED)).finally(()=>setCountBusy(false));
  };
  const lines=importLines(item,store.getTasks(),store.getRepeats());
  const ref={importId:item.id,base:item.seq};
  const run=()=>show({kind:'run',folderId:item.folderId});
  if(screen.kind==='copy')return <><p>가져온 {item.flow.number}판</p><FlowReading flow={item.flow} anchor={item.anchor} today={today}/><button onClick={run}>돌아가기</button></>;
  if(screen.kind==='again'&&item.canRepeat)return <Suspense fallback={<p aria-busy="true">불러오는 중이에요</p>}><RepeatImport entry={item} {...{owner,call,today}} onBack={run}/></Suspense>;
  if(screen.kind==='anchor'||screen.kind==='resume'){
    const resume=screen.kind==='resume';let preview:ReturnType<typeof anchorPreview>|null=null;
    // flow-import-v1 (preview): hand-moved tasks stay by default; "모두 다시 계산하기" re-places them too. Done tasks never move.
    const manual=lines.filter(l=>l.open&&l.manual).length,choose=v4&&!resume&&manual>0,everything=resume||choose&&all;
    if(isTuDate(anchor)){try{preview=anchorPreview(lines,anchor,today,everything,item.flow);}catch{/* Dates outside the supported calendar cannot be submitted. */}}
    // flow-import-v1 (Codex QA 3489f442): the first date after an undated import asks what to do with past steps, as an import does.
    const first=v4&&!resume&&!item.anchor,pastLines=first?preview?.filter(l=>l.clamped&&l.kind==='task')??[]:[];
    const pickOf=(stepId:string):PastChoice=>past[stepId]??{action:'today'};
    const maxDay=item.flow.anchor==='last'?anchor:undefined;
    const placed=(l:NonNullable<typeof preview>[number])=>{const p=pastLines.includes(l)?pickOf(l.step.id):null;
      return p?.action==='omit'?'빼기':p?.action==='done'?'끝냄':p?.action==='date'&&p.day?dayLabel(p.day):dayLabel(l.next);};
    const sentPast=Object.fromEntries(pastLines.map(l=>[l.step.id,pickOf(l.step.id)]).filter(([,p])=>(p as PastChoice).action!=='today'));
    const badDate=pastLines.some(l=>{const p=pickOf(l.step.id);return p.action==='date'&&(!isTuDate(p.day)||p.day<today||!!maxDay&&p.day>maxDay);});
    const capped=preview?.filter(l=>l.clamped&&(!pastLines.includes(l)||pickOf(l.step.id).action==='today')).length??0;
    const name=v4?readAnchorName(globalThis.localStorage,item.id)??suggestedAnchorName(item.flow):null;
    return <><h2>{name?(item.anchor?name+' 바꾸기':anchorQuestion(name)):resume?'기준일을 정하고 다시 시작하기':'기준일 바꾸기'}</h2>
      <label>{name?(item.anchor?'새 날짜':'날짜'):'새 기준일'}<input type="date" value={anchor} onChange={e=>setAnchor(e.target.value)}/></label>
      {choose&&<div role="radiogroup" aria-label="직접 옮긴 할 일" data-flow-anchor-choice="">
        <label><input type="radio" name="flow-anchor-all" checked={!all} onChange={()=>setAll(false)}/>직접 옮긴 {manual}개는 그대로, 나머지만 옮기기</label>
        <label><input type="radio" name="flow-anchor-all" checked={all} onChange={()=>setAll(true)}/>모두 다시 계산하기</label></div>}
      {preview?<><p>{preview.length}개를 다시 놓습니다. {everything?'손으로 옮긴 할 일도 함께 다시 놓습니다.':'손으로 옮긴 할 일과 끝낸 일은 제자리에 둡니다.'}{choose&&all?' 끝낸 일은 그대로입니다.':''}</p>
      {pastLines.length>0&&<div data-flow-first-past="" role="group" aria-label="이미 지난 단계">
        <h3>이미 지난 단계 {pastLines.length}개</h3>
        <p><button type="button" onClick={()=>setPast(Object.fromEntries(pastLines.map(l=>[l.step.id,{action:'today'}])))}>모두 오늘로</button>
          <button type="button" onClick={()=>setPast(Object.fromEntries(pastLines.map(l=>[l.step.id,{action:'done'}])))}>모두 했어요</button></p>
        {pastLines.map(l=>{const p=pickOf(l.step.id);return <div key={l.id} data-flow-first-step={l.step.id}><b>{l.title}</b>
          <span role="group" aria-label={l.title+' 처리'}>{([['today','오늘로'],['done','했어요'],['date','다른 날'],['omit','빼기']] as const).map(([action,label])=>
            <button type="button" key={action} aria-pressed={p.action===action} onClick={()=>setPast({...past,[l.step.id]:action==='date'?{action,day:p.day??today}:{action}})}>{label}</button>)}</span>
          {p.action==='date'&&<input type="date" aria-label={l.title+' 둘 날짜'} value={p.day??''} min={today} max={maxDay}
            onChange={e=>setPast({...past,[l.step.id]:{action:'date',day:e.target.value}})}/>}</div>;})}
      </div>}
      {capped>0&&<p>그중 {capped}개는 이미 지난 날이라 오늘로 옵니다.</p>}
      <ul>{preview.map(l=><li key={l.id}>{l.title} · {dayLabel(l.day)} → {placed(l)}</li>)}</ul></>:<p>계산할 수 있는 날짜를 골라 주세요.</p>}
      <button disabled={busy||!preview||badDate} onClick={()=>void send({kind:resume?'import.resume':'import.anchor',...ref,anchor,today,...(choose&&all?{all:true as const}:{}),
        ...(first&&Object.keys(sentPast).length?{past:sentPast as Record<string,PastChoice>}:{})}).then(r=>{
        if(r){say((resume?'다시 시작했습니다.':'기준일을 바꿨습니다.')+((r.clamped??capped)?' '+(r.clamped??capped)+'개는 오늘로 옮겼어요.':''));close();}
      })}>{resume?'다시 시작':name?'이 날짜로 바꾸기':'기준일 적용'}</button><button onClick={run}>취소</button></>;
  }
  if(screen.kind==='move'){
    const preview=pushPreview(item,lines,screen.taskId,screen.day);
    const move=(push:'one'|'all')=>void send({kind:'import.move',...ref,taskId:screen.taskId,day:screen.day,time:screen.time,today,push,remember:true}).then(r=>{
      if(r){say((push==='all'?'뒤의 일도 같이 밀었습니다.':'이 일만 옮겼습니다.')+(r.clamped?' '+r.clamped+'개는 기준일에 맞췄습니다.':''));close();}
    });
    return <><h2>뒤의 할 일도 같이 밀까요?</h2>{preview&&<><p>{preview.shifted.length}개를 {preview.delta}일씩 밉니다.</p>
      {preview.shifted.filter(l=>l.clamped).map(l=><p key={l.id}>‘{l.title}’은 기준일({dayLabel(item.anchor)})에서 멈춥니다.</p>)}</>}
      <p>이 폴더에서는 다음에도 같은 방법으로 옮깁니다.</p><button disabled={busy} onClick={()=>move('one')}>이 일만 옮기기</button><button disabled={busy} onClick={()=>move('all')}>같이 밀기</button></>;
  }
  return <><h2>가져온 Flow</h2><p>{item.flow.title} · {item.flow.number}판</p><button onClick={()=>show({kind:'copy',folderId:item.folderId})}>가져온 판 보기</button>
    {item.pausedAt?<button onClick={()=>show({kind:'resume',folderId:item.folderId})}>다시 시작하기</button>:<>
      <button onClick={()=>show({kind:'anchor',folderId:item.folderId})}>{v4?(readAnchorName(globalThis.localStorage,item.id)??suggestedAnchorName(item.flow))+' 바꾸기':'기준일 바꾸기'}</button>
      <button disabled={busy} onClick={()=>void send({kind:'import.pause',...ref}).then(r=>{if(r){say('잠시 멈췄습니다. 남은 일은 폴더에서 볼 수 있습니다.');close();}})}>잠시 멈추기</button></>}
    {item.pushChoice&&<button disabled={busy} onClick={()=>void send({kind:'import.resetPush',...ref}).then(r=>{if(r)say('다음에 미룰 때 다시 묻습니다.');})}>미룰 때 다시 묻기</button>}
    {item.canRepeat?<button onClick={()=>show({kind:'again',folderId:item.folderId})}>한 번 더 하기</button>:<p>공개가 끝나서 새 폴더로 다시 가져올 수 없습니다.</p>}
    {countOn&&<button disabled={countBusy} data-follow-count-toggle={counted===false?'off':'on'} onClick={toggleCount}>{counted===false?'따라 하는 사람 수에 더하기':'따라 하는 사람 수에서 빼기'}</button>}</>;
}

