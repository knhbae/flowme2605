// 모바일 시간표 (11/30, mockup v8): what each timetable action commits, built only from the PC time grid's commands
// (time-grid-commands: task.move for a task's time, occ.put for this repeat occurrence only, the duration ops) and the
// block menu's finish ops (record-model). Each returns the ops and the notice the mockup words; the view commits them.
import {
  buildDurationChipOp, buildDurationResizeOp, buildRepeatDurationResizeOp, buildRepeatTimeGridDrop, buildTimeGridDrop, buildUncheckRepeatCommand,
  buildUncheckTaskCommand, type TimeGridDropResult, type TimeGridDropTarget,
} from '../../../../lib/flow/task-unit/actions/time-grid-commands';
import {
  buildMoveTimeBlock, buildPlaceTaskSlot, buildRemoveTaskSlot, buildResizeTimeBlock,
} from '../../../../lib/flow/task-unit/actions/time-block-commands';
import { buildTimetableWrite } from '../../../../lib/flow/task-unit/actions/mobile-timetable-commands';
import { gridDropKind, readDragId } from '../../../../lib/flow/task-unit/actions/drag-timetable';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { hm, TT_NO_FOLDER, type TtTimed, type TtUnplaced } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { detachOps } from '../../../../lib/flow/task-unit/repeat/commands';
import { DETACH_NOTICE } from '../../../../lib/flow/task-unit/repeat/edit-model';
import { OWN_TIME_SUB, ownDateOp, ownTimeText } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { formatDurationMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { euroRo, monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { isOpenOngoing } from '../../../../lib/flow/task-unit/model/ongoing-read';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { readExtra } from '../../../../lib/flow/task-unit/model/task-extra';
import { finishFreedText, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { occurrenceFinishOps, taskFinishOps } from './record/record-model';
import type { Snack } from './preview-context';
import { subFinish } from './sub-finish-entry';
import { seenSeq } from '../../../../lib/flow/task-unit/store/memory-store';

/** What a block or a waiting row stands for; baseSeq is the version seen when the press or sheet began. */
export type TtSubject =
  | { kind: 'task'; task: TuTask; baseSeq?: number; block?: TuTimeBlock }
  | { kind: 'repeat'; repeat: TuRepeat; day: string; occurrence?: TuOccurrence; baseSeq?: number };
export const subjectOf = (e: TtTimed | TtUnplaced): TtSubject => e.kind === 'task'
  ? { kind: 'task', task: e.task, baseSeq: e.task.seq, block: 'block' in e ? e.block : undefined }
  : { kind: 'repeat', repeat: e.repeat, day: e.day, occurrence: e.occurrence, baseSeq: seenSeq(e.occurrence) };

/** ok: commit ops, then show text (no text: the sheet shows the change itself). undo: the notice offers 되돌리기. */
/** finish (시간표 v5): a block's 끝내기 is one check on this device, so its notice may become the 끝낸 일 바 (FinishBar). */
export type TtResult = { ok: true; ops: TuOp[]; text: string; undo: boolean; redoDone?: string; finish?: Snack['finish'] } | { ok: false; message?: string };

const MIDNIGHT = '24:00을 넘을 수 없어요';
const occOf = (store: Pick<TuStore, 'getOccurrences'>, repeatId: string, day: string) =>
  store.getOccurrences().find(o => o.repeat_id === repeatId && o.day === day && !o.deleted_at);
const repeatOf = (store: Pick<TuStore, 'getRepeats'>, id: string) => store.getRepeats().find(r => r.id === id);
const refused = (res: Extract<TimeGridDropResult, { ok: false }>): TtResult =>
  ({ ok: false, message: res.message ?? (res.reason === 'midnight' ? MIDNIGHT : undefined) });

function drop(store: TuStore, s: TtSubject, day: string, target: TimeGridDropTarget, today: string): TimeGridDropResult {
  if (s.kind === 'task') return buildTimeGridDrop(store, { kind: 'task', id: s.task.id, baseSeq: s.baseSeq ?? s.task.seq, originDay: day }, target, today);
  const occ = occOf(store, s.repeat.id, s.day);
  return buildRepeatTimeGridDrop(repeatOf(store, s.repeat.id) ?? s.repeat, s.day, occ, target, s.baseSeq ?? seenSeq(occ));
}

/**
 * A time on this day: 'move' (long-press drop), 'place' (picked for a tapped slot or empty-slot menu),
 * 'shift' (시작 ±30분 in the sheet, no notice).
 * - A `TuTimeBlock` subject moves only that block (`block.put`).
 * - Placing a period / undated / 하는 중 / already-timed task creates a time block (`block.put`) without changing its 하는 날!
 * - A repeat occurrence changes this occurrence only ('이번 회차만 …').
 */
export function ttSetTime(
  store: TuStore,
  s: TtSubject,
  day: string,
  minute: number,
  today: string,
  mode: 'move' | 'place' | 'shift',
  opts: { forceBlock?: boolean; minutes?: number } = {},
): TtResult {
  if (s.kind === 'task' && s.block) {
    const res = buildMoveTimeBlock(store, s.block, day, minute, mode === 'shift' ? 'shift' : 'move');
    return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: res.undo } : { ok: false, message: res.message };
  }
  // 오늘 화면 정리 2 — D5 (규칙 3): a subtask's own time moves by its own day and time ('따로 정하기'). B 1단계: placing a
  // subtask (an empty cell's candidate, 시간 더 잡기) is a time block like any task's (below).
  if (s.kind === 'task' && s.task.parent_id && mode !== 'place' && !opts.forceBlock) {
    const res = ttOwnTime(store, s.task, day, hm(minute), today);
    return res.ok && mode === 'shift' ? { ...res, text: '' } : res;
  }
  if (s.kind === 'task' && (mode === 'place' || opts.forceBlock)) {
    const res = buildPlaceTaskSlot(store, s.task.id, day, minute, today, {
      forceBlock: opts.forceBlock,
      minutes: opts.minutes,
      mode: opts.forceBlock ? 'extra' : 'place',
    });
    return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: res.undo } : { ok: false, message: res.message };
  }
  const time = hm(minute);
  const res = drop(store, s, day, { kind: 'set-time', day, time }, today);
  if (!res.ok) return refused(res);
  const only = s.kind === 'repeat' ? '이번 회차만 ' : '';
  const text = mode === 'move' ? `${only}${time}${euroRo(time)} 옮겼어요` : mode === 'place' ? `${only}${time}에 놓았어요` : '';
  return { ok: true, ops: res.ops, text, undo: mode !== 'shift' };
}

/** A drop's notice may carry a second line (sub) and the day to open (view), as the PC grid's drop does. */
export type TtDropResult = (Extract<TtResult, { ok: true }> & { sub?: string; view?: string;
  /** fix1 P1-6: the notice built after the commit, in place of text/sub/finish (a 하위 할 일's 끝내기, sub-finish subFinish). */
  snack?: () => Snack }) | Extract<TtResult, { ok: false }>;
const dayWord = (day: string, today: string) => day === today ? '오늘' : day === addDays(today, 1) ? '내일' : monthDay(day);

/**
 * 오늘 화면 정리 2 — D5 (규칙 3): a subtask's own day and time through '따로 정하기' (ownDateOp), never a time block — a
 * timetable drop, a 빈 칸 candidate, the ⋯ menu's '시간 정하기' chips. time null: that day without a time ('내일').
 */
export function ttOwnTime(store: TuStore, task: TuTask, day: string, time: string | null, today: string): TtDropResult {
  const cur = store.getTask(task.id) ?? task;
  if (!cur.parent_id || cur.deleted_at || cur.status === 'done') return { ok: false };
  if (cur.do_unit === 'day' && cur.do_date === day && (cur.do_time?.slice(0, 5) ?? null) === time) return { ok: false };
  const op = ownDateOp(cur, { do_unit: 'day', do_date: day, do_time: time }, today);
  return { ok: true, ops: [op], undo: true, sub: OWN_TIME_SUB, text: ownTimeText(cur.title, day, time, today) };
}

/**
 * 오늘 화면 정리 2 — D5 (규칙 가, mockup s5c–s5d): a line lifted on the phone list and let go on a timetable cell. What it
 * commits is drag-timetable's gridDropKind: a repeat sets this occurrence only, a subtask its own time, a week / month /
 * year / undated / 하는 중 task gets a time block on that day, a one-off task its day and time. dragId: a task id, or a
 * repeat row's repeatDragId.
 */
export function ttDrop(store: TuStore, dragId: string, day: string, minute: number, today: string): TtDropResult {
  const time = hm(minute), subject = readDragId(dragId);
  if (subject.kind === 'repeat') {
    const repeat = repeatOf(store, subject.repeatId);
    if (!repeat || repeat.deleted_at) return { ok: false };
    const occ = occOf(store, repeat.id, subject.day);
    const res = buildRepeatTimeGridDrop(repeat, subject.day, occ, { kind: 'set-time', day, time }, seenSeq(occ));
    if (!res.ok) return refused(res);
    const title = (occ?.title_snapshot ?? repeat.title).trim() || '반복';
    return { ok: true, ops: res.ops, undo: true, text: `'${title}' ${dayWord(day, today)} 회차를 ${time}에 놓았어요` };
  }
  const task = store.getTask(subject.id);
  if (!task) return { ok: false };
  const kind = gridDropKind({ parent: !!task.parent_id, unit: task.do_unit, ongoing: isOpenOngoing(task), done: task.status === 'done', deleted: !!task.deleted_at });
  if (kind === 'refuse') return { ok: false };
  // B 1단계: a subtask drops like any task; an own-dated one moves its own time through '따로 정하기'.
  if (kind === 'time' && task.parent_id) return ttOwnTime(store, task, day, time, today);
  const title = task.title.trim() || '제목 없음';
  if (kind === 'block') {
    const res = buildPlaceTaskSlot(store, task.id, day, minute, today);
    return res.ok ? { ok: true, ops: res.ops, undo: res.undo, text: `'${title}' ${dayWord(day, today)} ${res.notice}` } : { ok: false, message: res.message };
  }
  const res = buildTimeGridDrop(store, { kind: 'task', id: task.id, baseSeq: task.seq }, { kind: 'set-time', day, time }, today);
  if (!res.ok) return refused(res);
  return { ok: true, ops: res.ops, undo: true, text: res.notice, ...(res.sub ? { sub: res.sub } : {}), ...(res.view ? { view: res.view } : {}) };
}

/** 시간 해제 / 이 칸 시간 빼기: removes only this block, or promotes earliest block when clearing main do_time. */
export function ttClearTime(store: TuStore, s: TtSubject, day: string, today: string): TtResult {
  if (s.kind === 'task') {
    const res = buildRemoveTaskSlot(
      store,
      s.task.id,
      s.block ? { kind: 'block', block: s.block } : { kind: 'main', day, baseSeq: s.baseSeq },
      today,
    );
    return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: res.undo } : { ok: false, message: res.message };
  }
  const res = drop(store, s, day, { kind: 'clear-time', day }, today);
  if (!res.ok) return refused(res);
  return { ok: true, ops: res.ops, text: `시간을 뺐어요 · ${day === today ? '오늘' : monthDay(day)} 목록에 있어요`, undo: true };
}

/** 길이 조절 (chips or drag-resize): supports 5-minute granularity for blocks and tasks. */
export function ttLength(store: TuStore, s: TtSubject, minutes: number, mode: 'chip' | 'resize' = 'chip'): TtResult {
  if (s.kind === 'task' && s.block) {
    const res = buildResizeTimeBlock(store, s.block, minutes, mode);
    return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: res.undo } : { ok: false, message: res.message };
  }
  if (s.kind === 'task') {
    const task = store.getTask(s.task.id);
    if (mode === 'resize') {
      const res = buildDurationResizeOp(task, minutes, s.baseSeq ?? task?.seq, readExtra(s.task.own_values).duration ?? null);
      return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: true } : { ok: false, message: res.reason === 'bounds' ? MIDNIGHT : res.message };
    }
    const res = buildDurationChipOp(task, formatDurationMinutes(minutes), s.baseSeq ?? task?.seq, readExtra(s.task.own_values).duration ?? null);
    return res.ok ? { ok: true, ops: res.ops, text: '', undo: false } : { ok: false, message: res.reason === 'midnight' ? MIDNIGHT : undefined };
  }
  const occ = occOf(store, s.repeat.id, s.day);
  const res = buildRepeatDurationResizeOp(repeatOf(store, s.repeat.id) ?? s.repeat, s.day, occ, minutes, s.baseSeq ?? seenSeq(occ));
  return res.ok ? { ok: true, ops: res.ops, text: '', undo: false } : { ok: false, message: res.message };
}

/**
 * 끝내기 (the block sheet's first row): one tap on the list line's check, as the PC block menu's 끝냄. B 1단계: the store
 * empties the time still ahead with the finish; the notice says so ('남은 시간 1칸(12/9 수 19:00)은 비웠어요', 되돌리기).
 */
export function ttFinish(store: TuStore, s: TtSubject, today: string, nowMs = Date.now()): TtDropResult {
  if (s.kind === 'task') {
    const task = store.getTask(s.task.id);
    if (!task || task.deleted_at || task.status === 'done') return { ok: false };
    const res = taskFinishOps(task, store.getDayRecords(task.id), today);
    if (!res.ops.length) return { ok: false };
    // fix1 P1-6: a 하위 할 일 ends through the one 하위 끝내기 (its 끝내기 막대, and the question about the task above).
    const sub = task.parent_id ? subFinish(store, task.id, res, today, nowMs) : null;
    if (sub) return { ok: true, ops: [...sub.ops], text: res.notice ?? '끝냈어요', undo: true, snack: sub.snack };
    // fix1 P1-3: the store's one 끝남 rule (endsTask) on this very command — a goal reached by the ring empties too.
    const freed = finishFreedText(res.ops, store, nowMs);
    return { ok: true, ops: res.ops, text: res.notice ?? '끝냈어요', undo: true, redoDone: res.check ? task.id : undefined,
      // 다음 묶음 C①: quiet only when time ahead was freed (the notice keeps that line).
      ...(freed ? { sub: freed } : {}), finish: freed ? { quiet: true } : { taskId: task.id, day: today } };
  }
  const repeat = repeatOf(store, s.repeat.id);
  if (!repeat || repeat.deleted_at) return { ok: false };
  const occ = occOf(store, repeat.id, s.day);
  if (occ?.status === 'done') return { ok: false };
  const res = occurrenceFinishOps(repeat, occ, s.day, today);
  return res.ops.length ? { ok: true, ops: res.ops, text: res.notice ?? '끝냈어요', undo: true, finish: { quiet: true } } : { ok: false };
}

/**
 * 다른 날로 옮기기 (next12 D, 12/5 피드백 "모바일에서 시간표에서 할일은 날짜 옮기기 어렵네"): what an open block's sheet offers.
 * - 'task': the list ⋯'s 날짜 고르기 sheet (TaskActions moveWhen 'pick'). The task's own time goes along, so its block is at the
 *   same time on the new day; a task with several slots on the day follows the list's move as it is (its time blocks on the
 *   old day are taken off with '나눠 둔 시간 N개는 뺐어요').
 * - 'once': a repeat occurrence today or later — the repeat row's 이번만 옮기기 (it becomes a task of its own at that time).
 * - null: done, 하는 중 (its blocks may sit on any day), a week · month · undated task, or a lone time block that is not the
 *   task's own time (the list's move would drop it, not carry it).
 */
export function ttDateMoveKind(item: TtTimed, day: string, today: string): 'task' | 'once' | null {
  if (item.done) return null;
  if (item.kind === 'repeat') return day >= today ? 'once' : null;
  const t = item.task;
  if (t.deleted_at || t.status !== 'open' || isOpenOngoing(t) || t.do_unit !== 'day') return null;
  return item.slotKind === 'main' || (item.slotTotal ?? 1) > 1 ? 'task' : null;
}

/**
 * 끌던 블록을 옆 날로 (12/8): the day move a lifted block may take to another day — the block sheet's own, so no new rule.
 * - 'block': a time block ('이 칸만 다른 날로', buildMoveTimeBlock); one of several, a 하는 중's or a subtask's block alike.
 * - 'task': the task's own time ('다른 날로 옮기기', the list's transferTasks with the date and the dropped time).
 * - 'once': a repeat occurrence today or later ('이번만 다른 날로', it becomes a task of its own).
 * - null: it stays on its day (done, a 하는 중's own time, a past repeat, …); the edge does not turn the day for it.
 */
export function ttDayMoveKind(item: TtTimed, day: string, today: string): 'block' | 'task' | 'once' | null {
  if (item.done) return null;
  if (item.kind === 'task' && item.slotKind === 'block' && item.block) return item.task.status === 'open' && !item.task.deleted_at ? 'block' : null;
  const kind = ttDateMoveKind(item, day, today);
  return kind === 'task' && item.kind === 'task' && item.slotKind === 'block' ? null : kind;
}

/**
 * A lifted block let go on another day (12/8): the saves of '이 칸만 다른 날로' (a block: that block, at the dropped time) and
 * '다른 날로 옮기기' (a task: the PC grid's other-day drop, i.e. the list's transferTasks with the date and the dropped time and
 * the version seen when the press began; a subtask's own day and time through '따로 정하기'). One 되돌리기 each.
 */
export function ttMoveDay(store: TuStore, s: TtSubject, kind: 'block' | 'task', fromDay: string, toDay: string, minute: number, today: string): TtDropResult {
  if (s.kind !== 'task' || toDay === fromDay) return { ok: false };
  if (kind === 'block') return s.block ? ttSetTime(store, s, toDay, minute, today, 'move') : { ok: false };
  if (s.task.parent_id) return ttOwnTime(store, s.task, toDay, hm(minute), today);
  const res = buildTimeGridDrop(store, { kind: 'task', id: s.task.id, baseSeq: s.baseSeq ?? s.task.seq, originDay: fromDay }, { kind: 'set-time', day: toDay, time: hm(minute) }, today);
  if (!res.ok) return refused(res);
  return { ok: true, ops: res.ops, text: res.notice, undo: true, ...(res.sub ? { sub: res.sub } : {}) };
}

/**
 * 이번만 다른 날로 (next12 D): the repeat row's 이번만 옮기기 from a block — this occurrence leaves the series and becomes a
 * task of its own on that day at the block's time (detachOps, one 되돌리기). The notice is the row's (DETACH_NOTICE).
 */
export function ttDetachOnce(store: TuStore, s: Extract<TtSubject, { kind: 'repeat' }>, toDay: string, minute: number): TtResult {
  const repeat = repeatOf(store, s.repeat.id);
  if (!repeat || repeat.deleted_at || toDay === s.day) return { ok: false };
  try {
    const ops = detachOps(store, repeat, s.day, { do_unit: 'day', do_date: toDay, do_time: hm(minute) }, occOf(store, repeat.id, s.day));
    return ops.length ? { ok: true, ops, text: DETACH_NOTICE, undo: true } : { ok: false };
  } catch {
    return { ok: false, message: '옮기지 못했어요. 다시 시도해 주세요.' };
  }
}

/** 완료 취소 on a done block: the PC grid's uncheck commands (the block's day for a task's record, this occurrence for a repeat). */
export function ttUncheck(store: TuStore, s: TtSubject, day: string, today: string): TtResult {
  if (s.kind === 'task') {
    const task = store.getTask(s.task.id);
    const res = buildUncheckTaskCommand(task, task ? store.getDayRecords(task.id) : [], day, task?.seq);
    return res.ok ? { ok: true, ops: res.ops, text: '완료를 취소했어요', undo: true } : { ok: false, message: res.message };
  }
  const occ = occOf(store, s.repeat.id, s.day);
  const res = buildUncheckRepeatCommand(repeatOf(store, s.repeat.id), s.day, occ, today, seenSeq(occ));
  return res.ok ? { ok: true, ops: res.ops, text: '완료를 취소했어요', undo: true } : { ok: false, message: res.message };
}

/** '+ 새 할 일 쓰기': a line of the chosen folder on that day at the slot's time ('16:00 · 폴더 없음에 넣었어요'). */
/** The write sheet's folder went away (its 되돌리기): the sheet stays with the text, on 폴더 없음. */
export const TT_FOLDER_GONE = '그 폴더가 없어져 폴더 없음으로 바꿨어요. 다시 넣어 주세요.';
export function ttWrite(store: TuStore, input: { text: string; folderId: string | null; folderName: string | null; day: string; minute: number }):
  TtResult & { id?: string } {
  const res = buildTimetableWrite(store, { text: input.text, folderId: input.folderId, day: input.day, time: hm(input.minute) });
  if (!res.ok) return { ok: false, message: res.reason === 'full' ? '그 자리에 줄을 더 넣을 수 없습니다.' : res.reason === 'folder' ? TT_FOLDER_GONE : undefined };
  return { ok: true, id: res.id, ops: res.ops, text: `${hm(input.minute)} · ${input.folderName ?? TT_NO_FOLDER}에 넣었어요`, undo: true };
}
