import { notificationDefaults,notificationPreferences } from '../compute/notification-plan';
import type { TuJson, TuJsonObject, TuMark } from './types';

export type TuRepeatRule = {
  freq:'daily'|'weekdays'|'weekly'|'monthly'|'yearly'; interval?:number; weekdays?:number[]; month_day?:number;
  nth?:{week:number;weekday:number}; month?:number; period_only?:boolean;
  /** 묶음 v1.4 D1 (20261204100000): yearly on several months, 2..12 ascending (매년 3·6·9·12월 1일); never with `month`. */
  months?:number[];
  /** D2: with `interval` only, count from the planned day (정해진 날부터). Absent = from the day it was finished. */
  from?:'plan';
  /** D6: a lunar yearly rule {calendar:'lunar', month, month_day 1..30, leap?:true} (repeat/lunar.ts). */
  calendar?:'lunar'; leap?:true;
};
export type TuRepeatEnd = {kind:'none'}|{kind:'until';date:string}|{kind:'count';count:number};
export type TuRepeatDraft={
  title:string; memo?:string|null; folder_id?:string|null; time?:string|null;
  /** memo: the item's '모든 회차' memo (20261202100000, model/item-memo.ts); absent on older rows. */
  checklist?:{id:string;title:string;memo?:string}[];rule:TuRepeatRule;start_date:string;ends:TuRepeatEnd;notify_off?:boolean;
  /** 기록 종류 v3: the goal of each occurrence (하루 8잔, 이번 주 3회, 한 번 30분); null or absent is a check. tu_repeats_v1.goal. */
  goal?:import('./goal').TuGoal|null;
  /** Repeat extras (장소 · 비용 · 준비물 · 걸리는 시간, EXTRA_KEYS in task-extra.ts) and 링크 (task-links.ts). tu_repeats_v1.own_values. */
  own_values?:import('./task-extra').TuOwnValues;
};
type Version={seq:number;created_at:string;updated_at:string;deleted_at:string|null};
type Entity=Version & {id:string;ext:TuJsonObject;delete_batch:string|null;origin:TuJson;groups:Record<string,TuMark>};
export type TuRepeat=Entity & Required<Omit<TuRepeatDraft,'goal'|'own_values'>> & {stopped_on:string|null;prev_repeat_id:string|null;
  /** 기록 종류 v3: absent or null on rows written before (tu_repeats_v1.goal is nullable). */
  goal?:import('./goal').TuGoal|null;
  /** Repeat extras (tu_repeats_v1.own_values, default {}); absent on rows written before or when empty (quieted). */
  own_values?:import('./task-extra').TuOwnValues};
export type TuOccurrence=Version & {repeat_id:string;day:string;status:'open'|'done'|'skipped'|'detached';percent:number;
  time:string|null;done_on:string|null;title_snapshot:string;done_item_ids:string[];detached_task_id:string|null;memo:string|null;
  ext:TuJsonObject;at_ms:number;device_id:string;
  /** 기록 종류 v3: this occurrence's recorded number, a running timer's start, how it ended. Absent or null on older rows. */
  amount?:number|null;started_at?:string|null;done_kind?:import('./goal').TuDoneKind|null};
export type TuDayMemoDraft={day:string|null;body:string;folder_id?:string|null;sort_key?:string};
export type TuDayMemo=Entity & Required<TuDayMemoDraft>;
export type TuNotifications={morning:boolean;morningTime:string;timed:boolean;leadMinutes:number;evening:boolean;
  eveningTime:string;quiet:boolean;quietFrom:string;quietTo:string};
export type TuPreferences={displayName:string;notifications:TuNotifications};
export type TuSettingsPatch={displayName?:string;notifications?:Partial<TuNotifications>};
export const defaultPreferences:TuPreferences={displayName:'',notifications:notificationDefaults};
export type TuPreferenceRow={id:'account';settings:TuJsonObject;seq:number;updated_at:string};
export function preferences(view?:TuPreferenceRow):TuPreferences{
  const data=view?.settings;
  return {displayName:typeof data?.displayName==='string'?data.displayName:'',
    notifications:notificationPreferences(data?.notifications)};
}
export type OccPatch=Partial<Pick<TuOccurrence,'status'|'percent'|'time'|'done_on'|'title_snapshot'|'done_item_ids'|'detached_task_id'|'memo'|'amount'|'started_at'|'done_kind'>> &
  {item?:{id:string;done:boolean};own_values?:import('./task-extra').TuOwnValues|null};
/**
 * occ.put, 기록 종류 v3 (20261124140000). value.amount sets the number (kept against base like the other fields);
 * add (+1, +10분, a stopped timer) is added to whatever the occurrence holds when it lands, so two devices both count and a
 * resent op (same opId) counts once. Every field of the op applies (Codex int-g r2): an add with value.status · done_kind
 * (여기까지) stores both; with a newer change elsewhere the add still lands and that change keeps its ending. An undo puts back
 * only what the op changed, field by field, and takes off only its own change to the number (Codex int-g P1·r2). A stopped
 * timer adds at most 12 hours (720분 · 12시간). startedFrom: value.started_at is written only while the stored started_at is still this
 * (a timer stopped on two devices records once). The server writes percent from amount and the repeat's goal (at most 100).
 */
export type OccProgress={add?:number;startedFrom?:string|null};
type Command<K extends string,V=unknown>={kind:K;opId:string;id:string;at:number} & V;
export type NoteTarget = 'task' | 'repeat';
export type RecordNote = Version & {
  target_type: NoteTarget; target_id: string; day: string; fields: import('./record-extra').TuRecordValues;
  version: string | null; device_id: string; at_ms: number;
};
type NoteHead = { target: NoteTarget; day: string };
export type NoteOp = Command<'note.put', NoteHead & { expected: string | null; values: RecordNote['fields'] }>
  | Command<'note.delete', NoteHead & { expected: string | null }>
  | Command<'note.undo', NoteHead & { undoOf: string }>;
export const noteKey = (target: NoteTarget, id: string, day: string) => target + '|' + id + '|' + day;
export type Stage3Op=NoteOp|Command<'repeat.put',{row:TuRepeatDraft}>|Command<'repeat.split',{base:number;day:string;newId:string;row:TuRepeatDraft}>|
  Command<'repeat.stop',{base:number;day:string}>|Command<'repeat.delete',{base:number;deleteBatch:string}>|Command<'repeat.restore'>|
  Command<'occ.put',{base:number;day:string;value:OccPatch}&OccProgress>|Command<'memo.put',{row:TuDayMemoDraft}>|
  Command<'memo.set',{base:number;value:Partial<TuDayMemoDraft>}>|Command<'memo.delete',{base:number;deleteBatch:string}>|Command<'memo.restore'>|
  Command<'settings.set',{base:number;value:TuSettingsPatch}>|Command<'stage3.undo',{undoOf:string}>|Command<'trash.purge'>|
  import('./time-blocks').TuTimeBlockOp|import('./anchor-series').TuSeriesOp;
export type Stage3Tables={recordNote:RecordNote;repeat:TuRepeat;occurrence:TuOccurrence;dayMemo:TuDayMemo;preferences:TuPreferenceRow;
  /** 시간 조각 (tu_time_blocks_v1), keyed by block id. */
  timeBlock:import('./time-blocks').TuTimeBlock;
  /** 날짜 미정 일정 보관 (tu_anchor_series_v1), keyed by series id. */
  anchorSeries:import('./anchor-series').TuAnchorSeries};
export type S3Kind=keyof Stage3Tables;
export type S3Row=Stage3Tables[S3Kind];
export type S3Change={kind:S3Kind;key:string;row:S3Row};
/** A round's entry (Neon review of 17819716) keeps before as the changed fields only, ver, and after as {seq}. */
export type S3Effect={id:string;device:string;entries:{kind:S3Kind;key:string;before:S3Row|Partial<TuOccurrence>|null;after:S3Row|{seq:number};ver?:number}[];
  /** 12/8: a repeat.delete the server stopped instead (the repeat held a record), from this day (model/stage3-decision). */
  stopped?:string};
export const occurrenceKey=(id:string,day:string)=>id+'|'+day;
export const isStage3=(op:{kind:string}):op is Stage3Op=>/^(note\.|repeat\.|occ\.|memo\.|settings\.|stage3\.|trash\.|block\.|series\.)/.test(op.kind);
