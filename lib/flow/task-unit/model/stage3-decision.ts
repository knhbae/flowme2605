import { addDays } from '../compute/dates';
import { intervalSchedule,occurrencesBetween } from '../repeat/engine';
import type { TuDecision,TuDecisionContext } from './conflict';
import type { S3Change,S3Effect,S3Kind,S3Row,Stage3Op,Stage3Tables,TuDayMemo,TuOccurrence,TuPreferenceRow,TuRepeat,TuRepeatDraft } from './stage3';
import { noteKey, occurrenceKey, type NoteOp, type RecordNote } from './stage3';
import { noteFields, isValidRecordValues, sameRecordValues } from './record-extra';
import { addAmount, goalPercent, meetsGoal, sameValue, timerCap } from './goal';
import type { TuJsonObject,TuMark } from './types';
import { occurrenceRecordChanged, recordVersion, rowVersion, withVersion, withoutVersion } from './version';
import { isTimeBlockOp, timeBlockDecision, type TuTimeBlock } from './time-blocks';
import { isSeriesOp, seriesOps } from './anchor-series';
import { seoulDay, stopFrom } from '../repeat/stop-day';

/**
 * A receipt entry (기록 종류 v3, Neon review of 17819716 P2-2): a round keeps only the before values of the fields its command
 * changed, the round's version before it (ver) and the seq it left (after) — never the whole row, whose memo can be 20,000
 * characters. Other rows keep before and after as they were.
 */
function effectEntry(kind:S3Kind,key:string,before:S3Row|null,after:S3Row):S3Effect['entries'][number]{
  if(kind!=='occurrence')return {kind,key,before,after};
  if(!before)return {kind,key,before:null,after:{seq:after.seq}};
  const changed=Object.keys({...before,...after}).filter(k=>k!=='seq'&&k!=='updated_at'&&k!=='created_at'&&
    !sameValue(Reflect.get(before,k)??null,Reflect.get(after,k)??null));
  return {kind,key,before:Object.fromEntries(changed.map(k=>[k,Reflect.get(before,k)??null])),ver:rowVersion(before as TuOccurrence),after:{seq:after.seq}};
}

export type Stage3Context={
  getS3?:<K extends S3Kind>(kind:K,key:string)=>Stage3Tables[K]|undefined;
  getOccurrences?:(repeatId:string)=>Iterable<TuOccurrence>;
  getS3Effect?:(op:string)=>{effect:S3Effect;undone?:boolean}|undefined;
  /** 시간 조각: every block (live or deleted) of one task, for the 4-a-day limit. */
  getTimeBlocks?:(targetId:string)=>Iterable<TuTimeBlock>;
  /** 날짜 미정 일정 보관: a repeat holds a live round row, record note or time block (model/anchor-series-ops). */
  hasRepeatRecords?:(repeatId:string)=>boolean;
  /** 날짜 미정 일정 보관 규칙 12: the account's active rules (model/anchor-series-ops activeRuleCount); the server only. */
  activeRuleCount?:()=>number;
  /** 날짜 미정 일정 보관 (Codex r1 FIX 7): rounds done or skipped on these repeats; the server only. */
  seriesDone?:(repeatIds:readonly string[])=>number;
};
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const validId=(prefix:string,id:string)=>new RegExp('^'+prefix+'-'+uuid+'$').test(id);
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const systemKeys=new Set(['seq','created_at','updated_at','at_ms','device_id','groups']);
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
const textFields=['title_snapshot','memo','time'] as const;
function normOccTime(v:string|null|undefined):string|null{
  if(v==null)return null;
  const [h,m,raw='00']=v.split(':');
  const [s,fraction='']=raw.split('.');
  const decimal=fraction.replace(/0+$/,'');
  return h+':'+m+':'+s+(decimal?'.'+decimal:'');
}
/**
 * 시각 알림 r4 원칙 1 (총괄 안 B, 12/7): a field mark this dispatcher wrote (v:2; the 02 SQL writes the same) is trusted with its
 * writer, so a device's own earlier write is never a conflict for it. Any other mark (rows from before 02, marks made up for
 * an older row) is "unknown": only its version counts, whoever wrote it. A field with no mark reads the round's pin {s}: the
 * seq the round had when this dispatcher first wrote it (0 for a round it made), so later writes see the same version.
 * Settings keys follow the same rule (settingsMarkKey).
 */
export const TRUSTED_MARK=2;
type FieldMark={s:number;d?:string;v?:number};
const asMark=(m:unknown):FieldMark|undefined=>m && typeof m==='object' && !Array.isArray(m) && typeof (m as FieldMark).s==='number'?m as FieldMark:undefined;
function staleMark(marks:TuJsonObject,field:string,pin:string,base:number,mark:TuMark):boolean{
  const m=asMark(marks[field])??asMark(marks[pin]);
  return !!m && m.s>base && (m.v!==TRUSTED_MARK || m.d!==mark.d);
}
const newMark=(mark:TuMark)=>({s:mark.s,d:mark.d,v:TRUSTED_MARK});
function occurrenceTextMarks(prev:TuOccurrence|undefined):TuJsonObject{
  const saved=prev?.ext.textMarks;
  const marks:TuJsonObject=saved && typeof saved==='object' && !Array.isArray(saved)?{...saved}:{};
  if(!asMark(marks.pin))marks.pin={s:prev?prev.seq:0};
  return marks;
}
/** The round's record (status, percent, number, timer, ending, checked items) is stale for this write: newer than base and,
 * with a trusted record mark, by another device and made later (기록 종류 v3, kept); with none, newer is enough. */
function recordStale(existing:TuOccurrence,marks:TuJsonObject,base:number,mark:TuMark):boolean{
  if(recordVersion(existing)<=base)return false;
  const m=asMark(marks.record);
  return !m || m.v!==TRUSTED_MARK || existing.device_id!==mark.d && existing.at_ms>mark.t;
}
/** Where a settings key keeps its mark in the account settings ('~displayName', '~notifications.morning'; '~pin' the pin). */
export const settingsMarkKey=(path:string)=>'~'+path;
function noteDecision(op: NoteOp, mark: TuMark, stamp: string, ctx: TuDecisionContext): TuDecision {
  const key = noteKey(op.target, op.id, op.day);
  const prior = ctx.getS3?.('recordNote', key);
  const repeat = op.target === 'repeat' ? ctx.getS3?.('repeat', op.id) : undefined;
  const parent = op.target === 'task' ? ctx.getTask?.(op.id) : repeat;
  if (!parent || parent.deleted_at) return {result:'rejected',reason:'missing'};
  const legacy = op.target === 'task' ? ctx.getRecord?.(op.id, op.day) : ctx.getS3?.('occurrence', occurrenceKey(op.id, op.day));
  if (repeat && (!legacy || legacy.deleted_at)) {
    const series = repeat.rule.interval ? intervalSchedule(repeat, ctx.getOccurrences?.(repeat.id) ?? []) : repeat;
    if (!occurrencesBetween(series, op.day, op.day).length) return {result:'rejected',reason:'date'};
  }
  const fields = noteFields(prior, legacy?.deleted_at ? undefined : legacy?.ext);
  const before: RecordNote = prior ?? {target_type:op.target,target_id:op.id,day:op.day,fields,version:null,
    at_ms:mark.t,device_id:mark.d,seq:0,created_at:stamp,updated_at:stamp,deleted_at:Object.keys(fields).length ? null : stamp};
  let values: RecordNote['fields'], version: string | null;
  if (op.kind === 'note.undo') {
    const receipt = ctx.getS3Effect?.(op.undoOf);
    const entry = receipt?.effect.entries[0];
    if (!entry || receipt?.undone || receipt?.effect.device !== mark.d || entry.kind !== 'recordNote' || entry.key !== key)
      return {result:'rejected',reason:'undo-missing'};
    if (prior?.version !== op.undoOf) return {result:'kept-other'};
    const previous = entry.before as RecordNote;
    values = previous.fields;
    version = previous.version;
  } else {
    if (op.expected !== before.version) return {result:'kept-other'};
    values = op.kind === 'note.put' ? op.values : {};
    if (!isValidRecordValues(values,{allowNull:false}) || op.kind === 'note.put' && !Object.keys(values).length)
      return {result:'rejected',reason:'shape'};
    if (sameRecordValues(values,fields)) return {result:'noop'};
    version = op.opId;
  }
  const row: RecordNote = {...before,fields:values,version,seq:mark.s,at_ms:mark.t,device_id:mark.d,
    updated_at:stamp,deleted_at:Object.keys(values).length ? null : stamp};
  const change = {kind:'recordNote' as const,key,row};
  return {result:'applied',s3:[change],...(op.kind === 'note.undo' ? {undoneS3:op.undoOf} :
    {s3Effect:{id:op.id,device:mark.d,entries:[{kind:change.kind,key,before,after:{seq:mark.s}}]}})};
}
export function stage3Decision(op:Stage3Op,mark:TuMark,stamp:string,ctx:TuDecisionContext):TuDecision{
  if (op.kind==='note.put' || op.kind==='note.delete' || op.kind==='note.undo') return noteDecision(op,mark,stamp,ctx);
  if (isTimeBlockOp(op)) return timeBlockDecision(op,mark,stamp,ctx);
  if (isSeriesOp(op)) return seriesOps()?.decide(op,mark,stamp,ctx) ?? {result:'noop'};
  const get=ctx.getS3,changes:S3Change[]=[];
  const write=<K extends S3Kind>(kind:K,key:string,row:Stage3Tables[K])=>changes.push({kind,key,row});
  const result=():TuDecision=>({result:'applied',s3:changes,s3Effect:{id:op.id,device:mark.d,entries:changes.map(c=>
    effectEntry(c.kind,c.key,get?.(c.kind,c.key)??null,c.row))}});
  const update={seq:mark.s,updated_at:stamp},created={...update,created_at:stamp,deleted_at:null};
  const entity={...created,origin:null,ext:{},delete_batch:null,groups:{change:mark}};
  const reject=(reason:'missing'|'exists'|'date'|'id'|'folder-missing'|'shape'|'undo-missing'|'limit'):TuDecision=>({result:'rejected',reason});
  const folderOk=(id:string|null|undefined)=>!id||ctx.getFolder?.(id)?.deleted_at===null;
  const guarded=(row:TuRepeat|TuDayMemo)=>'base' in op && row.seq>op.base && row.groups.change?.d!==mark.d;
  const makeRepeat=(id:string,r:TuRepeatDraft,prev:string|null):TuRepeat=>({...entity,id,folder_id:null,memo:null,time:null,notify_off:false,checklist:[],
    ...r,own_values:r.own_values?{...r.own_values}:{},prev_repeat_id:prev,stopped_on:null});
  if(op.kind==='trash.purge')return op.id==='account'?{result:'applied'}:reject('id');
  if(op.kind==='stage3.undo'){
    const saved=ctx.getS3Effect?.(op.undoOf);
    if(!saved||saved.undone||saved.effect.device!==mark.d||saved.effect.id!==op.id)return reject('undo-missing');
    for(const e of saved.effect.entries){
      if(e.kind==='recordNote')return reject('undo-missing');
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
        // 기록 종류 v3 (Codex int-g r4, 총괄 11/25; Neon review of 17819716): an undo runs only while nobody has written the round
        // since the command — its version (seq, or the version an undo put back) is still the one the command left — and then
        // puts back every field the command changed, its writer (at_ms, device_id) included, and the version the round had, so
        // the command before it can be undone next; a round the command made goes. Otherwise nothing changes (kept-other).
        // Receipts from before Neon's review keep whole rows; they read the same way. The device's own store applies it and the
        // server's answer settles it.
        // Codex r5b (r6): the round's repeat is part of its record — an edit or split of the repeat since skips the undo too.
        const cur=current as TuOccurrence,before=e.before as Partial<TuOccurrence>|null,repeat=get?.('repeat',cur.repeat_id);
        if(!ctx.optimistic && (rowVersion(cur)!==e.after.seq || !!repeat && repeat.seq>e.after.seq))return {result:'kept-other'};
        if(!before){write('occurrence',e.key,{...cur,deleted_at:stamp,...update,ext:withVersion(cur.ext,0,mark.s)});continue;}
        const back={...cur,...before,...update} as TuOccurrence;
        back.ext=withVersion(before.ext??cur.ext,e.ver??rowVersion(before as TuOccurrence),mark.s);
        write('occurrence',e.key,back);continue;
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
    const settings:TuJsonObject={...old,...op.value,...(op.value.notifications?{notifications:{...nested,...op.value.notifications}}:{})};
    if(same(old,settings))return {result:'noop'};
    // r4 원칙 1 (Codex r3 새 위험 1): each key the command changes is judged by its own mark (trusted with its writer, or
    // unknown: version only); one stale key keeps the whole command out (kept-other). Marks sit beside the values (02 too).
    const changedNotes=Object.keys(op.value.notifications??{}).filter(k=>!same((nested??{})[k],(settings.notifications as TuJsonObject)[k]));
    const paths=[...(Object.hasOwn(op.value,'displayName') && !same(old.displayName,settings.displayName)?['displayName']:[]),
      ...changedNotes.map(k=>'notifications.'+k)];
    const pin=settingsMarkKey('pin');
    if(!asMark(old[pin]))settings[pin]={s:prior?.seq??0};
    if(paths.some(p=>staleMark(settings,settingsMarkKey(p),pin,op.base,mark)))return {result:'kept-other'};
    for(const p of paths)settings[settingsMarkKey(p)]=newMark(mark);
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
    // r5 원칙 6: v1 has no per-round mute; occ.put carries no notify_off (wire.ts refuses it as a shape error first).
    if((!prev || prev.deleted_at) && !scheduled(op.day))return reject('date');
    const {item,own_values:occOwnValues,...patch}=op.value;
    const hasOwnValues=Object.hasOwn(op.value,'own_values');
    if(prev?.status==='detached' && !prev.deleted_at && patch.detached_task_id && prev.detached_task_id!==patch.detached_task_id)return reject('exists');
    if(old && (item && !old.checklist.some(i=>i.id===item.id) || patch.done_item_ids?.some(id=>!old.checklist.some(i=>i.id===id))))return reject('shape');
    const existing=prev?.deleted_at?undefined:prev;
    const textMarks=occurrenceTextMarks(existing);
    // r4 원칙 1: each changed field against its own mark (trusted, unknown or the round's pin); a stale one is refused and
    // held (exists), so the device keeps what it typed.
    const changing=(field:string)=>{
      if(staleMark(textMarks,field,'pin',op.base,mark))return false;
      textMarks[field]=newMark(mark);return true;
    };
    const writingText=textFields.filter(k=>Object.hasOwn(patch,k));
    for(const field of writingText){
      const prior=existing?existing[field]:field==='memo'?old?.memo:field==='time'?old?.time:old?.title;
      const unchanged=field==='time'?normOccTime(prior as string|null|undefined)===normOccTime(patch.time):prior===patch[field];
      if(!unchanged && !changing(field))return reject('exists');
    }
    if(hasOwnValues){
      const priorOv=existing?.ext.own_values && typeof existing.ext.own_values==='object' && !Array.isArray(existing.ext.own_values)?existing.ext.own_values:{};
      const nextOv=occOwnValues && Object.keys(occOwnValues).length>0?occOwnValues:{};
      if(!sameValue(priorOv,nextOv) && !changing('own_values'))return reject('exists');
    }
    // 기록 종류 v3: an add lands on what the occurrence holds now (not kept against base); a timer moves only while the stored
    // start is still startedFrom. Every field of a command applies (Codex int-g r2: an add and 여기까지 both); with a newer
    // change elsewhere the add still lands and that change keeps its ending.
    const additive=op.add!==undefined;
    if(Object.hasOwn(op,'startedFrom') && (existing?.started_at??null)!==op.startedFrom)return {result:'kept-other'};
    // A start sent without startedFrom (older screens) lands only while no timer runs (Codex r6d P1-5): never over another's.
    if(!Object.hasOwn(op,'startedFrom') && Object.hasOwn(patch,'started_at') && patch.started_at!=null && (existing?.started_at??null)!==null)return {result:'kept-other'};
    // The round's record version (r9, Neon r6e P2-2): a memo or another non-record write does not make a number stale.
    const nonRecordCount=writingText.length+Number(hasOwnValues);
    if(existing && !item && recordStale(existing,textMarks,op.base,mark)){
      if(additive){delete patch.status;delete patch.percent;delete patch.done_on;delete patch.done_kind;}
      else if(!nonRecordCount)return {result:'kept-other'};
      else if(Object.keys(patch).length>writingText.length)return reject('exists');
    }
    const row:TuOccurrence={...created,repeat_id:op.id,day:op.day,status:'open',percent:0,time:old?.time??null,title_snapshot:old?.title??'',
      done_on:null,done_item_ids:[],detached_task_id:null,memo:old?.memo??null,ext:{},...(prev?.deleted_at?{}:prev),...patch,
      at_ms:mark.t,device_id:mark.d,...update,deleted_at:null};
    // 시각 알림 r3 규칙 1 (Codex r2 P0-1, 추가 1; 02 does the same): a write that does not change a field never moves that
    // field's stamp. Text fields (title, memo, time) and 이번만 values each have their mark above; the record's writer and
    // time (read by the stale check with recVer) move only when a record field changes, as recVer does. So a memo never
    // makes this device the record's writer, and a stale number cannot land after it.
    // r4 원칙 1: a record this dispatcher writes (or a round it makes) gets the trusted record mark; until then the round's
    // writer and time are not trusted (an older memo write may have moved them) and only the version counts.
    const stampRecord=(r:TuOccurrence)=>{
      if(occurrenceRecordChanged(existing,r) || !existing)textMarks.record=newMark(mark);
      if(occurrenceRecordChanged(existing,r))return;
      if(existing){r.at_ms=existing.at_ms;r.device_id=existing.device_id;}
      else r.at_ms=0;
    };
    const nextExt:TuJsonObject={...withoutVersion(row.ext),textMarks};
    if(hasOwnValues){
      if(occOwnValues && Object.keys(occOwnValues).length>0)nextExt.own_values={...occOwnValues} as TuJsonObject;
      else delete nextExt.own_values;
    }
    row.ext=nextExt;
    // A timer alone never changes how a round ended or its percent (Codex r5b, 총괄 11/25); a number or an ending does.
    const goal=old?.goal??null,progress=op.add!==undefined||['amount','done_kind'].some(k=>Object.hasOwn(patch,k));
    const stops=!!op.startedFrom && patch.started_at===null;
    if(op.add!==undefined)row.amount=addAmount(existing?.amount??null,stops?timerCap(op.add,goal):op.add);
    if(progress && goal && goal.unit!=='%' && !Object.hasOwn(patch,'status') && row.amount!=null){
      // Counts, time and amounts end on their own at the goal and open again below it; 여기까지 stays (Gemini 3차).
      if(meetsGoal(row.amount,goal)){row.status='done';row.done_kind='full';}
      // A timer start or stop never reopens it (Neon audit P1-5, 총괄 11/25); a number reaching the goal still ends it.
      else if(existing?.status==='done' && (existing.done_kind==='partial'||Object.hasOwn(patch,'started_at')))row.status='done';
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
    if(progress||Object.hasOwn(patch,'status')||!!item||Object.hasOwn(patch,'done_item_ids')){
      if(row.status!=='done')row.done_kind=null;
      else if(meetsGoal(row.amount,goal)||!row.done_kind)row.done_kind='full';
    }
    // The older screens read percent: 100 when done (above), else the number over the goal, at most 100 — whatever the
    // command sent, so a percent sent with a timer (older screens) does not stick.
    if(row.status==='open' && goal && goal.unit!=='%' && row.amount!=null && !item && !Object.hasOwn(patch,'done_item_ids'))row.percent=goalPercent(row.amount,goal)!;
    if(row.status==='detached' && !row.detached_task_id || row.detached_task_id && row.status!=='detached')return reject('shape');
    const task=row.detached_task_id?ctx.getTask?.(row.detached_task_id):undefined;
    if(row.detached_task_id && (!task || task.deleted_at || task.repeat_from && !same(task.repeat_from,{repeat_id:op.id,day:op.day})))return reject('missing');
    stampRecord(row);
    write('occurrence',key,row);
    return {...result(),...(task?{row:{...task,repeat_from:{repeat_id:op.id,day:op.day},...update}}:{})};
  }
  if(!old)return reject('missing');
  if(op.kind==='repeat.restore' && !old.deleted_at || op.kind==='repeat.delete' && old.deleted_at)return {result:'noop'};
  if(guarded(old))return reject('exists');
  const version={...old,...update,groups:{change:mark}};
  if(op.kind==='repeat.restore')write('repeat',op.id,{...version,deleted_at:null,delete_batch:null,folder_id:folderOk(old.folder_id)?old.folder_id:null});
  // 반복을 지울지 멈출지 (12/8): decided with what the repeat holds when the delete is applied, not with what the sending
  // device read. One holding a record (a live round row, record note or time block, any day, any device) is stopped from
  // the command's day (Seoul; its start at the latest), never trashed, so no record goes with it; the receipt says so
  // (stopped). Every app's delete reads so, an older one's too. SQL: tu_apply_internal_v1 (20261208150000); repeat/stop-day.
  if(op.kind==='repeat.delete' && ctx.hasRepeatRecords?.(op.id)){
    const day=stopFrom(old.start_date,seoulDay(mark.t));
    if(old.stopped_on && old.stopped_on<=day)return {result:'noop'};
    write('repeat',op.id,{...version,stopped_on:day});
    const done=result();
    return {...done,s3Effect:{...done.s3Effect!,stopped:day}};
  }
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
      const nextOwnValues=Object.hasOwn(op.row,'own_values')
        ?(op.row.own_values?{...op.row.own_values}:{})
        :(old.own_values?{...old.own_values}:{});
      write('repeat',op.newId,{...makeRepeat(op.newId,op.row,op.id),own_values:nextOwnValues});
    }
  }
  return result();
}
