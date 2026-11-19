import type { TextTask } from '../../integrated-poc/text-workspace';
import { pairKey } from './questions';
import type { DuplicateQuestion,PartialDuplicateQuestion,ProjectedTask } from './types';

type DocumentTasks={id:string;items:TextTask[]};
type Match={task:TextTask;depth:number;docSize:number};
type CandidateIndex={groups:Match[][];questions:PartialDuplicateQuestion[];whole:DuplicateQuestion[]};

/** The Nth equally named sibling matches the Nth sibling in another document. Interned
 * parent paths distinguish repeated parents without including document-local line IDs. */
export function partialDuplicateIndex(documents:DocumentTasks[],whole:DuplicateQuestion[],excluded:Set<string>,linked:Set<string>):CandidateIndex{
  if(documents.length<2)return {groups:[],questions:[],whole};
  const pathIds=new Map<string,number>(),groups:Match[][]=[];
  const docs=documents.map(({id,items})=>{
    const parents=new Map<string,{path:number;depth:number}>(),ordinals=new Map<string,number>();
    const matches:Match[]=[];
    for(const task of items){
      const parent=task.parentItemId?parents.get(task.parentItemId):undefined;
      if(excluded.has(task.id)||linked.has(task.id)||task.parentItemId&&!parent)continue;
      const base=JSON.stringify([parent?.path??null,!!parent&&task.explicitDate,task.title,task.date?'day':'none',task.date]);
      const nth=ordinals.get(base)??0;ordinals.set(base,nth+1);
      const key=JSON.stringify([base,nth]);
      let path=pathIds.get(key);
      if(path===undefined){path=groups.length;pathIds.set(key,path);groups.push([]);}
      const depth=parent?parent.depth+1:0,match={task,depth,docSize:0};
      groups[path].push(match);matches.push(match);parents.set(task.id,{path,depth});
    }
    for(const m of matches)m.docSize=matches.length;
    return {id,size:matches.length};
  }).sort((a,b)=>b.size-a.size);
  const shared=groups.filter(group=>group.length>1);
  if(!shared.length)return {groups:[],questions:[],whole};
  const overlaps=new Map<string,number>();
  for(const group of shared)for(let i=0;i<group.length;i++)for(let j=i+1;j<group.length;j++){
    const key=pairKey([group[i].task.docId,group[j].task.docId]);
    overlaps.set(key,(overlaps.get(key)??0)+1);
  }
  const wholeByPair=new Map(whole.map(q=>[pairKey(q.pair),q])),partialPairs=new Set<string>(),questions:PartialDuplicateQuestion[]=[];
  for(let i=0;i<docs.length;i++)for(let j=i+1;j<docs.length;j++){
    const a=docs[i],b=docs[j];if(!b.size)continue;
    const pair:[string,string]=[a.id,b.id],key=pairKey(pair),existing=wholeByPair.get(key);
    if(existing?.differentLines===0)continue;
    const overlap=overlaps.get(key)??0;
    if(overlap*5<b.size*4)continue;
    // Existing whole-document decisions still apply when the two task sets coincide.
    if(existing&&overlap===a.size&&overlap===b.size)continue;
    questions.push({pair,overlap,taskCounts:[a.size,b.size]});partialPairs.add(key);
  }
  return {groups:shared,questions,whole:whole.filter(q=>!partialPairs.has(pairKey(q.pair)))};
}

export function partialTaskAliases(index:CandidateIndex,omitted:Map<string,string>,choices:Map<string,'once'|'both'>,tasks:ProjectedTask[]){
  const aliases=new Map<string,string>();
  if(!index.questions.length)return aliases;
  const allowed=new Set(index.questions.filter(q=>choices.get(pairKey(q.pair))!=='both').map(q=>pairKey(q.pair)));
  if(!allowed.size)return aliases;
  const projected=new Map(tasks.map(t=>[t.id,{done:t.status==='done',percent:t.percent,memoLength:Array.from(t.memo??'').length}]));
  const better=(a:Match,b:Match)=>{
    const left=projected.get(a.task.id)!,right=projected.get(b.task.id)!;
    return Number(right.done)-Number(left.done)||right.percent-left.percent||right.memoLength-left.memoLength||b.docSize-a.docSize;
  };
  const parent=(t:TextTask)=>t.parentItemId?(aliases.get(t.parentItemId)??t.parentItemId):null;
  // A "both" answer (or an unqualified A/C pair) must still hold when A/B and B/C overlap.
  for(const members of index.groups.sort((a,b)=>a[0].depth-b[0].depth)){
    const clusters:Match[][]=[];
    for(const row of members.filter(r=>!omitted.has(r.task.docId)&&projected.has(r.task.id)).sort((a,b)=>b.docSize-a.docSize)){
      const cluster=clusters.find(group=>parent(group[0].task)===parent(row.task) &&
        group.every(m=>allowed.has(pairKey([m.task.docId,row.task.docId]))));
      if(cluster)cluster.push(row);else clusters.push([row]);
    }
    for(const group of clusters)if(group.length>1){
      const [winner,...others]=group.sort(better);
      for(const member of others)aliases.set(member.task.id,winner.task.id);
    }
  }
  return aliases;
}
