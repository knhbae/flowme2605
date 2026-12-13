import { isExtraValues, isOccurrenceOwnValues, isRepeatOwnValues } from './task-extra';
import { isItemMemo } from './item-memo';
import { BLOCK_ID, validBlockSpan } from './time-blocks';
import { isRecordValues } from './record-extra';
import { isAmount, isAmountDelta, isGoal } from './goal';
import { isTuDate, isTuDueDate, weekday } from '../compute/dates';
import { TU_GROUP_FIELDS } from './groups';
import { TU_MEMO_LIMIT, TU_TITLE_LIMIT } from './limits';
import { TU_REASONS, type TuBatch, type TuOp, type TuOpResult } from './ops';
import type { TuAccountMode, TuConflict, TuDayRecord, TuFolder, TuGroup, TuJsonObject, TuRows, TuTask } from './types';

export type { TuBatch, TuCommand, TuOp, TuOpResult } from './ops';
/**
 * The read level of this build, sent as X-FlowMe-TU-Read on every TU request (Codex r2 FIX 1). 2 (12/1): reads
 * own_values.links on tasks, repeats and occurrence overrides, and timeBlocks rows. 3 (12/3, 묶음 v1.4 V0): reads and follows
 * a task's base · due_base · milestone · checks · section (model/task-base.ts) and the repeat rules months · from · calendar
 * (20261204100000). Builds before 12/1 send nothing (0).
 * Raise it with every new row family or own_values key; the server's FLOWME_TU_MIN_READ is raised to it (old apps then
 * wait) before that data may be written (server/read-gate.ts).
 * 4 (12/7, 날짜 미정 일정 보관): reads anchorSeries rows (model/anchor-series.ts).
 */
export const TU_READ_LEVEL = 4;
export const TU_READ_HEADER = 'X-FlowMe-TU-Read';
export type TuFailureReason = 'invalid' | 'origin-denied' | 'signing-config' | 'unauthenticated' | 'not-enabled' | 'epoch-mismatch' | 'unavailable';
export type TuResult<T> = { ok: true; value: T } | { ok: false; reason: TuFailureReason };
export type TuOpenValue = {
  exists: boolean; state: TuAccountMode; epoch: number; seq: number; purgeFloor: number;
  schemaVersion: number; settings: TuJsonObject;
};
export type TuPullValue = {
  state: TuAccountMode; epoch: number; seq: number; next: number; done: boolean; purgeFloor: number;
  rows: TuRows; conflicts: TuConflict[];
};
export type TuApplyValue = {
  epoch: number; seq: number; results: TuOpResult[]; changed: TuRows | null; pullNeeded: boolean; conflicts: TuConflict[];
};
export type TuLookupValue = { results: TuOpResult[] } | null;
export type TuApplyResult = TuResult<TuApplyValue>;
export type TuOpenResult = TuResult<TuOpenValue>;
export type TuPullResult = TuResult<TuPullValue>;
export type TuLookupResult = TuResult<TuLookupValue>;
export type TuRequest<Op = TuOp> = {kind: 'open'} | {kind: 'lookup'; batchId: string} | {kind: 'pull'; cursor: number; max: number}
  | {kind: 'apply'; batch: TuBatch<Op>}
  /** 11/23: a brand-new account starts in the new structure (flowme_tu_start_v1); answers like open. */
  | {kind: 'start'};

type Dict = Record<string, unknown>;
type Check = (x: unknown) => boolean;
type Shape = Record<string, Check>;
const object = (x: unknown): x is Dict => typeof x === 'object' && x !== null && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
function fields(x: unknown, required: Shape, optional: Shape = {}): x is Dict {
  return object(x) && Object.keys(x).every(k => Object.hasOwn(required, k) || Object.hasOwn(optional, k)) &&
    Object.entries(required).every(([k, check]) => Object.hasOwn(x, k) && check(x[k])) &&
    Object.entries(optional).every(([k, check]) => !Object.hasOwn(x, k) || check(x[k]));
}
const oneOf = (...values: readonly string[]): Check => x => typeof x === 'string' && values.includes(x);
const int = (min: number, max = Number.MAX_SAFE_INTEGER): Check => x =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max;
const nat = int(0);
const millis = int(-210_866_803_200_000, 8_640_000_000_000_000);
const bool: Check = x => typeof x === 'boolean';
const nullable = (check: Check): Check => x => x === null || check(x);
const array = (check: Check): Check => x => Array.isArray(x) && x.every(check);
const str = (max: number, min = 0): Check => x => typeof x === 'string' && !/[\0\uD800-\uDFFF]/u.test(x) &&
  x.length <= max * 2 && [...x].length >= min && [...x].length <= max;
const id: Check = x => str(160, 1)(x) && typeof x === 'string' && /\S/.test(x);
export { id as isTuEntityId };
const token = str(160, 1);
const dev = str(64, 1);
const title = (max: number, min = 0): Check => x => str(max, min)(x) && typeof x === 'string' && !/[\r\n]/.test(x);
const order = str(200, 1);
const date = nullable(isTuDate);
const dueWrite = nullable(isTuDueDate);
const time: Check = x => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?$/.test(x);
const stamp: Check = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(x) && Number.isFinite(Date.parse(x));
const unit = oneOf('none', 'day', 'week', 'month', 'year');
const state = oneOf('legacy', 'moved', 'returned');
const percent = int(0, 100);
const json: Check = x => x === null || typeof x === 'string' || typeof x === 'boolean' ||
  typeof x === 'number' && Number.isFinite(x) || Array.isArray(x) && x.every(json) || jsonObject(x);
function jsonObject(x: unknown): boolean { return object(x) && Object.values(x).every(json); }

const whenShape = { do_unit: unit, do_date: date, do_time: nullable(time) };
const groupShapes: Record<TuGroup, Shape> = {
  title: {title: title(TU_TITLE_LIMIT)}, memo: {memo: nullable(str(TU_MEMO_LIMIT))}, when: whenShape,
  done: {status: oneOf('open','done','skipped'), percent, done_on: date},
  due: {due_date: date}, folder: {folder_id: nullable(id)}, order: {sort_key: order},
  notify: {notify_off: bool}, parent: {parent_id: nullable(id), sort_key: order},
  extra: {own_values: isExtraValues},
};
function validWhen(x: Dict): boolean {
  const d = x.do_date ?? null;
  if (x.do_unit === 'none') return d === null && x.do_time == null;
  if (!isTuDate(d) || (x.do_time != null && x.do_unit !== 'day')) return false;
  if (x.do_unit === 'week') return weekday(d) === 1;
  if (x.do_unit === 'month') return d.endsWith('-01');
  if (x.do_unit === 'year') return d.endsWith('-01-01');
  return x.do_unit === 'day';
}
function validGroup(group: unknown, value: unknown): boolean {
  if (typeof group !== 'string' || !Object.hasOwn(groupShapes, group) || !fields(value, groupShapes[group as TuGroup])) return false;
  if (group === 'when') return validWhen(value);
  return group !== 'done' || value.status !== 'done' || value.percent === 100;
}
const opHead = { opId: token, kind: str(24), id, at: millis };
/** A block's slot as a device saw it (block.delete's and a restoring block.put's base). */
const blockSeen:Check=v=>fields(v,{day:isTuDate,start:int(0,1439),minutes:int(5,1440)}) && validBlockSpan(v.start,v.minutes);
const noteHead={...opHead,target:oneOf('task','repeat'),day:isTuDate};
const noteValues:Check=v=>object(v) && Object.keys(v).length>0 && isRecordValues(v);
export const TU_FOLDER_COLORS = ['indigo','teal','green','amber','orange','pink','purple','slate'] as const;
export const TU_FOLDER_ICONS = ['folder','work','home','box','cake','gift','heart','star','book','pencil','fit','plane','cart','wallet','leaf','car','health','music','flag','people'] as const;
const folderProperties = {color:nullable(oneOf(...TU_FOLDER_COLORS)),icon:nullable(oneOf(...TU_FOLDER_ICONS)),
  memo:nullable(str(TU_MEMO_LIMIT)),end_date:date,pinned:bool,closed_on:date};
const folderTitle:Check=v=>title(100,1)(v) && typeof v==='string' && !!v.trim();
const when: Check = x => validGroup('when', x);
const nonempty=(shape:Shape):Check=>v=>fields(v,{},shape) && Object.keys(v).length>0;
const unique=(a:unknown[])=>new Set(a).size===a.length;
// 하위 항목 메모 '모든 회차' (20261202100000): an item may carry memo (1..2000, several lines). Apps before read level 2 refuse it.
const checklist:Check=v=>Array.isArray(v) && v.length<=500 && v.every(i=>fields(i,{id,title:title(TU_TITLE_LIMIT,1)},{memo:isItemMemo})) && unique(v.map(i=>i.id));
const freqDay=int(1,7);
const rule:Check=v=>{
  if(!object(v))return false;
  if(Object.hasOwn(v,'interval')){
    if(!['daily','weekly','monthly'].includes(String(v.freq)) || !int(1,v.freq==='daily'?365:v.freq==='weekly'?52:24)(v.interval))return false;
    if(v.period_only||v.nth||v.freq==='weekly'&&(!Array.isArray(v.weekdays)||v.weekdays.length!==1))return false;
    // 묶음 v1.4 D2 (20261204100000): from:'plan' counts from the planned day; no other spelling, and only with interval.
    if(Object.hasOwn(v,'from')&&v.from!=='plan')return false;
    const {interval:_,from:_from,...base}=v;return rule(base);
  }
  const f={freq:oneOf('daily','weekdays','weekly','monthly','yearly')};
  if(v.freq==='weekly')return fields(v,{...f,period_only:x=>x===true}) || fields(v,{...f,weekdays:x=>Array.isArray(x)&&x.length>0&&x.length<=7&&x.every(freqDay)&&unique(x)});
  if(v.freq==='monthly')return fields(v,{...f,period_only:x=>x===true}) || fields(v,{...f,month_day:int(1,31)}) ||
    fields(v,{...f,nth:x=>fields(x,{week:n=>n===-1||int(1,5)(n),weekday:freqDay})});
  if(v.freq==='yearly'){
    // D6: 음력 매년, month_day 1..30, leap only as true (repeat/lunar.ts).
    if(Object.hasOwn(v,'calendar'))return fields(v,{...f,calendar:oneOf('lunar'),month:int(1,12),month_day:int(1,30)},{leap:x=>x===true});
    // D1: 매년 여러 달, 2..12 months strictly ascending (one spelling per rule), never with month.
    if(Object.hasOwn(v,'months'))return fields(v,{...f,months:x=>Array.isArray(x)&&x.length>=2&&x.length<=12&&x.every(int(1,12))&&
      x.every((m,i)=>i===0||m>x[i-1]),month_day:int(1,31)});
    return fields(v,{...f,month:int(1,12),month_day:int(1,31)});
  }
  return fields(v,f);
};
const ends:Check=v=>fields(v,{kind:oneOf('none')}) || fields(v,{kind:oneOf('until'),date:isTuDate}) ||
  fields(v,{kind:oneOf('count'),count:int(1,1000000)});
const repeatRequired={title:title(TU_TITLE_LIMIT,1),start_date:isTuDate,rule,ends};
const repeatOptional={memo:nullable(str(TU_MEMO_LIMIT)),folder_id:nullable(id),time:nullable(time),checklist,notify_off:bool};
// 기록 종류 v3: optional on drafts and on rows (rows written before have no goal).
// Repeat extras (20261126): optional own_values validated by the same EXTRA_KEYS registry as tasks.
const repeatGoal={goal:nullable(isGoal),own_values:isRepeatOwnValues};
// 날짜 미정 일정 보관 (20261207130000): a series keeps a repeat draft without its days, and when it starts and ends.
const seriesOffset:Check=v=>int(-36500,36500)(v)||fields(v,{months:int(-1200,1200),days:int(-36500,36500)},{first:x=>x===true});
const seriesFields={folder_id:nullable(id),anchor_task_id:nullable(id),anchor_title:title(TU_TITLE_LIMIT,1),start_unit:oneOf('day','week','month','monthday'),
  start_offset:int(-36500,36500),end_count:nullable(int(1,1000000)),until_offset:nullable(seriesOffset),projection_id:nullable(id),origin:json,ext:jsonObject,
  definition:(v:unknown)=>fields(v,{title:title(TU_TITLE_LIMIT,1),rule},{memo:nullable(str(TU_MEMO_LIMIT)),time:nullable(time),checklist,notify_off:bool,...repeatGoal})};
const seriesShape=(v:Dict)=>v.end_count===null||v.until_offset===null;
const repeatDraft:Check=v=>fields(v,repeatRequired,{...repeatOptional,...repeatGoal}) && ((v.ends as Dict).kind!=='until' || String((v.ends as Dict).date)>=String(v.start_date));
const occurrenceFields={status:oneOf('open','done','skipped','detached'),percent,time:nullable(time),title_snapshot:title(TU_TITLE_LIMIT,1),
  done_on:date,done_item_ids:(x:unknown)=>Array.isArray(x)&&x.length<=500&&x.every(id)&&unique(x),detached_task_id:nullable(id),memo:nullable(str(TU_MEMO_LIMIT))};
// 기록 종류 v3: optional on patches and on rows (records and occurrences written before have none).
const progressFields={amount:nullable(isAmount),started_at:nullable(stamp),done_kind:nullable(oneOf('full','partial'))};
// 기록 종류 v3: a timer starts (from null) or stops (to null), never both null or both set.
const timerMove:Check=v=>fields(v,{from:nullable(stamp),to:nullable(stamp)})&&((v as Dict).from===null)!==((v as Dict).to===null);
const memoFields={day:date,body:str(TU_MEMO_LIMIT),folder_id:nullable(id),sort_key:order};
const clock:Check=x=>typeof x==='string'&&/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(x);
const settingsFields={displayName:title(100),notifications:nonempty({morning:bool,morningTime:clock,timed:bool,leadMinutes:int(0,1440),
  evening:bool,eveningTime:clock,quiet:bool,quietFrom:clock,quietTo:clock})};
export function isTuOp(x: unknown): x is TuOp {
  if (!object(x)) return false;
  switch (x.kind) {
    case 'note.put': return fields(x,{...noteHead,expected:nullable(token),values:noteValues});
    case 'note.delete': return fields(x,{...noteHead,expected:nullable(token)});
    case 'note.undo': return fields(x,{...noteHead,undoOf:token});
    case 'repeat.put':return fields(x,{...opHead,row:repeatDraft});
    case 'repeat.split':return fields(x,{...opHead,base:nat,day:isTuDate,newId:id,row:repeatDraft});
    case 'repeat.stop':return fields(x,{...opHead,base:nat,day:isTuDate});
    case 'repeat.delete':case 'memo.delete':return fields(x,{...opHead,base:nat,deleteBatch:token});
    case 'repeat.restore':case 'memo.restore':case 'trash.purge':return fields(x,opHead);
    case 'occ.put':{
      // 기록 종류 v3: add (+1, a stopped timer) may come with an empty value; amount (set) and add (+) never together.
      // Repeat extras (20261126): optional own_values override stored in occurrence.ext.own_values, same EXTRA_KEYS registry.
      const valueShape={...occurrenceFields,...progressFields,item:(v:unknown)=>fields(v,{id,done:bool}),own_values:isOccurrenceOwnValues};
      return fields(x,{...opHead,base:nat,day:isTuDate,value:v=>fields(v,{},valueShape)},{add:isAmountDelta,startedFrom:nullable(stamp)}) &&
        (Object.keys(x.value as object).length>0||Object.hasOwn(x,'add')) && !(Object.hasOwn(x.value as object,'amount')&&Object.hasOwn(x,'add')) &&
        !(Object.hasOwn(x,'startedFrom')&&!Object.hasOwn(x.value as object,'started_at')) &&
        !(Object.hasOwn(x.value as object,'item') && Object.hasOwn(x.value as object,'done_item_ids'));
    }
    case 'memo.put':return fields(x,{...opHead,row:v=>fields(v,{day:date,body:str(TU_MEMO_LIMIT)},{folder_id:nullable(id),sort_key:order})});
    case 'memo.set':return fields(x,{...opHead,base:nat,value:nonempty(memoFields)});
    case 'settings.set':return x.id==='account' && fields(x,{...opHead,base:nat,value:nonempty(settingsFields)});
    case 'series.put':return fields(x,{...opHead,base:nat,row:v=>fields(v,seriesFields)&&seriesShape(v)});
    case 'series.delete':return fields(x,{...opHead,base:nat,deleteBatch:token});
    case 'series.restore':return fields(x,{...opHead,deleteBatch:token});
    case 'stage3.undo':return fields(x,{...opHead,undoOf:token});
    case 'task.put':
      return fields(x, {...opHead, row: row => fields(row, {title: title(TU_TITLE_LIMIT), do_unit: unit, sort_key: order},
        {memo: nullable(str(TU_MEMO_LIMIT)), parent_id: nullable(id), folder_id: nullable(id), do_date: date, do_time: nullable(time), due_date: dueWrite}) && validWhen(row)});
    case 'task.set':
      return fields(x, {...opHead, base: nat, group: g => g !== 'when',
        value: v => x.group === 'due' ? fields(v, {due_date: dueWrite}) : validGroup(x.group, v)});
    case 'task.move':
      return fields(x, {...opHead, base: nat, today: isTuDate, to: when, sort_key: order}, {undoOf: token});
    case 'task.kind': {
      // 일정 줄 2a (model/event.ts): set to event|task (end only with event), or undo with undoOf.
      if (x.action === 'undo') return fields(x, {...opHead, base: nat, action: oneOf('undo'), undoOf: token});
      if (x.to === 'event') return fields(x, {...opHead, base: nat, action: oneOf('set'), to: oneOf('event')}, {end: isTuDate});
      return fields(x, {...opHead, base: nat, action: oneOf('set'), to: oneOf('task')});
    }
    case 'task.ongoing': {
      // '하는 중' 1단계 (model/ongoing.ts): return carries a dated place and its order; undo carries undoOf only.
      const head = {...opHead, base: nat, today: isTuDate, action: oneOf('start','pause','resume','return','undo')};
      if (x.action === 'return') return fields(x, {...head, to: v => when(v) && (v as Dict).do_unit !== 'none', sort_key: order});
      if (x.action === 'undo') return fields(x, {...head, undoOf: token});
      return fields(x, head);
    }
    case 'task.delete':
      return fields(x, {...opHead, base: nat, deleteBatch: token});
    case 'task.restore':
      return fields(x, opHead);
    case 'folder.put':
      return fields(x, {...opHead, row: r => fields(r, {title:folderTitle,sort_key:order},folderProperties)});
    case 'folder.set':
      return fields(x,{...opHead,base:nat,value:v=>fields(v,{}, {...folderProperties,title:folderTitle,sort_key:order}) && Object.keys(v).length>0});
    case 'folder.delete': return fields(x,{...opHead,base:nat,withTasks:bool,deleteBatch:token});
    case 'folder.restore': return fields(x,opHead,{deleteBatch:token});
    case 'record.put':
      // 기록 종류 v3 fields are optional (older devices send percent only); amount and add never together; an undo carries none.
      return fields(x,{...opHead,base:nat,day:isTuDate,percent},{undoOf:token,amount:isAmount,add:isAmountDelta,started:timerMove,end:oneOf('full','partial','open')}) &&
        !(Object.hasOwn(x,'amount')&&Object.hasOwn(x,'add')) &&
        !(Object.hasOwn(x,'undoOf')&&['amount','add','started','end'].some(k=>Object.hasOwn(x,k)));
    case 'conflict.reopen':return fields(x,{...opHead,undoOf:token});
    // 시간 조각 (20261202110000): start is minutes after midnight, the span fits the day; the id is checked by the decision.
    // fix3 (20261208120000): base on a put makes it a restore (the undo of a delete), the slot this device emptied.
    case 'block.put':return fields(x,{...opHead,target:oneOf('task'),targetId:id,day:isTuDate,start:int(0,1439),minutes:int(5,1440)},{base:blockSeen}) &&
      validBlockSpan(x.start,x.minutes);
    // fix1 P0-2 (20261208120000): base, the slot as the device saw it (끝내기's emptying).
    case 'block.delete':return fields(x,opHead,{base:blockSeen});
    case 'conflict.resolve':
      return fields(x, {...opHead, choose: oneOf('kept','other','both')}, {otherDevice: dev,copyId:id}) && (!('copyId' in x) || x.choose==='both');
    default: return false;
  }
}
type IdentifiedOp = Dict & {opId: string};
function isTuBatchEnvelope(x: unknown): x is TuBatch<IdentifiedOp> {
  let count = 0;
  const ids=new Set<string>();
  return fields(x, {schema: oneOf('flowme-tu-batch/1'), epoch: nat, deviceId: dev, batchId: token, cursor: nat,
    commands: v => Array.isArray(v) && v.length > 0 && v.length <= 200 && v.every(cmd => fields(cmd, {
      cmdId: token, ops: ops => Array.isArray(ops) && ops.length > 0 && (count += ops.length) <= 500 && ops.every(op=>{
        if(!object(op) || typeof op.opId !== 'string' || !token(op.opId) || ids.has(op.opId))return false;
        ids.add(op.opId);return true;
      }),
    }))});
}
export function isTuBatch(x: unknown): x is TuBatch {
  return isTuBatchEnvelope(x) && x.commands.every(command => command.ops.every(isTuOp));
}
export function isTuRequestEnvelope(x: unknown): x is TuRequest<IdentifiedOp> {
  if (!object(x)) return false;
  switch (x.kind) {
    case 'open': return fields(x, {kind: oneOf('open')});
    case 'start': return fields(x, {kind: oneOf('start')});
    case 'pull': return fields(x, {kind: oneOf('pull'), cursor: nat, max: int(1, 2000)});
    case 'lookup': return fields(x, {kind: oneOf('lookup'), batchId: token});
    case 'apply': return fields(x, {kind: oneOf('apply'), batch: isTuBatchEnvelope});
    default: return false;
  }
}
export function isTuRequest(x: unknown): x is TuRequest {
  return isTuRequestEnvelope(x) && (x.kind !== 'apply' || isTuBatch(x.batch));
}
const groups: Check = x => object(x) && Object.entries(x).every(([g,m]) =>
  Object.hasOwn(TU_GROUP_FIELDS,g) && fields(m,{s: nat, t: millis, d: dev}));
const baseRow = {seq: nat, created_at: stamp, updated_at: stamp};
const deletable = {...baseRow, deleted_at: nullable(stamp)};
const ordered = {...deletable, id, parent_id: nullable(id), sort_key: order, groups, ext: jsonObject, delete_batch: nullable(token)};
export function isTuTask(x: unknown): x is TuTask {
  return fields(x, {...ordered, ...whenShape, ...groupShapes.done, title: title(TU_TITLE_LIMIT), folder_id: nullable(id),
    memo: nullable(str(TU_MEMO_LIMIT)), due_date: date, wait_since: date, first_date: date, postpone_count: nat, moved_by_hand: bool,
    notify_off: bool, repeat_from: json, origin: json, own_values: json}) && validWhen(x) && (x.status !== 'done' || x.percent === 100);
}
export function isTuFolder(x: unknown): x is TuFolder {
  return fields(x, {...ordered, title: title(100, 1), color: nullable(str(32)), icon: nullable(str(32)), end_date: date,
    pinned: bool, closed_on: date, source: json});
}
const recExt:Check=x=>jsonObject(x) && (!Object.hasOwn(x as Dict,'rec_values') || isRecordValues((x as Dict).rec_values));
export function isTuDayRecord(x: unknown): x is TuDayRecord {
  return fields(x, {...deletable, task_id: id, day: isTuDate, percent: nullable(percent), moved_to: date, moved_unit: nullable(unit),
    late_days: nullable(nat), memo: nullable(str(TU_MEMO_LIMIT)), do_time: nullable(time), done_subtask_ids: json,
    source: oneOf('user', 'migration'), ext: recExt, at_ms: nullable(millis), device_id: nullable(dev)}, progressFields);
}
export function isTuConflict(x: unknown): x is TuConflict {
  if (!object(x)) return false;
  return fields(x, {...baseRow, id, entity: oneOf('task','folder'), entity_id: id, grp: oneOf('title','memo','when'),
    kept: v => validGroup(x.grp, v), other: array(o => fields(o, {d: dev, t: millis, v: v => validGroup(x.grp, v)})),
    ext: jsonObject, resolved_at: nullable(stamp), resolution: nullable(oneOf('kept','other','both')), resolved_by: nullable(dev)});
}
const dynamicGroups:Check=x=>object(x)&&Object.values(x).every(m=>fields(m,{s:nat,t:millis,d:dev}));
const entity={...deletable,id,groups:dynamicGroups,ext:jsonObject,origin:json,delete_batch:nullable(token)};
const rowNames=['tasks','folders','dayRecords','repeats','occurrences','dayMemos','preferences','recordNotes','timeBlocks','anchorSeries'] as const;
function knownRows(x:Dict):Dict{return Object.fromEntries(rowNames.filter(k=>Object.hasOwn(x,k)).map(k=>[k,x[k]]));}
const occExt:Check=x=>recExt(x) && (!Object.hasOwn(x as Dict,'own_values') || isOccurrenceOwnValues((x as Dict).own_values));
const rows:Check=x=>object(x) && fields(knownRows(x),{tasks:array(isTuTask),folders:array(isTuFolder),dayRecords:array(isTuDayRecord)},{
  repeats:array(r=>fields(r,{...entity,...repeatRequired,...repeatOptional,prev_repeat_id:nullable(id),stopped_on:date},repeatGoal)),
  occurrences:array(r=>fields(r,{...deletable,...occurrenceFields,repeat_id:id,day:isTuDate,at_ms:millis,device_id:dev,ext:occExt},progressFields)),
  recordNotes:array(r=>fields(r,{...deletable,target_type:noteHead.target,target_id:id,day:isTuDate,version:nullable(token),
    fields:v=>object(v)&&isRecordValues(v),at_ms:millis,device_id:dev}) && (r.deleted_at!==null)===(Object.keys(r.fields as object).length===0)),
  timeBlocks:array(r=>fields(r,{...deletable,id,target_type:oneOf('task','repeat'),target_id:id,day:isTuDate,start_min:int(0,1439),
    minutes:int(5,1440),at_ms:millis,device_id:dev}) && validBlockSpan(r.start_min,r.minutes) && BLOCK_ID.test(String(r.id))),
  anchorSeries:array(r=>fields(r,{...deletable,...seriesFields,id,at_ms:millis,device_id:dev,delete_batch:nullable(token)})&&seriesShape(r)),
  dayMemos:array(r=>fields(r,{...entity,...memoFields})),preferences:array(r=>fields(r,{id:oneOf('account'),settings:jsonObject,seq:nat,updated_at:stamp}))});
export function isTuRows(value:unknown):value is TuRows{return rows(value);}
const conflicts = array(x => isTuConflict(x) && x.resolved_at === null);
const results = array(r => fields(r, {opId: token, result: oneOf('applied','noop','conflict','kept-other','revived','rejected')},
  {reason: nullable(oneOf(...TU_REASONS)), conflictId: id}) && (r.result === 'rejected' ? r.reason != null : r.reason == null));
function envelope(x: unknown, value: Check): boolean {
  return fields(x, {ok: v => v === true, value}) || fields(x, {ok: v => v === false,
    reason: oneOf('invalid','origin-denied','signing-config','unauthenticated','not-enabled','epoch-mismatch','unavailable')});
}
export function isTuOpenResult(x: unknown): x is TuOpenResult {
  return envelope(x, v => fields(v, {exists: bool, state, epoch: nat, seq: nat, purgeFloor: nat, schemaVersion: int(1), settings: jsonObject}));
}
export function isTuPullResult(x: unknown): x is TuPullResult {
  return envelope(x, v => fields(v, {state, epoch: int(1), seq: nat, next: nat, done: bool, purgeFloor: nat, rows, conflicts}) &&
    Number(v.next) <= Number(v.seq) && v.done === (v.next === v.seq));
}
export function isTuApplyResult(x: unknown): x is TuApplyResult {
  return envelope(x, v => fields(v, {epoch: int(1), seq: nat, results, changed: nullable(rows), pullNeeded: bool, conflicts}) &&
    v.pullNeeded === (v.changed === null));
}
export function isTuLookupResult(x: unknown): x is TuLookupResult {
  return envelope(x, v => v === null || fields(v, {results}));
}

/** Only known, checked row families leave the server adapter. Future generators remain private until supported. */
export function knownTuReply(reply:unknown):unknown{
  if(!object(reply)||reply.ok!==true||!object(reply.value))return reply;
  const value=reply.value;
  for(const key of ['rows','changed'])if(object(value[key]))return {...reply,value:{...value,[key]:knownRows(value[key])}};
  return reply;
}
