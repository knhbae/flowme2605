import React,{useEffect,useState} from 'react';
import type {AlphaAuthConfig} from '../../../../lib/flow/integrated-poc/alpha-auth/config';
import {getAlphaBrowserClient} from '../../../../lib/flow/integrated-poc/alpha-auth/browser-client';
import {isTuOpenResult,isTuPullResult} from '../../../../lib/flow/task-unit/model/wire';
import {localToday} from '../../../../lib/flow/task-unit/compute/dates';
import type {TuTask} from '../../../../lib/flow/task-unit/model/types';
import {createTuEndpointTransport} from '../tu-transport';
import {readOriginal,originalText} from '../../../../lib/flow/task-unit/legacy-close/original';
import css from './Consent.module.css';

type Item={id:string;title:string;time:string;memo?:string|null;done?:boolean};

// Do not open a writable store, replay IndexedDB, reconcile push subscriptions or
// start an empty workspace just to paint this list.
async function read(config:AlphaAuthConfig,owner:string,signal:AbortSignal) {
  const auth=getAlphaBrowserClient(config).auth;
  const transport=createTuEndpointTransport('/api/alpha/tasks',auth,owner,signal,()=>!signal.aborted,fetch,{preview:true});
  const opened=await transport({kind:'open'});
  if(!isTuOpenResult(opened)||!opened.ok)throw Error();
  if(!opened.value.exists || opened.value.state!=='moved'){
    const get=createTuEndpointTransport('/api/alpha/tasks/legacy',auth,owner,signal,()=>!signal.aborted,fetch,{preview:true});
    const result=await get({kind:'original'}) as {ok:boolean;value?:{raw:string;owner:string}};
    if(!result?.ok || result.value?.owner!==owner)throw Error();
    const source=readOriginal(result.value.raw,owner);
    return source.documents.map((d,i):Item=>({id:String(i),title:d.title||'제목 없는 글',time:'',memo:originalText(d)}));
  }
  let cursor=0;
  const tasks=new Map<string,TuTask>();
  while(!signal.aborted && cursor<opened.value.seq){
    const page=await transport({kind:'pull',cursor,max:500});
    if(!isTuPullResult(page)||!page.ok||page.value.epoch!==opened.value.epoch)throw Error();
    for(const task of page.value.rows.tasks)tasks.set(task.id,task);
    if(page.value.done)break;
    if(page.value.next<=cursor)throw Error();
    cursor=page.value.next;
  }
  const today=localToday();
  return [...tasks.values()].filter(t=>!t.deleted_at).sort((a,b)=>a.sort_key.localeCompare(b.sort_key))
    .map((t):Item=>({id:t.id,title:t.title,memo:t.memo,time:[t.do_date===today?null:t.do_date,t.do_time?.slice(0,5)].filter(Boolean).join(' ')||'언제',done:t.status==='done'}));
}

export function ReadOnlyList({owner,config,edit}:{owner:string;config:AlphaAuthConfig;edit:()=>void}){
  const [items,set]=useState<Item[]>([]);
  const [message,say]=useState('목록을 열고 있어요.');
  useEffect(()=>{
    const controller=new AbortController();
    void read(config,owner,controller.signal).then(rows=>{
      if(!controller.signal.aborted){set(rows);say(rows.length?'':'저장된 할 일이 없어요.');}
    }).catch(()=>{if(!controller.signal.aborted)say('저장된 목록을 불러오지 못했어요.');});
    return ()=>controller.abort();
  },[config,owner]);
  return <section className={css.list} aria-label="읽기 전용 목록">
    <h2>오늘 · {new Date().toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short'})}</h2>
    {message&&<p>{message}</p>}
    {items.map(item=><button type="button" key={item.id} onClick={edit}>
      <i aria-hidden="true">{item.done?'✓':''}</i><span>{item.title}{item.memo&&<small>{item.memo}</small>}</span><time>{item.time}</time>
    </button>)}
  </section>;
}
