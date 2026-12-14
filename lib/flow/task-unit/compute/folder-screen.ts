// 묶음 3 r2 폴더를 연 화면 (FOLDER-SCREEN-v1, 12/2): what the opened folder shows, worked out without React so it can be
// tested as is — the name line's badges and 7-day dots, the repeat-rule box, the Flow step box, and the 다음 할 일 date groups
// (답 11: more than 10 → 오늘 · 이번 주 · 다음 주 · N월 안에 · 나중, 오늘 and 이번 주 open, '모두 펼치기 / 모두 접기').
import { addDays, isTuDate, weekday } from './dates';
import { ownDatedSubtasks } from './subtask-own';
import { eventsOn } from './event-day';
import { isEventRow } from '../model/event-read';
import { compareOrder } from '../model/sort-key';
import { slashDay } from './today-d4';
import { nextOpenRepeatDay, recent7Window } from './folder-journey';
import type { OpenNextItem } from './folder-journey-open';
import { ruleLabel } from '../repeat/engine';
import { stepDate } from '../flow/projection';
import type { FlowImport } from '../flow/api';
import type { FlowPublicV14 } from '../flow/types';
import { planAnchorName } from '../flow/plan-anchor-name';
import type { TuDayRecord, TuFolder, TuOccurrence, TuRepeat, TuTask } from '../model/types';

/** More open items than this → date groups (답 11). */
export const NEXT_GROUP_THRESHOLD = 10;
/** Without groups: rows shown before '남은 일 N개 ›'. */
export const NEXT_FLAT_LIMIT = 5;
/** 이번 주 shows this many rows, then 'N개 더'. */
export const WEEK_PREVIEW = 3;

export type NextGroupKey = 'today' | 'week' | 'nextWeek' | 'month' | 'later';
export type NextGroup = { key: NextGroupKey; label: string; items: OpenNextItem[] };
/** Groups open at first (답 11: 오늘 · 이번 주만 펼침). */
export const NEXT_GROUPS_OPEN: readonly NextGroupKey[] = ['today', 'week'];

/** The Sunday ending the Monday–Sunday week that holds `day`. */
function weekEnd(day: string): string {
  return addDays(day, 7 - weekday(day));
}

/** Which date group an open item falls in. Late or undated-but-period items count where they must be done. */
export function nextGroupKey(item: Pick<OpenNextItem, 'date' | 'unit' | 'late'>, today: string): NextGroupKey {
  const date = item.date;
  if (!date || item.unit === 'none' || !isTuDate(date)) return 'later';
  if (item.late || date <= today) {
    if (item.unit === 'day' || item.late) return 'today';
    // A week or month that has already begun: this week's work, or this month's.
    return item.unit === 'week' ? 'week' : 'month';
  }
  const thisWeek = weekEnd(today), nextWeek = addDays(thisWeek, 7);
  if (date <= thisWeek) return 'week';
  if (date <= nextWeek) return 'nextWeek';
  if (date.slice(0, 7) === today.slice(0, 7)) return 'month';
  return 'later';
}

/** The 다음 할 일 groups in screen order; empty groups are left out. */
export function nextGroups(items: readonly OpenNextItem[], today: string): NextGroup[] {
  const month = Number(today.slice(5, 7));
  const order: { key: NextGroupKey; label: string }[] = [
    { key: 'today', label: '오늘' },
    { key: 'week', label: '이번 주' },
    { key: 'nextWeek', label: '다음 주' },
    { key: 'month', label: month + '월 안에' },
    { key: 'later', label: '나중' },
  ];
  const by = new Map<NextGroupKey, OpenNextItem[]>();
  for (const item of items) {
    const key = nextGroupKey(item, today);
    const list = by.get(key);
    if (list) list.push(item); else by.set(key, [item]);
  }
  return order.filter(g => by.has(g.key)).map(g => ({ ...g, items: by.get(g.key)! }));
}

export type NextView =
  | { kind: 'flat'; items: OpenNextItem[]; more: number }
  | { kind: 'groups'; groups: NextGroup[] };

/** 10 or fewer → a flat list (first NEXT_FLAT_LIMIT, then '남은 일 N개 ›'); more → date groups. */
export function nextView(items: readonly OpenNextItem[], today: string): NextView {
  if (items.length <= NEXT_GROUP_THRESHOLD) {
    return { kind: 'flat', items: items.slice(0, NEXT_FLAT_LIMIT), more: Math.max(0, items.length - NEXT_FLAT_LIMIT) };
  }
  return { kind: 'groups', groups: nextGroups(items, today) };
}

export type FolderRhythm = { dots: { date: string; on: boolean; today: boolean }[]; count: number; text: string };

/**
 * 최근 7일 리듬 (이름 아래): a day is on when a task in the folder was finished, a repeat round done, or a record kept that
 * day. The count is what was finished in those 7 days (tasks + repeat rounds); a folder with nothing yet says so.
 */
export function folderRhythm(input: {
  tasks: readonly TuTask[]; occurrences: readonly TuOccurrence[]; dayRecords: readonly TuDayRecord[]; today: string;
}): FolderRhythm {
  const days = recent7Window(input.today);
  const first = days[0], last = days[days.length - 1];
  const inWindow = (d: unknown): d is string => isTuDate(d) && d >= first && d <= last;
  const on = new Set<string>();
  let count = 0;
  for (const t of input.tasks) {
    if (t.deleted_at || t.status !== 'done' || !inWindow(t.done_on)) continue;
    on.add(t.done_on); if (!t.parent_id) count++;
  }
  for (const o of input.occurrences) {
    if (o.deleted_at || o.status !== 'done' || !inWindow(o.day)) continue;
    on.add(o.day); count++;
  }
  for (const r of input.dayRecords) if (!r.deleted_at && inWindow(r.day)) on.add(r.day);
  return {
    dots: days.map(date => ({ date, on: on.has(date), today: date === input.today })),
    count,
    text: count ? `최근 7일 ${count}개` : on.size ? `최근 7일 기록 ${on.size}일` : '최근 7일 끝낸 일 없음',
  };
}

export type RepeatBoxRow = { id: string; title: string; rule: string; day: string | null; text: string };

/** 반복 규칙 상자: each running repeat in the folder — '매일 물 마시기', next round and how many of the last 7 days were done. */
export function repeatBoxRows(repeats: readonly TuRepeat[], occurrences: readonly TuOccurrence[], today: string): RepeatBoxRow[] {
  const days = recent7Window(today);
  return repeats.filter(r => !r.deleted_at && !r.stopped_on).map(r => {
    const occs = occurrences.filter(o => !o.deleted_at && o.repeat_id === r.id);
    const day = nextOpenRepeatDay(r, occs, today);
    const done = new Set(occs.filter(o => o.status === 'done' && days.includes(o.day)).map(o => o.day)).size;
    const when = !day ? '다음 회차 없음' : day === today ? '오늘' : slashDay(day) + ' ' + '월화수목금토일'[weekday(day) - 1];
    return { id: r.id, title: r.title, rule: ruleLabel(r.rule), day, text: when + (done ? ` · 최근 7일 ${done}회` : '') };
  });
}

/** The name and day a Flow folder (or a folder with an end) counts from: 기준일 for an imported Flow, else 끝나는 날. */
export function folderAnchor(folder: TuFolder, run?: Pick<FlowImport, 'anchor' | 'flow'>): { name: string | null; date: string | null } {
  const source = folder.source;
  const imported = !!source && typeof source === 'object' && !Array.isArray(source) && typeof source.import_id === 'string';
  const migrated = imported && isTuDate(source.anchor_date) ? source.anchor_date : null;
  const date = run ? run.anchor : folder.end_date ?? migrated;
  const saved = imported || run ? folder.ext.baseName : folder.ext.endName;
  const name = typeof saved === 'string' ? saved.trim() : '';
  const label = (run?.flow as FlowPublicV14 | undefined)?.anchors?.[0]?.label;
  const original = (typeof label === 'string' && label.trim()) || planAnchorName(run?.flow.planText);
  return { name: name || original || (run?.flow.anchor === 'first' ? '시작하는 날' : null), date: isTuDate(date) ? date : null };
}

export type FlowStepBox = {
  total: number;
  current: { index: number; title: string } | null;
  next: { index: number; title: string; date: string | null } | null;
};

/**
 * Flow 단계 상자 (가져온 Flow 폴더): '지금 N단계 · 이름' is the first step that still has an open task or repeat; the next step
 * after it with something open gives '다음 단계 … 날짜'. All done → current is null.
 */
export function flowStepBox(run: Pick<FlowImport, 'anchor' | 'flow' | 'items'>, tasks: readonly TuTask[], repeats: readonly TuRepeat[]): FlowStepBox {
  const steps = run.flow.steps;
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const repeatById = new Map(repeats.map(r => [r.id, r]));
  const openStep = (stepId: string) => run.items.some(item => {
    if (item.stepId !== stepId) return false;
    if (item.kind === 'task') { const t = taskById.get(item.id); return !!t && !t.deleted_at && t.status === 'open'; }
    const r = repeatById.get(item.id); return !!r && !r.deleted_at && !r.stopped_on;
  });
  const firstDate = (stepId: string, fallback: string | null) => {
    let best: string | null = null;
    for (const item of run.items) {
      if (item.stepId !== stepId || item.kind !== 'task') continue;
      const t = taskById.get(item.id);
      if (t && !t.deleted_at && t.status === 'open' && isTuDate(t.do_date) && (!best || t.do_date < best)) best = t.do_date;
    }
    return best ?? fallback;
  };
  let current: FlowStepBox['current'] = null, next: FlowStepBox['next'] = null;
  for (let i = 0; i < steps.length; i++) {
    if (!openStep(steps[i].id)) continue;
    if (!current) { current = { index: i + 1, title: steps[i].title }; continue; }
    let planned: string | null = null;
    try { planned = stepDate(steps[i], run.anchor); } catch { planned = null; }
    next = { index: i + 1, title: steps[i].title, date: firstDate(steps[i].id, planned) };
    break;
  }
  return { total: steps.length, current, next };
}

export type MonthCell = { date: string; inMonth: boolean; tasks: TuTask[] };

/**
 * PC 폴더 달력 (FOLDER-SCREEN-v1 4): Monday-first weeks covering `month` (YYYY-MM), each day with the folder's top-level
 * one-day tasks on it (open first, then done; deleted and dateless ones left out).
 */
export function monthGrid(month: string, tasks: readonly TuTask[]): MonthCell[] {
  const first = month + '-01';
  const start = addDays(first, 1 - weekday(first));
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const end = addDays(last, 7 - weekday(last));
  const byDay = new Map<string, TuTask[]>();
  for (const t of tasks) {
    if (t.deleted_at || t.parent_id || isEventRow(t) || t.do_unit !== 'day' || !isTuDate(t.do_date) || t.do_date < start || t.do_date > end) continue;
    const list = byDay.get(t.do_date);
    if (list) list.push(t); else byDay.set(t.do_date, [t]);
  }
  // Rule A (12/4): live non-skipped own-dated subtasks join the folder month calendar (undated/orphaned/skipped stay out).
  for (const s of ownDatedSubtasks(tasks)) {
    const t = s.task;
    if (isEventRow(t) || t.do_unit !== 'day' || !isTuDate(t.do_date) || t.do_date < start || t.do_date > end) continue;
    const list = byDay.get(t.do_date);
    if (list) list.push(t); else byDay.set(t.do_date, [t]);
  }
  // 일정 줄 (Codex 5차 1): an 일정 is on every day of its span (eventsOn, the one rule; the caller passes this folder's rows).
  for (const [d, list] of eventsOn(tasks, start, end)) { const at = byDay.get(d); if (at) at.push(...list); else byDay.set(d, [...list]); }
  const cells: MonthCell[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    // sort_key in code point order (compareOrder), never localeCompare (sim-loopa P0 1).
    const list = (byDay.get(d) ?? []).sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || compareOrder(a, b));
    cells.push({ date: d, inMonth: d.slice(0, 7) === month, tasks: list });
  }
  return cells;
}
