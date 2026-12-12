// F6 할 일에서 Flow 보내기 (12/5; research/GEMINI-F6-20261204.md §1–6 + 총괄 판단, mockup style-mockup/flow-task-send-v2.html,
// user decision 12/4 option A): one task with 하위 할 일 → the same v1.4 Flow draft folderToFlowV14 makes (FlowDraftV14 and
// its plan text, planTextOf), one level deep. Pure: no clock, no storage, no network, no screen. Loaded only from the send
// sheet (FlowSendSheet, React.lazy), never on the first load.
//
// ONE RULE (기획 §2): every live 하위 할 일 is a step. Rule A: one with a date of its own (ownDated) is counted from one 기준 날;
// one that follows its task (no date of its own) goes as a step without a date, at the end ('날짜 없음'). Its own 하위 할 일 go
// as the step's 하위 항목 (subchecks), as in a folder send.
//
// 기준 날 (기획 §3, mockup v2 ②③; no question screen): the task's 마감 ('마감 12/20', steps D-N) → else the first day among
// its 하위 할 일 ('시작 날 11/30', steps 당일 · N일 뒤) → else 날짜 없이 (order only). [날짜 없이] is offered beside the first
// chip whenever a 하위 할 일 has a date. The task's own day is not a 기준 날 (the brief's order: 마감 → 첫 하위 → 날짜 없이).
//
// 끝낸 하위 할 일 (user 12/4 option A): they go by default, as open steps (a step has no done mark), and each row has its own
// switch (rowsOff). `status` is read only to mark a row 끝냄 on this device; it never reaches the draft.
//
// PRIVACY (folder-to-flow §2 contract): the draft is built field by field from an allowlist — titles, day gaps from the 기준 날,
// the 기준 날's name. Never sent: real dates (the 기준 날's date and every row date are LOCAL), times (dropped), memos, places,
// costs, links, 준비물, records, progress, ids (step ids are step-N), the origin Flow's name.
import { daysBetween, isTuDate } from '../compute/dates';
import { ownDated } from '../compute/subtask-own';
import { compareOrder } from '../model/sort-key';
import type { TuTask } from '../model/types';
import { planTextOf, stepDateWords, type FlowSendOrigin, type FlowSendTask } from './folder-to-flow';
import { lineStepIds } from './link-update';
import { FLOW_V14_LIMITS, type FlowAnchorDef, type FlowDraftV14, type FlowStepV14 } from './types';

export type TaskSendTask = FlowSendTask & { status?: TuTask['status'] };
export type TaskToFlowInput = {
  /** The task the sheet was opened from (a top task or a 하위 할 일 with 하위 할 일 of its own). */
  task: TaskSendTask;
  /** The store's tasks; only live rows under `task` are read. */
  tasks: readonly TaskSendTask[];
  /** FlowState.imports: the one for the task's folder (not undone) names the Flow it came from (local only). */
  imports?: readonly FlowSendOrigin[];
};
export type TaskSendBasis = 'due' | 'start' | 'none';
export type TaskToFlowOptions = {
  /** 기준 날 칩: the first chip ('due' or 'start', whichever the task offers) or 'none'. Anything else: the default. */
  basis?: TaskSendBasis;
  /** 하위 할 일 ids turned off (줄마다 끄기). */
  rowsOff?: readonly string[];
  /** The Flow's title (default: the task's title). */
  title?: string;
  /**
   * 첫 판 2 고침 (LINK_SAME_ADDRESS on): each step takes its own line's id (link-update lineStepIds) in place of its place
   * number; `was` is the link's live 판's steps, when there is one. Unset: step-1, step-2, … as before.
   */
  lineIds?: { was: readonly { id: string; title: string }[] | null };
};
export type TaskSendShape = 'dates' | 'undated' | 'empty';
export type TaskSendRow = {
  /** The 하위 할 일 id: the switch key. Local only. */
  key: string;
  title: string;
  on: boolean;
  /** The draft step it became, or null when it does not go. */
  stepId: string | null;
  /** 끝낸 하위 할 일 (shown with '끝냄'; goes as an open step). */
  done: boolean;
  /** Its own day (rule A ownDated; a week or month counts from its first day) and 마감 — LOCAL, never sent. */
  date: string | null;
  due: string | null;
  /** Its own time ('10:30'): never sent; the sheet says it is left out. */
  time: string | null;
  /** Days from the 기준 날 (date, else 마감), or null without a 기준 날 or a date. */
  offset: number | null;
  /** 1-based place among the steps that go (null when off). */
  order: number | null;
  /** The chip on its row: 'D-20' · 'D-day' · 'D+3' (마감), '당일' · '6일 뒤' (시작 날), '순서 2' (날짜 없이), '' (날짜 없음). */
  whenText: string;
};
export type TaskSendIssue = { why: 'step-limit' | 'period-as-day' | 'text-too-long'; key?: string };
export type TaskSendResult = {
  shape: TaskSendShape;
  basis: TaskSendBasis;
  /** The first 기준 날 chip ('마감 12/20' / '시작 날 11/30'); null when no 하위 할 일 has a date. LOCAL. */
  first: { basis: 'due' | 'start'; date: string } | null;
  draft: FlowDraftV14;
  planText: string;
  rows: TaskSendRow[];
  counts: {
    steps: number; dated: number; undated: number; off: number;
    done: { all: number; on: number };
    /** Rows that have a time of their own (left out). */
    times: number;
  };
  /** The name of the Flow the task's folder was taken from ('이사'), shown as '‘이사’ Flow 일부'. LOCAL. */
  origin: string | null;
  issues: TaskSendIssue[];
};

/** The 기준 날's name the receiver is asked for. */
export const TASK_SEND_ANCHOR_LABEL: Record<'due' | 'start', string> = { due: '마감', start: '시작 날' };
const SUBCHECK_TOTAL = 500;
const PLAN_TEXT_MAX = 20000;

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let out = '';
  for (const ch of s) { if (out.length + ch.length > max) break; out += ch; }
  return out;
}
const oneLine = (s: unknown, max: number) => clip(String(s ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim(), max);
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const migrated = (t: FlowSendTask) => plain(t.repeat_from) && t.repeat_from.migration_series === t.id;
const clockOf = (x: unknown): string | null => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d/.test(x) ? x.slice(0, 5) : null;

/** The chip words of a row ('D-20', '당일', '6일 뒤', '순서 2'). */
export function taskSendWhenText(basis: TaskSendBasis, offset: number | null, order: number | null, dueOnly = false): string {
  if (basis === 'none') return order ? `순서 ${order}` : '';
  if (offset === null) return '';
  const words = basis === 'due'
    ? (offset === 0 ? 'D-day' : offset < 0 ? `D${offset}` : `D+${offset}`)
    : (offset === 0 ? '당일' : offset > 0 ? `${offset}일 뒤` : `${-offset}일 전`);
  return dueOnly ? `${words}까지` : words;
}

/** The live 하위 할 일 right under `parentId`, in their order. */
function liveKids(tasks: readonly TaskSendTask[], parentId: string): TaskSendTask[] {
  return tasks.filter(t => t && t.parent_id === parentId && !t.deleted_at && !migrated(t)).sort(compareOrder);
}

/** The send of one task (see the top). Call again on every switch the sheet changes. */
export function taskToFlowV14(input: TaskToFlowInput, options: TaskToFlowOptions = {}): TaskSendResult {
  const issues: TaskSendIssue[] = [];
  const issue = (why: TaskSendIssue['why'], key?: string) => { if (!issues.some(i => i.why === why && i.key === key)) issues.push(key ? { why, key } : { why }); };
  const rowsOff = new Set((options.rowsOff ?? []).filter(k => typeof k === 'string'));
  const task = input.task;

  // The steps: the live 하위 할 일 right under the task. Deeper ones are the step's 하위 항목 (titles only).
  const subtitles = (rootId: string): string[] => {
    const out: string[] = [], seen = new Set([task.id, rootId]);
    const walk = (id: string) => {
      for (const c of liveKids(input.tasks, id)) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const title = oneLine(c.title, 2000);
        if (title) out.push(title);
        walk(c.id);
      }
    };
    walk(rootId);
    return out;
  };
  type Row = { t: TaskSendTask; title: string; date: string | null; due: string | null; time: string | null; checks: string[] };
  const rows: Row[] = liveKids(input.tasks, task.id).map(t => {
    const dated = ownDated(t) && t.do_unit !== 'year' && isTuDate(t.do_date);
    if (dated && (t.do_unit === 'week' || t.do_unit === 'month')) issue('period-as-day', t.id);
    return {
      t, title: oneLine(t.title, 2000) || '할 일',
      date: dated ? t.do_date : null, due: isTuDate(t.due_date) ? t.due_date : null,
      time: dated && t.do_unit === 'day' ? clockOf(t.do_time) : null,
      checks: subtitles(t.id),
    };
  });

  // 기준 날: 마감 → the first day among the 하위 할 일 (else their first 마감) → 날짜 없이.
  const anyDate = rows.some(r => r.date || r.due);
  const shape: TaskSendShape = !rows.length ? 'empty' : anyDate ? 'dates' : 'undated';
  let first: TaskSendResult['first'] = null;
  if (shape === 'dates') {
    if (isTuDate(task.due_date)) first = { basis: 'due', date: task.due_date };
    else {
      const days = rows.map(r => r.date).filter((d): d is string => !!d).sort();
      const dues = rows.map(r => r.due).filter((d): d is string => !!d).sort();
      const day = days[0] ?? dues[0];
      if (day) first = { basis: 'start', date: day };
    }
  }
  const basis: TaskSendBasis = !first || options.basis === 'none' ? 'none' : first.basis;
  const anchorDate = basis === 'none' ? null : first!.date;

  // Send order (mockup v2 ②): steps with a day by day, then the rest in the task's order.
  const position = (r: Row) => r.date ?? r.due;
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const pa = position(a.r), pb = position(b.r);
    if (pa && pb && pa !== pb) return pa < pb ? -1 : 1;
    if (!!pa !== !!pb) return pa ? -1 : 1;
    return a.i - b.i;
  }).map(x => x.r);

  // The draft, field by field (allowlist).
  const steps: FlowStepV14[] = [];
  const outRows: TaskSendRow[] = [];
  let subchecks = 0;
  const lineIds = options.lineIds
    ? lineStepIds(task.id, sorted.filter(r => !rowsOff.has(r.t.id)).map(r => ({ key: r.t.id, title: r.title })), options.lineIds.was) : null;
  for (const r of sorted) {
    const on = !rowsOff.has(r.t.id);
    const offset = anchorDate && r.date ? daysBetween(anchorDate, r.date) : anchorDate && r.due ? daysBetween(anchorDate, r.due) : null;
    const dueOffset = anchorDate && r.due ? daysBetween(anchorDate, r.due) : null;
    let stepId: string | null = null, order: number | null = null;
    if (on) {
      const n = steps.length + 1;
      stepId = lineIds ? lineIds[n - 1] : `step-${n}`;
      order = n;
      const dayOffset = anchorDate && r.date ? daysBetween(anchorDate, r.date) : null;
      const step: FlowStepV14 = {
        id: stepId, title: r.title, description: '', completion: '', sourceUrl: '', caution: '',
        when: dayOffset !== null ? { unit: 'day', offset: dayOffset } : { unit: 'none', offset: 0 },
        time: null, dueOffset,
        subchecks: r.checks.map((title, i) => ({ id: `check-${lineIds ? stepId!.slice(5) : n}-${i + 1}`, title })),
        repeat: null,
        ...(dayOffset !== null || dueOffset !== null ? { anchorKey: 'm1' } : {}),
      };
      subchecks += 1 + step.subchecks.length;
      steps.push(step);
    }
    outRows.push({
      key: r.t.id, title: r.title, on, stepId, done: r.t.status === 'done', date: r.date, due: r.due, time: r.time,
      offset, order, whenText: taskSendWhenText(basis, offset, order, !r.date && !!r.due),
    });
  }
  if (steps.length > FLOW_V14_LIMITS.steps || subchecks > SUBCHECK_TOTAL) issue('step-limit');

  const anchors: FlowAnchorDef[] = basis === 'none' ? [] : [{ key: 'm1', label: TASK_SEND_ANCHOR_LABEL[basis] }];
  const draft: FlowDraftV14 = {
    title: oneLine(options.title ?? task.title, 100) || '이름 없는 Flow',
    summary: '',
    authorLabel: '',
    source: { kind: 'mine', label: '', url: '' },
    anchor: 'first',
    steps,
    ...(anchors.length ? { anchors } : {}),
  };
  const planText = planTextOf(draft);
  if ([...planText].length > PLAN_TEXT_MAX) issue('text-too-long');

  const run = task.folder_id ? (input.imports ?? []).find(i => i && i.folderId === task.folder_id && !i.undone) ?? null : null;
  const onRows = outRows.filter(r => r.on);
  return {
    shape, basis, first, draft, planText, rows: outRows,
    counts: {
      steps: steps.length,
      dated: onRows.filter(r => r.date || r.due).length,
      undated: onRows.filter(r => !r.date && !r.due).length,
      off: outRows.length - onRows.length,
      done: { all: outRows.filter(r => r.done).length, on: onRows.filter(r => r.done).length },
      times: outRows.filter(r => r.time).length,
    },
    origin: run ? oneLine(run.flow.title, 100) || null : null,
    issues,
  };
}

/** The receiver-side date words of each step that goes ('마감 20일 전'), for the sheet's live preview (from the draft only). */
export function taskSendPreviewWords(result: Pick<TaskSendResult, 'draft'>): Map<string, string> {
  return new Map(result.draft.steps.map(s => [s.id, stepDateWords(result.draft, s)]));
}
