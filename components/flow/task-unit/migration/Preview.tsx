'use client';
import { useEffect,useMemo,useRef,useState } from 'react';
import type { DeviceLine,MigrationRequest,MigrationSource } from '../../../../lib/flow/task-unit/migration/session';
import { folderKey,unfiled } from '../../../../lib/flow/task-unit/migration/folder-names';
import { previewInWorker,sourceDocuments,type PreviewResult } from './work';
import type { Answers,Questions } from '../../../../lib/flow/task-unit/migration/types';
import { browserDeviceLines } from './device';
import { destinations,downloadText,migrationIssue,originalText,reasons } from './client';
import { LegacySeriesOriginal } from './LegacySeriesOriginal';
import { isPreservedSetting } from '../../../../lib/flow/task-unit/migration/types';
import { PreservedOriginal } from './PreservedOriginal';
import { useOldScreenClosed } from '../old-screen';
type Commit=Extract<MigrationRequest,{kind:'commit'}>;
type Scan=Awaited<ReturnType<typeof browserDeviceLines>>;
export function canUseDeviceScan(scan:Scan,permitted:boolean,acknowledged:boolean){
  return scan.ok || permitted && acknowledged;
}
const initialAnswers:Answers={},initialLines:DeviceLine[]=[];
const steps={preview:'미리 보기',device:'남은 글',copy:'사본',commit:'옮기기'} as const;
export function MigrationSteps({phase}:{phase:keyof typeof steps}){
  return <ol className="tuMigrationSteps" aria-label="옮기기 단계">{Object.entries(steps).map(([key,label])=>
    <li key={key} aria-current={phase===key?'step':undefined}>{label}</li>)}</ol>;
}
export function AnswerForm({source,questions,answers,change}:{source:MigrationSource;questions:Questions;answers:Answers;change:(a:Answers)=>void}){
  const text=source.account.space.text,docs=new Map(text.documents.map(d=>[d.id,d]));
  const similar=text.folders.filter(f=>f.id!==unfiled && text.folders.some(other=>other.id!==f.id && other.id!==unfiled && folderKey(other.title)===folderKey(f.title)));
  return <section aria-label="옮기기 전에 정할 것"><h2>옮기기 전에 정할 것</h2>{questions.duplicates.map(({pair,differentLines,progressCounts,taskCounts},index)=>{
    const choices=answers.documents??[],choice=choices.find(c=>c.pair[0]===pair[0]&&c.pair[1]===pair[1]);
    const name=(i:number)=>docs.get(pair[i])?.title||'제목 없는 문서';
    const choose=(keep:string)=>change({...answers,documents:[...choices.filter(c=>c!==choice),{pair,keep}]});
    const count=taskCounts[0]===taskCounts[1]?'할 일 '+taskCounts[0]+'개씩':'할 일 '+taskCounts[0]+'개와 '+taskCounts[1]+'개';
    return <fieldset key={JSON.stringify(pair)}><legend>내용이 {differentLines?'비슷한':'같은'} 문서가 2개 있어요({count}). 하나만 옮길까요?</legend>
      <p>{name(0)} · {name(1)}{differentLines>0&&' · 서로 다른 줄 '+differentLines+'개'} · 진행 기록 {progressCounts[0]}개 / {progressCounts[1]}개</p>
      <label><input type="radio" name={'documents-'+index} checked={!!choice&&choice.keep!=='both'} onChange={()=>choose(pair[0])}/>하나만 옮기기</label>
      <label><input type="radio" name={'documents-'+index} checked={choice?.keep==='both'} onChange={()=>choose('both')}/>둘 다 옮기기</label>
      {choice&&choice.keep!=='both'&&<label>옮길 문서 <select value={choice.keep} onChange={e=>choose(e.target.value)}>{pair.map((id,i)=>
        <option key={id} value={id}>{name(i)} ({i===0?'첫째':'둘째'} 문서 · 진행 기록 {progressCounts[i]}개)</option>)}</select></label>}
      {choice&&<p>{choice.keep==='both'?'두 문서의 할 일을 각각 옮깁니다.':'다른 문서도 예전 글에서 그대로 읽을 수 있어요.'}</p>}</fieldset>;
  })}
  {questions.partialDuplicates?.map(({pair,overlap,taskCounts},index)=>{
    const choices=answers.partialDuplicates??[];
    const matches=(choice:typeof choices[number])=>choice.pair[0]===pair[0]&&choice.pair[1]===pair[1];
    const keep=choices.find(matches)?.keep??'once';
    const choose=(keep:'once'|'both')=>change({...answers,partialDuplicates:[...choices.filter(choice=>!matches(choice)),{pair,keep}]});
    const title=(id:string)=>docs.get(id)?.title||'제목 없는 문서';
    return <fieldset key={JSON.stringify(pair)}><legend>‘{title(pair[1])}’의 할 일 {taskCounts[1]}개 중 {overlap}개가 ‘{title(pair[0])}’와 겹칩니다.</legend>
      <label><input type="radio" name={'partial-'+index} checked={keep==='once'} onChange={()=>choose('once')}/>겹친 줄 한 번만 옮기기</label>
      <label><input type="radio" name={'partial-'+index} checked={keep==='both'} onChange={()=>choose('both')}/>둘 다 옮기기</label>
      {keep==='once'&&<p>완료한 줄을 먼저 남깁니다. 완료 상태가 같으면 진행률이 높은 줄을, 진행률도 같으면 메모가 긴 줄을 남깁니다. 두 문서의 원문은 ‘예전 글’에서 볼 수 있습니다.</p>}
    </fieldset>;
  })}
  {questions.folderLines>0&&<fieldset><legend>폴더 이름이 적힌 줄 {questions.folderLines}개</legend>
    {(['match','keep-without'] as const).map(option=><label key={option}><input type="radio" name="pending-folders" checked={answers.pendingFolders===option}
      onChange={()=>change({...answers,pendingFolders:option})}/>{option==='match'?'이름이 같은 폴더로 넣기':'폴더 없이 두기'}</label>)}</fieldset>}
  {similar.length>0&&<details><summary>비슷한 이름의 폴더 합치기 (선택)</summary>{similar.map(folder=><label key={folder.id}>{folder.title}
    <select aria-label={folder.title+' 합칠 곳'} value={answers.mergeFolders?.find(x=>x.from===folder.id)?.into??''} onChange={e=>{
      const rest=(answers.mergeFolders??[]).filter(x=>x.from!==folder.id);if(e.target.value)rest.push({from:folder.id,into:e.target.value});change({...answers,mergeFolders:rest});
    }}><option value="">따로 두기</option>{similar.filter(f=>f.id!==folder.id&&folderKey(f.title)===folderKey(folder.title)).map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select></label>)}</details>}</section>;
}
export function Preview({source,owner,initial,busy,refresh,commit}:{source:MigrationSource;owner:string;initial:PreviewResult;busy:boolean;refresh:()=>void;commit:(request:Commit,total:number)=>Promise<void>}){
  const [answers,setAnswers]=useState<Answers>(initialAnswers),[phase,setPhase]=useState<keyof typeof steps>('preview');
  const [scan,setScan]=useState<Scan|null>(null),[accepted,setAccepted]=useState<DeviceLine[]>(initialLines),[warning,setWarning]=useState('');
  const [skipUnread,setSkipUnread]=useState(false),oldClosed=useOldScreenClosed();
  const [calculation,setCalculation]=useState({answers:initialAnswers,accepted:initialLines,result:initial});
  const [reading,setReading]=useState(false),readJob=useRef<AbortController|null>(null);
  const docs=useMemo(()=>sourceDocuments(source),[source]);
  const result=calculation.answers===answers&&calculation.accepted===accepted?calculation.result:null;
  useEffect(()=>{
    if(result)return;
    const controller=new AbortController();
    void previewInWorker(owner,source,answers,accepted,controller.signal).then(result=>{
      if(!controller.signal.aborted)setCalculation({answers,accepted,result});
    }).catch(()=>{if(!controller.signal.aborted)setWarning('미리 보기를 계산하지 못했습니다. 원문을 다시 읽어 주세요.');});
    return ()=>controller.abort();
  },[owner,source,answers,accepted,result]);
  useEffect(()=>()=>readJob.current?.abort(),[]);
  const questions=(result?.status==='questions'||result?.status==='preview')?result.questions:initial.status==='unsupported'?null:initial.questions;
  const plan=result?.status==='preview'?result.plan:null,canContinue=!!plan&&!plan.blockers.length;
  const blocked=result?.status==='unsupported'?result.reasons:plan?.blockers.map(b=>b.code)??[];
  const savedSeries=plan?.reviews.filter(r=>r.reason==='legacy-series-preserved')??[];
  async function read(){
    readJob.current?.abort();const controller=new AbortController();readJob.current=controller;setReading(true);
    const next=await browserDeviceLines(owner,docs,controller.signal);
    if(controller.signal.aborted)return null;
    setScan(next);setReading(false);return next;
  }
  function startDevice(){setWarning('');setSkipUnread(false);setAccepted(initialLines);setScan(null);setPhase('device');void read();}
  async function confirm(){
    if(result?.status!=='preview'||!canContinue||busy||reading)return;
    const latest=await read();if(!latest)return;
    if(!canUseDeviceScan(latest,source.canProceedWithUnreadDevice===true,skipUnread)||JSON.stringify(latest.lines)!==JSON.stringify(accepted)){setWarning('기기에 남은 글이 달라졌습니다. 다시 확인해 주세요.');setSkipUnread(false);setAccepted(initialLines);setPhase('device');return;}
    await commit({kind:'commit',id:crypto.randomUUID(),expectedRevision:source.revision,sourceToken:source.sourceToken,previewDigest:result.previewDigest,answers,deviceLines:latest.lines},result.plan.counts.tasks);
  }
  const docName=(id:string)=>docs.find(d=>d.id===id)?.title||id;
  return <><MigrationSteps phase={phase}/><h1>{phase==='preview'?'옮기기 미리 보기':phase==='device'?'이 기기에 남은 글':steps[phase]}</h1>
    {warning&&<p role="status">{warning}</p>}
    {phase==='preview'&&<>
      <p>문서 {docs.length}개 · 원문 {docs.reduce((n,d)=>n+d.lines.length,0)}줄</p>
      {questions&&(questions.duplicates.length>0||!!questions.partialDuplicates?.length||questions.folderLines>0||source.account.space.text.folders.length>1)&&
        <AnswerForm {...{source,questions,answers}} change={setAnswers}/>}
      {result?.status==='questions'&&<p>위 질문에 답하면 옮겨질 개수를 볼 수 있습니다.</p>}
      {blocked.length>0&&<section><div role="alert"><h2>옮기기를 진행할 수 없습니다</h2>
        <ul>{[...new Set(blocked)].map(code=><li key={code}>{migrationIssue(code)}</li>)}</ul></div>
        <p>문서와 Flow의 원문을 글 파일로 받을 수 있습니다. 반복 설정과 진행 기록은 전체 사본에 들어 있습니다.</p>
        <button type="button" onClick={()=>downloadText('FlowMe-옮기기-전-원문.txt',originalText(docs))}>글로 내보내기</button>
        <button type="button" onClick={()=>downloadText('FlowMe-옮기기-전-원문.json',JSON.stringify(source.account,null,2),'application/json')}>전체 사본 내려받기</button></section>}
      {plan&&<><h2>옮겨질 내용</h2><p>할 일 {plan.counts.tasks}개 (하위 {plan.counts.subtasks}개) · 폴더 {plan.counts.folders}개 · 메모 {plan.counts.dayMemos+plan.tasks.filter(t=>t.memo).length}개 · 반복 {plan.repeats.length}개</p>
        {answers.pendingFolders==='match'&&<p>이름이 같은 폴더로 들어갈 할 일 {plan.ledger.filter(r=>r.note==='matched-folder-name').length}개</p>}
        <p>빈 줄 {plan.ledger.filter(r=>r.kind==='blank').length}개 · 날짜 머리줄 {plan.ledger.filter(r=>r.kind==='date-header').length}개는 예전 글에 남습니다.</p>
        {savedSeries.length>0&&<p>예전 반복 일정 {savedSeries.length}개는 ‘예전 글’과 ‘확인할 것’에 남습니다. 새 화면에서 자동으로 반복되지 않습니다.</p>}
        <details><summary>확인할 것 {plan.counts.review}개</summary><ul>{plan.reviews.map(r=><li key={r.id}>{r.reason==='legacy-series-preserved'?
          <LegacySeriesOriginal row={r} documents={docs}/>:isPreservedSetting(r.reason)?<PreservedOriginal row={r} documents={docs}/>:<>{docName(r.doc_id)} {r.line_index+1}째 줄 · {reasons[r.reason]}<pre>{r.raw}</pre></>}</li>)}</ul></details>
        <details><summary>원문이 옮겨지는 곳</summary>{plan.ledger.slice(0,12).map(r=><p key={r.doc_id+'/'+r.line_index}><span>{docName(r.doc_id)} {r.line_index+1}째 줄 → {destinations[r.dest]}</span><br/>{r.raw||'(빈 줄)'}</p>)}</details>
        </>}
      <button type="button" disabled={busy||!canContinue} onClick={startDevice}>이 기기에 남은 글 확인</button>
      <button type="button" disabled={busy} onClick={refresh}>원문 다시 읽기</button>{!oldClosed&&<a href="/alpha/old">나중에 옮기기</a>}</>}
    {(reading||!result)&&<p role="status">내용을 확인하고 있습니다.</p>}
    {phase==='device'&&scan&&<><p>{!scan.ok?'기기에 남은 글을 모두 읽지 못했습니다.':scan.lines.length?'이 기기에 남은 글 '+scan.lines.length+'줄':'이 기기에 남은 글이 없습니다.'}</p>
      {scan.lines.length>0&&<ul>{scan.lines.map((line,i)=><li key={i}><pre>{line.raw}</pre></li>)}</ul>}
      <button type="button" disabled={reading} onClick={()=>{setSkipUnread(false);void read();setWarning('');}}>다시 확인</button>
      {!oldClosed&&<a href="/alpha/old">옛 화면에서 저장 마치기</a>}
      {!scan.ok && source.canProceedWithUnreadDevice===true&&<label><input type="checkbox" checked={skipUnread} onChange={e=>setSkipUnread(e.target.checked)}/>읽지 못한 기기 글은 이번에 옮기지 않고, 읽은 줄만 보관하겠습니다.</label>}
      <button type="button" disabled={reading||!canUseDeviceScan(scan,source.canProceedWithUnreadDevice===true,skipUnread)} onClick={()=>{setAccepted(scan.lines);setWarning('');setPhase('copy');}}>{!scan.ok&&skipUnread?'읽은 줄로 진행':scan.lines.length?'확인할 것에 넣기':'사본 확인'}</button>
      <button type="button" onClick={()=>{readJob.current?.abort();setReading(false);setPhase('preview');}}>미리 보기로</button></>}
    {phase==='copy'&&<><p>옮기는 순간의 원문과 폴더, 진행 기록을 함께 보관합니다. 사본은 나중에도 예전 글에서 볼 수 있습니다.</p>
      {skipUnread&&<p>이 기기에서 읽지 못한 글은 이번 사본에 들어가지 않습니다. 확인한 줄은 보관합니다.</p>}
      <button type="button" disabled={busy} onClick={()=>downloadText('FlowMe-옮기기-전-원문.json',JSON.stringify(source.account,null,2),'application/json')}>백업 파일 받기</button>
      <p>파일을 받지 않아도 옮길 수 있어요.</p>
      <button type="button" disabled={busy||!canContinue} onClick={()=>setPhase('commit')}>다음</button>
      <button type="button" disabled={busy} onClick={startDevice}>기기 글 다시 확인</button></>}
    {phase==='commit'&&plan&&<><p>할 일 {plan.counts.tasks}개 · 폴더 {plan.counts.folders}개 · 확인할 것 {plan.counts.review+accepted.length}개를 새 화면으로 옮깁니다.</p>
      <button type="button" disabled={busy||reading||!canContinue} onClick={()=>void confirm()}>옮기기</button>
      <button type="button" disabled={busy||reading} onClick={()=>setPhase('copy')}>사본으로</button></>}
  </>;
}
