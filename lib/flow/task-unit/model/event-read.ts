// 일정 줄 2a (12/9 사용자 승인, 시안 ux-eval/core-row v3.3 3절): the read side of tu_tasks_v1.ext.event, small enough for the
// first TU load (G-02), like model/ongoing-read.ts. An 일정 has no 끝냄 check, is never late, and can sit anywhere (top level,
// under a task, in a folder). Without a date it is a 소제목. Design: planning briefs/event-line-design-20261209.md.
// SQL: tu_event_valid_v1 (supabase/migrations/20261210100000_flowme_tu_event_row_v1.sql), the same shape rule.
import { isTuDate } from '../compute/dates';
import { isMilestone, milestoneFlag } from './task-base';
import type { TuOp } from './ops';
import type { TuJsonObject, TuTask } from './types';

/**
 * Screen flag. On: rows carrying ext.event read and show as 일정. Rows without the marker read exactly as before, so with
 * no such row stored (the write switch below is off and the server has no task.kind) every screen gives today's answers.
 */
export const EVENT_ROW_READ: boolean = true;
/**
 * Write switch (2단 스위치, like ONGOING_WRITE). On from this build (event-write-20261215): the SQL 20261210100000 is
 * applied and the read build (EVENT_ROW_READ on) has been live since next19. 할 일 ↔ 일정 is offered in the 언제 창 and
 * task.kind is sent; turning this off holds task.kind in the outbox and hides the switch UI.
 */
export const EVENT_ROW_WRITE: boolean = true;

/**
 * 기준 날 합치기 (12/9 밤 사용자 확정, FOLDER-FLOW-GAPS-v1 질문 2; design planning BASEDATE-MERGE-v1.md). A 기준 날 is an
 * 일정 줄 with the '기준' mark, and the mark is the existing own_values.milestone: the old 이정표 (milestone only) and the
 * moved one (milestone + ext.event {v:1}, SQL 20261210110000) are the same 기준 날 and read the same everywhere. While its
 * screens wait for the folder mockup a 기준 날 reads as an 이정표 (its flag, its date sheet with the linked tasks, never a
 * 소제목, never 여러 날): every 일정 test below steps aside for it, and the 이정표 tests (milestoneFlag, noCheck) answer.
 */
export function isBaseDay(row: { own_values?: unknown } | null | undefined): boolean {
  return !!row && isMilestone(row.own_values);
}
/**
 * Write switch for 기준 날. Off: a new 이정표 is written as today (milestone only). On (with EVENT_ROW_WRITE, after the SQL
 * 20261210110000 and a build reading isBaseDay live a week): a new 이정표 also gets ext.event {v:1} — the Flow import on the
 * server writes it on the row, the device's 받기 (flow/put-v14) adds a task.kind op to the same command.
 */
export const BASEDATE_WRITE: boolean = false;
/**
 * 끝이 있는 폴더 v1.2 따라가기 switch (12/11). On: a task picked for a day in a folder with a 기준 날 is set to it (the snap),
 * and a 기준 날 moved moves the tasks set to it (the store's link rule). Off: no snap goes, a 기준 날 moves alone, a 기준 날
 * that goes away fixes nothing on another date; links already stored stay as they are (inert) and a hand move still drops one.
 */
export const BASE_FOLLOW: boolean = true; // next21: 통합 확인 FIX 1 고침(보류된 다시 시도는 서버 사본으로 다시 계산, 6e0685c6)과 함께 다시 켬
let followForTest: boolean | null = null;
/** Whether 따라가기 runs: BASE_FOLLOW, unless a test turned it on or off (setBaseFollowForTest). Read at each use. */
export const baseFollow = (): boolean => followForTest ?? BASE_FOLLOW;
/** Tests only: run the 따라가기 paths with the switch on (true) or off (false); null goes back to BASE_FOLLOW. */
export function setBaseFollowForTest(on: boolean | null): void { followForTest = on; }
export const baseDayWrite = (write = BASEDATE_WRITE, kind = EVENT_ROW_WRITE) => write && kind;
/** The ext a newly made row starts with: a 기준 일정 줄's marker for an 이정표 when the switch is on, else nothing. */
export function baseDayExt(milestone: boolean, write = baseDayWrite()): TuJsonObject {
  return write && milestone ? { event: { v: 1 } } : {};
}

export type TuEvent = { v: 1; end?: string };
/**
 * 할 일 ↔ 일정 that did not land (event-fix 20261215, Codex P0): the server refused the switch or its 되돌리기 because the row
 * changed on another device (its 마감, 끝냄 or kind). The store drops that command (no 다시 시도: resent on a newer row it
 * would write over the other change) and says this once; the row shows as the server has it.
 */
export const KIND_STALE_TEXT = '다른 기기에서 바뀌었어요';

/** Send gate (first path, store/outbox.ts): with the write switch off a command holding task.kind waits in the outbox, whole. */
export function gateKindOpForSend(op: TuOp, writeKind = EVENT_ROW_WRITE): TuOp | null {
  return !writeKind && op.kind === 'task.kind' ? null : op;
}
export const waitsForKind = (ops: readonly TuOp[], writeKind = EVENT_ROW_WRITE) => !writeKind && ops.some(op => op.kind === 'task.kind');

const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
/**
 * The stored marker, whatever the screen flag says: data rules (a Flow recompute, 같이 끝내기) keep an 일정 an 일정 even in a
 * build that does not show it. Shape only, never the date: an older app may move the start past `end` (task.move does not
 * read ext), and the row must stay an 일정 (then it reads as one day). Anything malformed reads as an ordinary task.
 */
export function eventMarker(ext: TuJsonObject | null | undefined): TuEvent | null {
  const v = ext?.event;
  if (!isObject(v) || v.v !== 1) return null;
  for (const k of Object.keys(v)) if (k !== 'v' && k !== 'end') return null;
  if (v.end !== undefined && !isTuDate(v.end)) return null;
  return v.end !== undefined ? { v: 1, end: v.end as string } : { v: 1 };
}
/**
 * 마감 can be set (Codex 14143f4d P2-3): never on a row carrying the 일정 marker, a 기준 날 included — the same test the save
 * path uses (conflict.ts, SQL tu_operation_internal_v1), so no screen offers a 마감 that would be refused.
 */
export function dueAllowed(row: { ext?: TuJsonObject | null } | null | undefined): boolean {
  return !eventMarker(row?.ext);
}
/** The marker as the screens read it (off with the flag). */
export function readEvent(ext: TuJsonObject | null | undefined): TuEvent | null {
  return EVENT_ROW_READ ? eventMarker(ext) : null;
}
// own_values rides along (optional in the type; every stored row has it) so a 기준 날 can step aside (isBaseDay).
type EventRow = Pick<TuTask, 'ext' | 'deleted_at'> & { own_values?: unknown };
type DayRow = EventRow & Pick<TuTask, 'do_unit' | 'do_date'>;
/** A live row's 일정 marker (top level or 하위, any depth). A 기준 날 reads as its 이정표 (none here). */
export function eventOf(task: EventRow | null | undefined): TuEvent | null {
  return task && !task.deleted_at && !isBaseDay(task) ? readEvent(task.ext) : null;
}
export function isEvent(task: EventRow | null | undefined): boolean {
  return eventOf(task) !== null;
}
/** The stored marker on a live row, flag or not (data rules only); a 기준 날 follows the 이정표 rules. */
export function isEventStored(task: EventRow | null | undefined): boolean {
  return !!task && !task.deleted_at && !isBaseDay(task) && eventMarker(task.ext) !== null;
}
/** A 여러 날 일정's last day: only when it is after the start day (else one day). */
export function eventEnd(task: DayRow): string | null {
  const e = eventOf(task);
  return e?.end && task.do_unit === 'day' && task.do_date && e.end > task.do_date ? e.end : null;
}
/** A 일정 with no date: a 소제목 (small bold heading) in its folder or under its task. A 기준 날 with no date is not one. */
export function isHeading(task: DayRow): boolean {
  return isEvent(task) && (task.do_unit === 'none' || !task.do_date);
}
/** Whether a day falls on this 일정 (its start day, or any day of its span). */
export function eventOnDay(task: DayRow, day: string): boolean {
  if (!isEvent(task) || task.do_unit !== 'day' || !task.do_date) return false;
  const end = eventEnd(task);
  return end ? task.do_date <= day && day <= end : task.do_date === day;
}
/** '2/4일째' on a day inside a 여러 날 일정 (rule ⑥), null otherwise. */
export function eventDayOf(task: DayRow, day: string): string | null {
  const end = eventEnd(task);
  if (!end || !task.do_date || day < task.do_date || day > end) return null;
  const n = (a: string, b: string) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  return (n(task.do_date, day) + 1) + '/' + (n(task.do_date, end) + 1) + '일째';
}
/**
 * One rule for every 끝냄 / late / progress test: a row with no check — an 이정표 or an 일정. With no 일정 stored this is
 * exactly isMilestone(own_values), the test those places used before.
 */
export function noCheck(row: { own_values?: unknown; ext?: TuJsonObject | null; deleted_at?: string | null } | null | undefined): boolean {
  if (!row) return false;
  return isMilestone(row.own_values) || readEvent(row.ext ?? null) !== null;
}
/** noCheck on the stored marker, flag or not (data rules). */
export function noCheckStored(row: { own_values?: unknown; ext?: TuJsonObject | null } | null | undefined): boolean {
  if (!row) return false;
  return isMilestone(row.own_values) || eventMarker(row.ext ?? null) !== null;
}
/**
 * Every screen's 끝냄 test (was milestoneFlag): no check on this row — an open 이정표 (a done one, older data, can still be
 * reopened), or an 일정 whatever its status (an older app may have ended one; it still shows as an 일정, never as done).
 */
export function checkless(row: { status: string; own_values?: unknown; ext?: TuJsonObject | null; deleted_at?: string | null } | null | undefined): boolean {
  if (!row) return false;
  return milestoneFlag(row) || (!row.deleted_at && !isBaseDay(row) && readEvent(row.ext ?? null) !== null);
}
/** Which mark a row shows where the 끝냄 circle would be: the 일정 calendar, the 이정표 flag, or the circle (null). */
export function rowMark(row: Parameters<typeof checkless>[0]): 'event' | 'milestone' | null {
  if (!row) return null;
  if (!row.deleted_at && !isBaseDay(row) && readEvent(row.ext ?? null) !== null) return 'event';
  return milestoneFlag(row) ? 'milestone' : null;
}
/** isEvent for any row shape that may carry ext (counts, lists): an 일정 is left out of 끝냄 / progress / late counts. */
export function isEventRow(row: object | null | undefined): boolean {
  // Any row shape: one picked without ext (a narrow Pick) simply reads as not an 일정.
  const r = row as { ext?: TuJsonObject | null; deleted_at?: string | null; own_values?: unknown } | null | undefined;
  return !!r && !r.deleted_at && !isBaseDay(r) && readEvent(r.ext ?? null) !== null;
}
/** Ends a row's check (끝냄 from any screen or a batch, or a record): refused on an 일정 like on an 이정표 (create-store). */
export function endsEvent(op: { kind: string; group?: string; value?: unknown; end?: string }, row: { ext?: TuJsonObject | null; deleted_at?: string | null; own_values?: unknown } | null | undefined): boolean {
  // A 기준 날: endsMilestone answers (the same refusal).
  if (!row || isBaseDay(row) || eventMarker(row.ext ?? null) === null) return false;
  return op.kind === 'record.put' ? op.end !== 'open' : op.kind === 'task.set' && op.group === 'done' && (op.value as { status?: unknown })?.status === 'done';
}
type ShowRow = Pick<TuTask, 'id' | 'parent_id' | 'folder_id' | 'status' | 'own_values' | 'ext' | 'deleted_at' | 'do_unit' | 'do_date'>;
/**
 * 일정 줄 (Codex 3차 원칙 D): how a row shows, one rule for every list and count. folderId: its task's folder for a 하위 줄
 * (the top row above it, as the calendar reads it), else its own. check: the 끝냄 circle, a 할 일 only (an 일정, 소제목 or
 * 이정표 has none). counts: a 할 일 counts as left / done / late; an 일정 never. days: the first and last day it shows on —
 * an 일정 every day of its span, anything else its own day (null: not on a day).
 */
export function rowShow(row: ShowRow, above?: (id: string) => ShowRow | undefined) {
  let top = row;
  for (let n = 0, p = row.parent_id && above?.(row.parent_id); p && n < 64; n++, p = p.parent_id ? above!(p.parent_id) : undefined) top = p;
  const event = isEvent(row), day = row.do_unit === 'day' && row.do_date ? row.do_date : null;
  return { event, check: rowMark(row) === null, counts: !event, folderId: top.folder_id ?? row.folder_id,
    days: day ? [day, (event && eventEnd(row)) || day] as const : null };
}
