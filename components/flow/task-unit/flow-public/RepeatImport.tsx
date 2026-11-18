'use client';
import { useState } from 'react';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import type { TakeChoice } from '../../../../lib/flow/task-unit/flow/types';
import type { PrivateCall } from './Access';
import { freshChoice,normalizeChoice,suggestedAnchor } from './choices';
import { ImportFolder } from './ImportFolder';

type Props={entry:FlowImport;owner:string;call:PrivateCall;today:string;onBack:()=>void};
export function RepeatImport(props:Props){
  return <RepeatForm key={props.owner+'/'+props.entry.id} {...props}/>;
}
function RepeatForm({entry,owner,call,today,onBack}:Props){
  const flow=entry.flow;
  const [choice,set]=useState<TakeChoice>(()=>({...freshChoice(flow),anchor:suggestedAnchor(flow,today)}));
  return <ImportFolder previous={entry} flow={flow} owner={owner} choice={choice} today={today} call={call} onChange={next=>set(normalizeChoice(next))}
    carried={false} onDone={()=>{}} onBack={onBack}/>;
}
