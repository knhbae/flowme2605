import { addDays } from '../compute/dates';
import { intervalSchedule,occurrencesBetween } from '../repeat/engine';
import type { TuDecision,TuDecisionContext } from './conflict';
import type { S3Change,S3Effect,S3Kind,S3Row,Stage3Op,Stage3Tables,TuDayMemo,TuOccurrence,TuPreferenceRow,TuRepeat,TuRepeatDraft } from './stage3';
import { occurrenceKey } from './stage3';
import { addAmount, goalPercent, meetsGoal, sameValue, timerCap, type TuGoal } from './goal';
import type { TuJsonObject,TuMark } from './types';

export type Stage3Context={
  getS3?:<K extends S3Kind>(kind:K,key:string)=>Stage3Tables[K]|undefined;
  getOccurrences?:(repeatId:string)=>Iterable<TuOccurrence>;
  getS3Effect?:(op:string)=>{effect:S3Effect;undone?:boolean}|undefined;
};
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const validId=(prefix:string,id:string)=>new RegExp('^'+prefix+'-'+uuid+'$').test(id);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const systemKeys=new Set(['seq','created_at','updated_at','at_ms','device_id','groups']);
const seoulDay=(t:number)=>new Date(t+9*3600000).toISOString().slice(0,10);
/**
 * 기록 종류 v3: an occurrence's ending from its number and the repeat's goal (not %): met ends it (full), below opens it again,
 * 여기까지 (partial) stays. Used after an undo that changed the number. Without such a goal the ending is left as it is.
 */
function endByGoal(row:TuOccurrence,goal:TuGoal|null,t:number,noneIsZero=false){
  const amount=row.amount??(noneIsZero?0:null);
  if(goal && goal.unit!=='%' && amount!=null){
    if(meetsGoal(amount,goal)){row.status='done';row.done_kind='full';}
    else if(row.status==='done' && row.done_kind!=='partial')row.status='open';
    if(row.status==='open')row.percent=goalPercent(amount,goal)!;
  }
  if(row.status==='done'){row.percent=100;row.done_on=row.done_on??seoulDay(t);}
  else {row.done_on=null;row.done_kind=null;}
}
/**
 * An occurrence's ending (status and what goes with it) and its timer, each with the mark of the last command that set it
 * (ext.endMark, ext.startMark; memo and title have ext.textMarks). An undo puts a group back only while its mark is still
 * the undone command's, whatever the values (Codex int-g r3). Only a command that sets the ending itself takes endMark (a
 * status, 여기까지, a checklist item); an ending the goal gives a number is written without it, since nobody chose it.
 */
const endingKeys=['status','percent','done_on','done_kind','done_item_ids'];
const progressKeys=['amount','started_at',...endingKeys];
const markOf=(r:TuOccurrence|null|undefined,key:string,field?:string)=>{
  const m=r?.ext?.[key];return field?m && typeof m==='object' && !Array.isArray(m)?(m as TuJsonObject)[field]??null:null:m??null;};
function undoSettings(before:TuJsonObject,after:TuJsonObject,current:TuJsonObject,optimistic:boolean):TuJsonObject|null{
  const next={...current};
  for(const key of new Set([...Object.keys(before),...Object.keys(after)])){
    if(same(before[key],after[key]))continue;
    if(key==='notifications'){
      const nested=undoSettings((before[key]??{}) as TuJsonObject,(after[key]??{}) as TuJsonObject,
        (current[key]??{}) as TuJsonObject,optimistic);
      if(!nested)return null;
      if(Object.keys(nested).length || Object.hasOwn(before,key))next[key]=nested;else delete next[key];
    }else{
      if(!optimistic && !same(current[key],after[key]))return null;
      if(Object.hasOwn(before,key))next[key]=before[key];else delete next[key];
    }
  }
  return next;
}
const textFields=['title_snapshot','memo'] as const;
function occurrenceTextMarks(prev:TuOccurrence|undefined):TuJsonObject{
  const saved=prev?.ext.textMarks;
  if(saved && typeof saved==='object' && !Array.isArray(saved))return {...saved};
  // Older rows had one stamp for all fields. Preserve those texts on the first mixed-version edit.
  const prior=prev?{s:prev.seq,d:prev.device_id}:null;
  return prior?{title_snapshot:prior,memo:prior}:{};
}
export function stage3Decision(op:Stage3Op,mark:TuMark,stamp:string,ctx:TuDecisionContext):TuDecision{
  const get=ctx.getS3,changes:S3Change[]=[];
  const write=<K extends S3Kind>(kind:K,key:string,row:Stage3Tables[K])=>changes.push({kind,key,row});
  const result=():TuDecision=>({result:'applied',s3:changes,s3Effect:{id:op.id,device:mark.d,entries:changes.map(c=>
    ({kind:c.kind,key:c.key,before:get?.(c.kind,c.key)??null,after:c.row}))}});
  const update={seq:mark.s,updated_at:stamp},created={...update,created_at:stamp,deleted_at:null};
  const entity={...created,origin:null,ext:{},delete_batch:null,groups:{change:mark}};
  const reject=(reason:'missing'|'exists'|'date'|'id'|'folder-missing'|'shape'|'undo-missing'|'limit'):TuDecision=>({result:'rejected',reason});
  const folderOk=(id:string|null|undefined)=>!id||ctx.getFolder?.(id)?.deleted_at===null;
  const guarded=(row:TuRepeat|TuDayMemo)=>'base' in op && row.seq>op.base && row.groups.change?.d!==mark.d;
  const makeRepeat=(id:string,r:TuRepeatDraft,prev:string|null):TuRepeat=>({...entity,id,folder_id:null,memo:null,time:null,notify_off:false,checklist:[],
    ...r,prev_repeat_id:prev,stopped_on:null});
  if(op.kind==='trash.purge')return op.id==='account'?{result:'applied'}:reject('id');
  if(op.kind==='stage3.undo'){
    const saved=ctx.getS3Effect?.(op.undoOf);
    if(!saved||saved.undone||saved.effect.device!==mark.d||saved.effect.id!==op.id)return reject('undo-missing');
    for(const e of saved.effect.entries){
      const current=get?.(e.kind,e.key);
      if(!current)return reject('undo-missing');
      if(e.kind==='preferences'){
        const row=current as TuPreferenceRow;
        const settings=undoSettings((e.before as TuPreferenceRow|null)?.settings??{},(e.after as TuPreferenceRow).settings,row.settings,!!ctx.optimistic);
        if(!settings)return {result:'kept-other'};
        write('preferences',e.key,{...row,...update,settings});continue;
      }
      if('settings' in current || 'settings' in e.after)return reject('undo-missing');
      if(e.kind==='occurrence'){
        // 기록 종류 v3 (Codex int-g r2·r3): an undo puts back only what its command wrote, and only while no other command has
        // written it since, whatever the values: the ending while ext.endMark is still the command's, the timer while
        // ext.startMark is, memo and title while their textMarks are, other fields while they still hold what it wrote; the
        // number by the command's own change (exactly back while the round is still the command's); then the goal decides the
        // ending again. A round the command made goes only if nothing has written it since.
        const cur=current as TuOccurrence,before=e.before as TuOccurrence|null,after=e.after as TuOccurrence;
        // On the server the marks say who wrote last; the device's own store has no server seq, so it reads the values.
        const opt=!!ctx.optimistic,own=(r:object)=>Object.fromEntries(Object.entries(r).filter(([k])=>!systemKeys.has(k)&&k!=='ext'));
        const untouched=opt?sameValue(own(cur),own(after)):cur.seq===after.seq;
        if(!before && untouched){write('occurrence',e.key,{...cur,deleted_at:stamp,...update});continue;}
        const base:Record<string,unknown>=before??{status:'open',percent:0,done_on:null,done_item_ids:[],amount:null,started_at:null,done_kind:null};
        const row:TuOccurrence={...cur,...update,ext:{...cur.ext}};
        const owns=(key:string,field?:string)=>untouched||(opt?key==='endMark'?endingKeys.every(k=>sameValue(Reflect.get(cur,k)??null,Reflect.get(after,k)??null))
          :key==='startMark'?sameValue(cur.started_at??null,after.started_at??null):sameValue(Reflect.get(cur,field!)??null,Reflect.get(after,field!)??null)
          :sameValue(markOf(cur,key,field),markOf(after,key,field)));
        const changed=(k:string)=>!sameValue(Reflect.get(base,k)??null,Reflect.get(after,k)??null);
        const marks=row.ext as TuJsonObject;
        const endingBack=endingKeys.some(changed) && owns('endMark');
        if(endingBack){for(const k of endingKeys)Reflect.set(row,k,Reflect.get(base,k)??null);marks.endMark={s:mark.s,d:mark.d};}
        if(changed('started_at') && owns('startMark')){row.started_at=(base.started_at as string|null)??null;marks.startMark={s:mark.s,d:mark.d};}
        for(const k of Object.keys(after)){
          if(systemKeys.has(k) || progressKeys.includes(k) || k==='ext' || !before || !changed(k))continue;
          const text=k==='memo'||k==='title_snapshot';
          if(text?owns('textMarks',k):sameValue(Reflect.get(cur,k)??null,Reflect.get(after,k)??null))Reflect.set(row,k,Reflect.get(base,k)??null);
        }
        if(changed('amount'))row.amount=untouched?(base.amount as number|null)??null:addAmount(cur.amount??null,-((after.amount??0)-((base.amount as number|null)??0)));
        // The goal decides the ending again when the round's number does not match it: an ending put back belongs to the
        // number before the command, one kept to the number before this undo (no number counts as 0).
        const matched=endingBack?(base.amount as number|null)??0:cur.amount??0;
        if((row.amount??0)!==matched)endByGoal(row,get?.('repeat',cur.repeat_id)?.goal??null,mark.t,true);
        else if(row.status==='done'){row.percent=100;row.done_on=row.done_on??seoulDay(mark.t);}
        else {row.done_on=null;row.done_kind=null;}
        write('occurrence',e.key,row);continue;
      }
      const keys=Object.keys(e.after).filter(k=>!systemKeys.has(k) && (!e.before || !same(Reflect.get(e.before,k),Reflect.get(e.after,k))));
      if(!ctx.optimistic && keys.some(k=>!same(Reflect.get(current,k),Reflect.get(e.after,k))))return {result:'kept-other'};
      let row:Exclude<S3Row,TuPreferenceRow>;
      if(e.before)row={...current,...Object.fromEntries(keys.map(k=>[k,Reflect.get(e.before!,k)])),...update};
      else row={...current,deleted_at:stamp,...update};
      if('groups' in row)row={...row,groups:{...row.groups,change:mark}};
      write(e.kind,e.key,row as TuRepeat|TuDayMemo); // occurrences went field by field above
    }
    return {result:'applied',s3:changes,undoneS3:op.undoOf};
  }
  if(op.kind==='settings.set'){
    const prior=get?.('preferences','account'),old=prior?.settings??{},nested=old.notifications as TuJsonObject|undefined;
    const settings={...old,...op.value,...(op.value.notifications?{notifications:{...nested,...op.value.notifications}}:{})};
    if(same(old,settings))return {result:'noop'};
    write('preferences','account',{id:'account',settings,...update});return result();
  }
  if(op.kind==='memo.put'){
    if(!validId('memo',op.id))return reject('id');
    if(get?.('dayMemo',op.id))return reject('exists');
    if(!folderOk(op.row.folder_id))return reject('folder-missing');
    write('dayMemo',op.id,{...entity,id:op.id,folder_id:null,sort_key:'K',...op.row});return result();
  }
  if(op.kind==='memo.set'||op.kind==='memo.delete'||op.kind==='memo.restore'){
    const old=get?.('dayMemo',op.id);if(!old)return reject('missing');
    if(op.kind==='memo.delete' && old.deleted_at || op.kind==='memo.restore' && !old.deleted_at)return {result:'noop'};
    if(op.kind==='memo.set' && !folderOk(op.value.folder_id))return reject('folder-missing');
    if(op.kind==='memo.set' && !old.deleted_at && Object.entries(op.value).every(([k,v])=>same(Reflect.get(old,k),v)))return {result:'noop'};
    // Preserve a stale author's body in their held command. The remote author keeps the committed body.
    if(guarded(old))return reject('exists');
    const row={...old,folder_id:folderOk(old.folder_id)?old.folder_id:null,...update,groups:{change:mark},
      ...(op.kind==='memo.set'?op.value:{}),deleted_at:op.kind==='memo.delete'?stamp:null,delete_batch:op.kind==='memo.delete'?op.deleteBatch:null};
    write('dayMemo',op.id,row);return result();
  }
  const old=get?.('repeat',op.id);
  const scheduled=(day:string)=>!!old && occurrencesBetween(old.rule.interval
    ?intervalSchedule(old,ctx.getOccurrences?.(old.id)??[]):old,day,day).length>0;
  if(op.kind==='repeat.put'){
    if(!validId('repeat',op.id))return reject('id');
    if(old)return reject('exists');
    if(!folderOk(op.row.folder_id))return reject('folder-missing');
    write('repeat',op.id,makeRepeat(op.id,op.row,null));return result();
  }
  if(op.kind==='occ.put'){
    const key=occurrenceKey(op.id,op.day),prev=get?.('occurrence',key);
    if(!old && !prev)return reject('missing');
    if((!prev || prev.deleted_at) && !scheduled(op.day))return reject('date');
    const {item,...patch}=op.value;
    if(prev?.status==='detached' && !prev.deleted_at && patch.detached_task_id && prev.detached_task_id!==patch.detached_task_id)return reject('exists');
    if(old && (item && !old.checklist.some(i=>i.id===item.id) || patch.done_item_ids?.some(id=>!old.checklist.some(i=>i.id===id))))return reject('shape');
    const existing=prev?.deleted_at?undefined:prev;
    const textMarks=occurrenceTextMarks(existing);
    const writingText=textFields.filter(k=>Object.hasOwn(patch,k));
    for(const field of writingText){
      const prior=existing?existing[field]:field==='memo'?old?.memo:old?.title;
      if(prior===patch[field])continue;
      const saved=textMarks[field];
      if(saved && typeof saved==='object' && !Array.isArray(saved) && typeof saved.s==='number' &&
        saved.s>op.base && saved.d!==mark.d)return reject('exists');
      textMarks[field]={s:mark.s,d:mark.d};
    }
    // 기록 종류 v3: an add lands on what the occurrence holds now (not kept against base); a timer moves only while the stored
    // start is still startedFrom. Every field of a command applies (Codex int-g r2: an add and 여기까지 both); with a newer
    // change elsewhere the add still lands and that change keeps its ending.
    const additive=op.add!==undefined;
    if(Object.hasOwn(op,'startedFrom') && (existing?.started_at??null)!==op.startedFrom)return {result:'kept-other'};
    if(existing && existing.seq>op.base && existing.device_id!==mark.d && !item && existing.at_ms>mark.t){
      if(additive){delete patch.status;delete patch.percent;delete patch.done_on;delete patch.done_kind;}
      else if(!writingText.length)return {result:'kept-other'};
      else if(Object.keys(patch).length>writingText.length)return reject('exists');
    }
    const row:TuOccurrence={...created,repeat_id:op.id,day:op.day,status:'open',percent:0,time:old?.time??null,title_snapshot:old?.title??'',
      done_on:null,done_item_ids:[],detached_task_id:null,memo:old?.memo??null,ext:{},...(prev?.deleted_at?{}:prev),...patch,
      at_ms:mark.t,device_id:mark.d,...update,deleted_at:null};
    row.ext={...row.ext,textMarks};
    const goal=old?.goal??null,progress=op.add!==undefined||['amount','started_at','done_kind'].some(k=>Object.hasOwn(patch,k));
    // The marks of the last command that wrote the ending and the timer (Codex int-g r3): an undo reads them, not the values.
    if(endingKeys.some(k=>Object.hasOwn(patch,k))||item)row.ext={...row.ext,endMark:{s:mark.s,d:mark.d}};
    if(Object.hasOwn(patch,'started_at'))row.ext={...row.ext,startMark:{s:mark.s,d:mark.d}};
    const stops=!!op.startedFrom && patch.started_at===null;
    if(op.add!==undefined)row.amount=addAmount(existing?.amount??null,stops?timerCap(op.add,goal):op.add);
    if(progress && goal && goal.unit!=='%' && !Object.hasOwn(patch,'status')){
      // Counts, time and amounts end on their own at the goal and open again below it; 여기까지 stays (Gemini 3차).
      if(meetsGoal(row.amount,goal)){row.status='done';row.done_kind='full';}
      else if(existing?.status==='done' && existing.done_kind==='partial')row.status='done';
      else if(row.status==='done')row.status='open';
    }
    // Current clients send their local completion day. Seoul is the fallback for older commands.
    if(item)row.done_item_ids=item.done?Array.from(new Set([...row.done_item_ids,item.id])):row.done_item_ids.filter(id=>id!==item.id);
    if(row.status==='done'){row.percent=100;row.done_on=patch.done_on??prev?.done_on??new Date(mark.t+9*3600000).toISOString().slice(0,10);}
    else row.done_on=null;
    if(row.status==='open' && patch.status==='open' && patch.percent===undefined && prev?.status==='done')row.percent=0;
    if(item && old?.checklist.length){
      row.percent=Math.round(100*row.done_item_ids.length/old.checklist.length);
      row.status=row.percent===100?'done':'open';
      row.done_on=row.status==='done'?(patch.done_on??prev?.done_on??new Date(mark.t+9*3600000).toISOString().slice(0,10)):null;
    }
    if(progress||row.done_kind!=null){
      if(row.status!=='done')row.done_kind=null;
      else if(meetsGoal(row.amount,goal)||!row.done_kind)row.done_kind='full';
      // The older screens read percent: 100 when done (above), else the number over the goal, at most 100.
      if(row.status==='open' && goal && goal.unit!=='%' && row.amount!=null)row.percent=goalPercent(row.amount,goal)!;
    }
    if(row.status==='detached' && !row.detached_task_id || row.detached_task_id && row.status!=='detached')return reject('shape');
    const task=row.detached_task_id?ctx.getTask?.(row.detached_task_id):undefined;
    if(row.detached_task_id && (!task || task.deleted_at || task.repeat_from && !same(task.repeat_from,{repeat_id:op.id,day:op.day})))return reject('missing');
    write('occurrence',key,row);
    return {...result(),...(task?{row:{...task,repeat_from:{repeat_id:op.id,day:op.day},...update}}:{})};
  }
  if(!old)return reject('missing');
  if(op.kind==='repeat.restore' && !old.deleted_at || op.kind==='repeat.delete' && old.deleted_at)return {result:'noop'};
  if(guarded(old))return reject('exists');
  const version={...old,...update,groups:{change:mark}};
  if(op.kind==='repeat.restore')write('repeat',op.id,{...version,deleted_at:null,delete_batch:null,folder_id:folderOk(old.folder_id)?old.folder_id:null});
  if(op.kind==='repeat.delete')write('repeat',op.id,{...version,deleted_at:stamp,delete_batch:op.deleteBatch});
  if(op.kind==='repeat.stop'||op.kind==='repeat.split'){
    if(old.deleted_at || op.day<old.start_date)return reject('date');
    if(op.kind==='repeat.stop'){
      if(old.stopped_on && old.stopped_on<=op.day)return {result:'noop'};
      write('repeat',op.id,{...version,stopped_on:op.day});
    }else{
      if(!validId('repeat',op.newId))return reject('id');
      if(get?.('repeat',op.newId))return reject('exists');
      if(op.row.start_date<op.day||!scheduled(op.day) && !(old.rule.interval && get?.('occurrence',occurrenceKey(op.id,op.day))?.deleted_at===null))return reject('date');
      if(!folderOk(op.row.folder_id))return reject('folder-missing');
      write('repeat',op.id,{...version,ends:{kind:'until',date:addDays(op.day,-1)},stopped_on:op.day});
      write('repeat',op.newId,makeRepeat(op.newId,op.row,op.id));
    }
  }
  return result();
}
