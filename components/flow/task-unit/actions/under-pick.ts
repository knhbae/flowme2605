// 묶음 5 (DETAIL-MOVE-v1 6번, 결정 #7): '다른 할 일 아래로' — which tasks can take the chosen ones, what changes when they do,
// and the one command it sends. The command is organize v1's nestUnderOps (through the select bar's subChosenOps), the same
// one the [고르기] bar and 정리 use; the 5-second notice undoes exactly that command (store.undo({firstOpId})).
// Loaded with the preview parts only (the pick sheet), never on the first load.
import { daysBetween, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { eulReul, monthDay, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import { groupTitle } from '../../../../lib/flow/task-unit/compute/workspace';
import { effective } from '../../../../lib/flow/task-unit/actions/commands';
import { ownDated } from '../../../../lib/flow/task-unit/compute/subtask-date';
import { keptUnder } from '../../../../lib/flow/task-unit/compute/subtask-own';
import { subChosenOps } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import type { OrganizeData } from '../../../../lib/flow/task-unit/actions/organize';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuTask, TuUnit } from '../../../../lib/flow/task-unit/model/types';
import { occurrencesBetween } from '../../../../lib/flow/task-unit/repeat/engine';
import { UNDER_BLOCK, UNDER_REPEAT_WHY, underBlocked } from './under-words';

const WEEKDAY = '월화수목금토일';
const live = (data: OrganizeData, id: string) => { const r = data.getTask(id); return r && !r.deleted_at ? r : undefined; };
const name = (title: string) => title.trim() || '제목 없음';
/** "12월 1일 화 10:00" · "11/30 ~ 12/6 안에" · "날짜 없음". */
function longWhen(unit: TuUnit, date: string | null, time: string | null = null): string {
  if (!date || unit === 'none') return '날짜 없음';
  if (unit !== 'day') return groupTitle(unit, date);
  return monthDay(date) + ' ' + WEEKDAY[weekday(date) - 1] + (time ? ' ' + time.slice(0, 5) : '');
}
/** "12/1 10:00" · "12/1 주" · "12월" · "날짜 없음". */
function shortWhen(unit: TuUnit, date: string | null, time: string | null = null): string {
  if (!date || unit === 'none') return '날짜 없음';
  if (unit === 'week') return slashDay(date) + ' 주';
  if (unit === 'month') return Number(date.slice(5, 7)) + '월';
  if (unit === 'year') return date.slice(0, 4) + '년';
  return slashDay(date) + (time ? ' ' + time.slice(0, 5) : '');
}
const folderTitle = (data: OrganizeData, id: string | null) => id ? data.getFolders().find(f => f.id === id && !f.deleted_at)?.title ?? '' : '';

export type UnderCandidate =
  | { kind: 'task'; id: string; title: string; meta: string; rank: 0 | 1 | 2 | 3 }
  | { kind: 'repeat'; id: string; title: string; meta: string; why: string };

/** How many candidates show before a search narrows them (the field finds the rest). */
export const UNDER_SHOWN = 30;

/**
 * The tasks the chosen ones can go under, in the sheet's order: same day and same folder first, then same day, then same
 * folder, then the rest (nearest date first, then the list's own order). Only open top-level tasks: never one of the
 * chosen ones, a descendant of one, or the task they are already under. Repeats that fall on that day or sit in that folder
 * follow, disabled, with the reason (a repeat cannot be a 위 할 일).
 */
export function underCandidates(data: OrganizeData, ids: readonly string[], query = ''): UnderCandidate[] {
  const rows = ids.map(id => live(data, id)).filter((r): r is TuTask => !!r);
  if (!rows.length) return [];
  // The day to rank by: a 하위 할 일's own date when it has one (Codex detail-move P1 1), else its task's.
  const top = effective(data, rows[0]);
  const root = ownDated(rows[0]) ? { ...top, do_unit: rows[0].do_unit, do_date: rows[0].do_date } : top;
  const moving = new Set(rows.map(r => r.id));
  const parents = new Set(rows.map(r => r.parent_id));
  const already = parents.size === 1 ? [...parents][0] : null;
  const below = (t: TuTask) => {
    const seen = new Set<string>();
    for (let p = t.parent_id; p && !seen.has(p); p = data.getTask(p)?.parent_id ?? null) { if (moving.has(p)) return true; seen.add(p); }
    return false;
  };
  const q = query.trim().toLowerCase();
  const hit = (title: string) => !q || title.toLowerCase().includes(q);
  const all = data.getTasks();
  const kids = (id: string) => all.filter(t => t.parent_id === id && !t.deleted_at).length;
  const sameDay = (unit: TuUnit, date: string | null) => unit === root.do_unit && date === root.do_date;
  const distance = (t: TuTask) => t.do_date && root.do_date ? Math.abs(daysBetween(root.do_date, t.do_date)) : Infinity;
  const tasks = all.filter(t => !t.deleted_at && !t.parent_id && t.status === 'open' && !moving.has(t.id) && t.id !== already && !below(t) && hit(t.title))
    .map(t => {
      const day = sameDay(t.do_unit, t.do_date), folder = t.folder_id === root.folder_id;
      const rank = (day && folder ? 0 : day ? 1 : folder ? 2 : 3) as 0 | 1 | 2 | 3;
      const n = kids(t.id);
      return { t, rank, meta: [longWhen(t.do_unit, t.do_date, t.do_time), folderTitle(data, t.folder_id), n ? '하위 ' + n : ''].filter(Boolean).join(' · ') };
    })
    .sort((a, b) => a.rank - b.rank || distance(a.t) - distance(b.t) || compareOrder(a.t, b.t))
    .map(({ t, rank, meta }): UnderCandidate => ({ kind: 'task', id: t.id, title: name(t.title), meta, rank }));
  const day = root.do_unit === 'day' ? root.do_date : null;
  const repeats = data.getRepeats().filter(r => !r.deleted_at && hit(r.title)
    && ((root.folder_id !== null && r.folder_id === root.folder_id) || (!!day && occurrencesBetween(r, day, day).length > 0)))
    .slice(0, 5)
    .map((r): UnderCandidate => ({ kind: 'repeat', id: r.id, title: name(r.title), meta: UNDER_REPEAT_WHY, why: UNDER_REPEAT_WHY }));
  return [...tasks, ...repeats];
}

export type UnderPreviewRow = { key: 'when' | 'folder' | 'timetable'; label: string; value: string;
  /** A small line under the value ('날짜를 빼면 위 할 일 날짜를 따라가요'). */
  note?: string };
/** 12/4 rule A (mockup s8): under a kept date. */
export const KEPT_NOTE = '날짜를 빼면 위 할 일 날짜를 따라가요';
/** "12/9 화 15:00" (a day), else as shortWhen. */
function keptWhen(unit: TuUnit, date: string | null, time: string | null): string {
  if (unit !== 'day' || !date) return shortWhen(unit, date, time);
  return slashDay(date) + ' ' + WEEKDAY[weekday(date) - 1] + (time ? ' ' + time.slice(0, 5) : '');
}
export type UnderPreview = { rows: UnderPreviewRow[]; button: string; done: string; sub: string };
/**
 * What changes before it is sent (mockup ⑥): 날짜·시간 (a 하위 할 일 follows its task; a time goes), 폴더, 시간표 (a timed
 * task leaves its slot), the primary button's words and the notice after it.
 */
export function underPreview(data: OrganizeData, ids: readonly string[], targetId: string): UnderPreview {
  const target = live(data, targetId);
  if (!target) throw new RangeError('그 할 일을 찾을 수 없어요.');
  const rows = ids.map(id => live(data, id)).filter((r): r is TuTask => !!r);
  const to = shortWhen(target.do_unit, target.do_date);
  // A 하위 할 일 with its own date keeps its date and time (organize nestUnderOps, Codex detail-move P1 1). 12/4 rule A (mockup
  // subtask-rule-a-v2 s8): a task keeps its day and time too, unless it has none or the new task's own; the others follow.
  const keeps = (r: TuTask) => ownDated(r) || (!r.parent_id && !!keptUnder(r, target));
  const own = rows.filter(keeps);
  const timed = rows.filter(r => !r.parent_id && r.do_time && !keeps(r));
  const one = rows.length === 1 ? rows[0] : null;
  const from = one ? effective(data, one) : null;
  const when = one && from
    ? (ownDated(one) ? '따로 정한 ' + shortWhen(one.do_unit, one.do_date, one.do_time) + ' 그대로'
      : keeps(one) ? keptWhen(one.do_unit, one.do_date, one.do_time) + ' 그대로'
      : (one.parent_id ? '위를 따라 ' + shortWhen(from.do_unit, from.do_date) : shortWhen(one.do_unit, one.do_date, one.do_time)) + ' → 위를 따라 ' + to)
    : !own.length ? rows.length + '개 모두 위를 따라 ' + to
      : own.length === rows.length ? rows.length + '개 모두 따로 정한 날짜 그대로'
        : (rows.length - own.length) + '개는 위를 따라 ' + to + ', ' + own.length + '개는 따로 정한 날짜 그대로';
  const toFolder = folderTitle(data, target.folder_id) || '폴더 없음';
  const fromFolders = new Set(rows.map(r => effective(data, r).folder_id));
  const folder = fromFolders.size === 1 && fromFolders.has(target.folder_id) ? toFolder + ' 그대로'
    : fromFolders.size === 1 ? (folderTitle(data, [...fromFolders][0]) || '폴더 없음') + ' → ' + toFolder
      : '모두 ' + toFolder;
  const timetable = !timed.length ? '바뀌는 것 없어요'
    : one ? timed[0].do_time!.slice(0, 5) + ' 칸에서 빠져요'
      : '시간이 있던 ' + timed.length + '개가 빠져요';
  const t = name(target.title);
  return {
    rows: [
      { key: 'when', label: '날짜·시간', value: when + (timed.length ? ' (시간 없음)' : ''), ...(own.length ? { note: KEPT_NOTE } : {}) },
      { key: 'folder', label: '폴더', value: folder },
      { key: 'timetable', label: '시간표', value: timetable },
    ],
    button: t + ' 아래로 옮기기',
    done: '‘' + t + '’ 아래로 옮겼어요',
    sub: one ? '“' + name(one.title) + '”' : rows.length + '개',
  };
}

export type UnderCommand = { ops: TuOp[]; snack: { text: string; sub: string; undo: { firstOpId: string }; track: string[]; pending: string } };
/**
 * The command and its notice. Throws the 결정 #7 notice for a task that has subtasks; null when the target cannot take
 * them (organize v1's canNestUnder) or nothing would change.
 */
export function underCommand(data: OrganizeData, ids: readonly string[], targetId: string, today: string): UnderCommand | null {
  if (underBlocked(data.getTasks(), ids)) throw new RangeError(UNDER_BLOCK);
  const ops = subChosenOps(data, ids, targetId, today);
  if (!ops || !ops.length) return null;
  const p = underPreview(data, ids, targetId);
  // 저장 믿음 (Codex detail-move P2 6): the notice waits on every row the command touches and says 옮겼어요 only once the
  // server took it; a refusal reads '저장하지 못했어요 · 저장 상태' (D4Snackbar).
  const track = [...new Set(ops.map(op => op.id))];
  return { ops, snack: { text: p.done, sub: p.sub, undo: { firstOpId: ops[0].opId }, track, pending: '옮기는 중이에요' } };
}

/** The sheet's question: "‘업체 견적 받기’를 어느 할 일 아래에 둘까요?" / "고른 3개를 …". */
export function underQuestion(data: OrganizeData, ids: readonly string[]): string {
  const rows = ids.map(id => live(data, id)).filter((r): r is TuTask => !!r);
  if (rows.length === 1) { const t = name(rows[0].title); return '‘' + t + '’' + eulReul(t) + ' 어느 할 일 아래에 둘까요?'; }
  return '고른 ' + rows.length + '개를 어느 할 일 아래에 둘까요?';
}

// --- 묶음 3 Codex r1 FIX 3 (12/2): the [고르기] bar's 날짜 and 폴더 show what changes first, like 하위로 (mockup ⑥) ---
/** 폴더: the chosen tasks go into `folderId` (null = 폴더 없음); their dates and times stay. */
export function chosenFolderPreview(data: OrganizeData, ids: readonly string[], folderId: string | null, toTitle?: string): UnderPreview {
  const rows = ids.map(id => live(data, id)).filter((r): r is TuTask => !!r);
  const one = rows.length === 1 ? rows[0] : null;
  const to = toTitle || folderTitle(data, folderId) || '폴더 없음';
  const from = new Set(rows.map(r => effective(data, r).folder_id));
  const folder = from.size === 1 && from.has(folderId) ? to + ' 그대로'
    : from.size === 1 ? (folderTitle(data, [...from][0]) || '폴더 없음') + ' → ' + to
      : (one ? '' : rows.length + '개 모두 ') + to;
  const timed = rows.filter(r => !r.parent_id && r.do_time).length;
  return {
    rows: [
      { key: 'when', label: '날짜·시간', value: '그대로예요' },
      { key: 'folder', label: '폴더', value: folder },
      { key: 'timetable', label: '시간표', value: timed ? '시간이 있는 ' + timed + '개도 그 시간 그대로예요' : '바뀌는 것 없어요' },
    ],
    button: (one ? '' : rows.length + '개를 ') + to + '로 옮기기',
    done: to + '로 옮겼어요',
    sub: one ? '“' + name(one.title) + '”' : rows.length + '개',
  };
}

/**
 * 날짜: the chosen tasks move to `when` (MoveSheet's pick: a time is kept unless one was picked; a week or month has none).
 * Folders stay.
 */
export function chosenDatePreview(data: OrganizeData, ids: readonly string[], when: { do_unit: TuUnit; do_date: string | null; do_time?: string | null }): UnderPreview {
  const rows = ids.map(id => live(data, id)).filter((r): r is TuTask => !!r);
  const one = rows.length === 1 ? rows[0] : null;
  const timeOf = (r: TuTask) => when.do_unit !== 'day' ? null : when.do_time === undefined ? r.do_time : when.do_time;
  const to = one ? shortWhen(when.do_unit, when.do_date, timeOf(one)) : shortWhen(when.do_unit, when.do_date, when.do_time ?? null);
  // 12/4 rule A: a 하위 할 일 that follows its task says so on the left; it gets `to` as its own date.
  const from = (r: TuTask) => {
    if (!r.parent_id || ownDated(r)) return shortWhen(r.do_unit, r.do_date, r.do_time);
    const top = effective(data, r);
    return '위를 따라 ' + shortWhen(top.do_unit, top.do_date);
  };
  const whenText = one ? from(one) + ' → ' + to : rows.length + '개 모두 ' + to;
  const lost = rows.filter(r => r.do_time && !timeOf(r)).length;
  const kept = rows.filter(r => r.do_time && timeOf(r)).length;
  const folders = new Set(rows.map(r => effective(data, r).folder_id));
  return {
    rows: [
      { key: 'when', label: '날짜·시간', value: whenText },
      { key: 'folder', label: '폴더', value: folders.size === 1 ? (folderTitle(data, [...folders][0]) || '폴더 없음') + ' 그대로' : '그대로예요' },
      { key: 'timetable', label: '시간표', value: lost ? (one ? '시간 칸에서 빠져요' : '시간이 있던 ' + lost + '개가 빠져요')
        : kept ? (one ? '같은 시간 칸으로 옮겨요' : '시간이 있는 ' + kept + '개는 같은 시간 칸으로 옮겨요') : '바뀌는 것 없어요' },
    ],
    button: (one ? '' : rows.length + '개를 ') + (when.do_unit === 'day' && when.do_date ? monthDay(when.do_date) : shortWhen(when.do_unit, when.do_date))
      + (when.do_unit === 'none' ? '으로' : '로') + ' 옮기기',
    done: '옮겼어요',
    sub: one ? '“' + name(one.title) + '”' : rows.length + '개',
  };
}
