import { pastDateBounds,resolveFlowSelection,spreadPast } from '../../../../lib/flow/task-unit/flow/projection';
import type { FlowPublic, PastChoice, TakeChoice } from '../../../../lib/flow/task-unit/flow/types';

export function PastSteps({flow,choice,today,onChange,carried=false}:{flow:FlowPublic;choice:TakeChoice;today:string;onChange:(next:TakeChoice)=>void;carried?:boolean}){
  let pastIds:string[];
  try{pastIds=resolveFlowSelection(flow,{...choice,past:{}},today).pastIds;}catch{return null;}
  if(!pastIds.length)return null;
  function setOne(id:string,value:PastChoice){onChange({...choice,past:{...choice.past,[id]:value}});}
  function setAll(action:'today'|'done'){
    onChange({...choice,past:Object.fromEntries(pastIds.map(id=>[id,{action}]))});
  }
  return <section className="tuTakePast" aria-label="지난 일"><h3>이미 지난 할 일 {pastIds.length}개 {carried&&<small>(앞에서 고름)</small>}</h3>
    <p>지난 일은 우선 오늘에 놓습니다.</p>
    <div className="tuTakeButtons"><button type="button" onClick={()=>setAll('today')}>모두 오늘로</button><button type="button" onClick={()=>setAll('done')}>모두 했어요</button></div>
    {pastIds.length>=4&&<p>오늘 할 일이 많아집니다. <button type="button" onClick={()=>onChange(spreadPast(flow,choice,today))}>하루에 하나씩 나눠 놓기</button></p>}
    {flow.steps.filter(s=>pastIds.includes(s.id)).map(step=>{
      const picked=choice.past[step.id]??{action:'today'},bounds=pastDateBounds(flow,choice,step.id,today);
      return <label className="tuTakePastRow" key={step.id}><span>{step.title}</span>
        <select aria-label={step.title+' 지난 일 처리'} value={picked.action} onChange={e=>{
          const action=e.target.value as PastChoice['action'];
          setOne(step.id,action==='date'?{action,day:bounds?.min??today}:{action});
        }}><option value="today">오늘로</option><option value="date" disabled={!!bounds?.max&&bounds.max<bounds.min}>날짜 고르기</option><option value="done">했어요</option><option value="omit">빼기</option></select>
        {picked.action==='date'&&<input aria-label={step.title+' 둘 날짜'} type="date" value={picked.day??''} min={bounds?.min} max={bounds?.max??undefined}
          onChange={e=>setOne(step.id,{action:'date',day:e.target.value})}/>}
      </label>;
    })}
  </section>;
}
