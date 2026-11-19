import type { ProgramPrivateSpace } from '../../integrated-poc/contract';
import { programLegacyTaskQualityHold } from '../../integrated-poc/legacy-map-review';
import { programLegacyPlanExcludedTargets } from '../../integrated-poc/program-legacy-plan-target';
import { programExecutionTasks } from '../../integrated-poc/execution';
import { derivedId } from './questions';
import { migrationText } from './serialization';
import type { MigrationPlan, PreservedReason, ProjectedTask } from './types';

export function preserve(plan:MigrationPlan, reason:PreservedReason, field:string, key:string, value:unknown, index=0) {
  plan.reviews.push({id:derivedId('preserved',field,key),reason,doc_id:'space.'+field,line_id:key,line_index:index,raw:migrationText(value)});
}

export function excludedLegacyTasks(space:ProgramPrivateSpace) {
  const excluded=programLegacyPlanExcludedTargets(space);
  for(const [id,policy] of Object.entries(space.legacyTimelinePolicies))if(policy==='excluded')excluded.add(id);
  for(const binding of space.savedBindings)for(const id of Object.values(binding.itemLines))
    if(programLegacyTaskQualityHold(space,id))excluded.add(id);
  return excluded;
}

/** The legacy mixed timeline re-fills its visible ordinary slots with the legacy ordinary
 * order. Occurrences never occupy TU task slots. TU ordering is local to a day and folder. */
export function orderMigratedTasks(space:ProgramPrivateSpace, plan:MigrationPlan) {
  const mixed=Object.entries(space.executionTimelineOrders??{});
  const visible=mixed.length?programExecutionTasks(space):[];
  const visibleById=new Map(visible.map(task=>[task.id,task]));
  const visibleByDay=new Map<string,typeof visible>();
  for(const task of visible){
    const day=task.date??'undated',bucket=visibleByDay.get(day);
    if(bucket)bucket.push(task);else visibleByDay.set(day,[task]);
  }
  const byId=new Map(plan.tasks.map(task=>[task.id,task]));
  const ranksByDay=new Map<string,Map<string,number>>();
  for(const [day,ids] of Object.entries(space.timelineOrders))ranksByDay.set(day,new Map(ids.map((id,i)=>[id,i])));
  for(const [index,[day,keys]] of mixed.entries()){
    if(!keys.length)continue;
    const bucket=visibleByDay.get(day)??[];
    const requested=new Set<string>();
    let liveSlots=0,archive=false;
    for(const key of keys){
      const tuple=JSON.parse(key) as string[];
      const task=tuple[0]==='text-task'?visibleById.get(tuple[2]):undefined;
      if(!task||(task.date??'undated')!==day){archive=true;continue;}
      requested.add(task.id);
      if(task.docId===tuple[1])liveSlots++;
      if(task.docId!==tuple[1]||!byId.has(task.id))archive=true;
    }
    // The old view tests the row ID for inclusion, but only a full live (document, line)
    // key supplies a slot. This matters for keys left behind by a document move.
    const placed=bucket.filter(t=>requested.has(t.id)).slice(0,liveSlots).map(t=>t.id);
    const ordered=[...new Set([...placed,...bucket.map(t=>t.id)])];
    ranksByDay.set(day,new Map(ordered.map((id,i)=>[id,i])));
    const folders=new Set(bucket.flatMap(task=>byId.has(task.id)?[byId.get(task.id)!.folder_id]:[]));
    if(archive || folders.size>1)preserve(plan,'legacy-order-preserved','executionTimelineOrders',day,{day,keys},index);
  }
  const byGroup=new Map<string,ProjectedTask[]>();
  for(const task of plan.tasks){
    const group=JSON.stringify([task.do_date,task.folder_id]);
    const list=byGroup.get(group);
    if(list)list.push(task);else byGroup.set(group,[task]);
  }
  for(const group of byGroup.values()){
    const ranks=ranksByDay.get(group[0].do_date??'undated');
    if(ranks)group.sort((a,b)=>(ranks.get(a.id)??ranks.size)-(ranks.get(b.id)??ranks.size));
    group.forEach((task,i)=>{task.sort_key=i.toString(36).padStart(6,'0');});
  }
}
