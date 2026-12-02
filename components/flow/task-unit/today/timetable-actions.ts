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
import { hm, TT_NO_FOLDER } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { formatDurationMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { euroRo, monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { readExtra } from '../../../../lib/flow/task-unit/model/task-extra';
import { TIME_BLOCK_LIMITS, type TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { occurrenceFinishOps, taskFinishOps } from './record/record-model';
import type { Snack } from './preview-context';

/** What a block or a waiting row stands for; baseSeq is the version seen when the press or sheet began. */
export type TtSubject =
  | { kind: 'task'; task: TuTask; baseSeq?: number; block?: TuTimeBlock }
  | { kind: 'repeat'; repeat: TuRepeat; day: string; occurrence?: TuOccurrence; baseSeq?: number };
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
  return buildRepeatTimeGridDrop(repeatOf(store, s.repeat.id) ?? s.repeat, s.day, occ, target, s.baseSeq ?? occ?.seq ?? 0);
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
      const res = buildDurationResizeOp(task, minutes, s.baseSeq ?? task?.seq, readExtra(s.task.own_values).duration ?? null, TIME_BLOCK_LIMITS.minMinutes);
      return res.ok ? { ok: true, ops: res.ops, text: res.notice, undo: true } : { ok: false, message: res.reason === 'bounds' ? MIDNIGHT : res.message };
    }
    const res = buildDurationChipOp(task, formatDurationMinutes(minutes), s.baseSeq ?? task?.seq, readExtra(s.task.own_values).duration ?? null);
    return res.ok ? { ok: true, ops: res.ops, text: '', undo: false } : { ok: false, message: res.reason === 'midnight' ? MIDNIGHT : undefined };
  }
  const occ = occOf(store, s.repeat.id, s.day);
  const res = buildRepeatDurationResizeOp(repeatOf(store, s.repeat.id) ?? s.repeat, s.day, occ, minutes, s.baseSeq ?? occ?.seq ?? 0);
  return res.ok ? { ok: true, ops: res.ops, text: '', undo: false } : { ok: false, message: res.message };
}

/** 끝내기 (the block sheet's first row): one tap on the list line's check, as the PC block menu's 끝냄. */
export function ttFinish(store: TuStore, s: TtSubject, today: string): TtResult {
  if (s.kind === 'task') {
    const task = store.getTask(s.task.id);
    if (!task || task.deleted_at || task.status === 'done') return { ok: false };
    const res = taskFinishOps(task, store.getDayRecords(task.id), today);
    if (!res.ops.length) return { ok: false };
    return { ok: true, ops: res.ops, text: res.notice ?? '끝냈어요', undo: true, redoDone: res.check ? task.id : undefined,
      finish: task.parent_id ? { quiet: true } : { taskId: task.id, day: today } };
  }
  const repeat = repeatOf(store, s.repeat.id);
  if (!repeat || repeat.deleted_at) return { ok: false };
  const occ = occOf(store, repeat.id, s.day);
  if (occ?.status === 'done') return { ok: false };
  const res = occurrenceFinishOps(repeat, occ, s.day, today);
  return res.ops.length ? { ok: true, ops: res.ops, text: res.notice ?? '끝냈어요', undo: true, finish: { quiet: true } } : { ok: false };
}

/** 완료 취소 on a done block: the PC grid's uncheck commands (the block's day for a task's record, this occurrence for a repeat). */
export function ttUncheck(store: TuStore, s: TtSubject, day: string, today: string): TtResult {
  if (s.kind === 'task') {
    const task = store.getTask(s.task.id);
    const res = buildUncheckTaskCommand(task, task ? store.getDayRecords(task.id) : [], day, task?.seq);
    return res.ok ? { ok: true, ops: res.ops, text: '완료를 취소했어요', undo: true } : { ok: false, message: res.message };
  }
  const occ = occOf(store, s.repeat.id, s.day);
  const res = buildUncheckRepeatCommand(repeatOf(store, s.repeat.id), s.day, occ, today, occ?.seq);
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
