import {periodEnd} from '../../../../lib/flow/task-unit/compute/dates';
import {flowTaskUnit,projectFlowSteps} from '../../../../lib/flow/task-unit/flow/projection';
import type {FlowPublic} from '../../../../lib/flow/task-unit/flow/types';
import {datedStep,duration,relative,safeSource,visibleDate} from './choices';

export function FlowReading({flow,anchor,today,children}:{flow:FlowPublic;anchor:string|null;today:string;children?:React.ReactNode}){
  const url=safeSource(flow.source.url),span=duration(flow);
  let placed:ReturnType<typeof projectFlowSteps>|undefined;
  try{placed=projectFlowSteps(flow,anchor,today);}catch{/* Keep readable steps when one date is out of range. */}
  return <>
    <header className="tuFlowHero"><h1>{flow.title}</h1>{flow.summary&&<p>{flow.summary}</p>}
      <p>{flow.authorLabel&&flow.authorLabel+' · '}할 일 {flow.steps.length}개{span?' · '+span:''}</p>
      {url?<a href={url} rel="noopener noreferrer" referrerPolicy="no-referrer">{flow.source.label||'원문'} ↗</a>:flow.source.label&&<p>{flow.source.label}</p>}
    </header>
    {children}
    <ol className="tuFlowSteps">{flow.steps.map((step,index)=>{
      const date=placed?placed[index].date:datedStep(step,anchor),source=safeSource(step.sourceUrl);
      let end:string|null=null;
      try{end=periodEnd(step.when.unit==='none'?'day':flowTaskUnit(step.when.unit),date);}catch{/* The out-of-range plan stays readable at its original relative time. */}
      const timing=date?visibleDate(date,today)+(end&&end!==date?' ~ '+visibleDate(end,today):''):relative(step.when);
      return <li key={step.id}><p className="tuFlowTiming">{timing}{step.time?' · '+step.time:''} {end&&end<today&&<small>이미 지난 일</small>}</p>
        <h2>{step.title}</h2>{step.description&&<p>{step.description}</p>}
        {step.completion&&<p>완료 기준 · {step.completion}</p>}
        {!!step.subchecks.length&&<ul>{step.subchecks.map(s=><li key={s.id}>{s.title}</li>)}</ul>}
        {step.caution&&<p>주의 · {step.caution}</p>}{source&&<a href={source} rel="noopener noreferrer" referrerPolicy="no-referrer">단계 원문 ↗</a>}
      </li>;
    })}</ol>
  </>;
}
