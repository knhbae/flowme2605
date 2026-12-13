// Flow 보내기 F1 (planning FLOW-WRITE-SEND-PLAN-v2.md §2, §3, §5-2, §5-3, §6-1, §9 F1; 12/4): one v1.4 folder → the Flow
// draft it sends (FlowDraftV14) and the same plan as v1.4 plan text. Pure: no clock, no storage, no network, no screen.
//
// ═══════════════════════ Contract for F2 (FlowSendSheet, Neon) ═══════════════════════
// Load this module lazily from the send sheet (dynamic import). Never import it from the Today screen or anything on the
// first load: it pulls in the plan reader (read/plan, read/to-draft) and the repeat engine.
//
// Call  folderToFlowV14(input, options) → FlowSendResult  again on every switch the sheet changes (it is cheap and pure).
//
// INPUT (FolderToFlowInput): what the store already holds. Rows of other folders may be in the lists; only this folder's
// live rows are read.
//   folder    { id, title, ext }  ext.sections = the 묶음 list [{key, label}] (FolderV2Detail readSectionDefs)
//   tasks     store tasks (TuTask; only the fields in FlowSendTask are read)
//   repeats   store repeats (TuRepeat; FlowSendRepeat fields)
//   imports   FlowState.imports: the one for this folder (not undone) tells which rows came from a Flow
//   sections  the 묶음 list when folder.ext has none (the run's Flow ext sections)
//
// OPTIONS (FolderToFlowOptions): every key optional; the defaults are the plan's defaults.
//   basis        'first' | 'last' | 'none'   날짜 기준 칩, folders with no 이정표 only (shape 'dates'); default 'first'
//   basisLabel   기준 날 이름 for 'first'/'last' (default '첫날' / '마지막 날')
//   rowsOff      row keys turned off (내가 쓰거나 고친 일 1탭 끄기, any 줄 끄기)
//   sectionsOff  folder 묶음 keys turned off (묶음 통째로 끄기)
//   memo         '메모도 같이 보내기' (default false)
//   extras       '장소·비용·링크도 보내기' (default false)
//   valuesOff    value ids turned off one by one: `${rowKey}#memo|place|cost|links|supplies|duration`
//                (준비물·걸리는 시간 go by default and can only be turned off here)
//   linkFixed    row keys sent as 'D-N' from their 이정표 ('이정표에 잇기'; only rows with linkable: true change)
//   title, summary, authorLabel   the Flow's own words (default: the folder title, '', '' = 작성자 표시 안 함)
//
// OUTPUT (FlowSendResult):
//   SENT (the only parts that may leave the device; built field by field from an allowlist):
//     draft      FlowDraftV14 for F3's draft.create (anchors = 이정표 without dates, sections = 묶음, steps). It has no
//                planText key: the public page reads draft.planText with the old plan engine until F4.
//     planText   v1.4 plan text (계획 글 복사; readPlanText reads it back, see planTextCheck). Written from `draft` only.
//   LOCAL (row keys are task/repeat ids and dates are real dates: show them, never send them):
//     shape      'milestones' | 'dates' | 'undated' | 'empty' (기획 §3-2; 'empty' = 보내기 버튼 꺼짐). A task's day or 마감
//                makes 'dates'; a repeat's start day alone does not (every repeat has one)
//     basis      the basis used ('dates' → the chip, 'undated' → 'none', 'milestones'/'empty' → null); suggestedBasis
//     anchors    [{key, label, date}] the 이정표 with their real dates ('자동으로 빠지는 것: 실제 이삿날(12/20)')
//     sections   [{key, folderKey, label, anchorKey, rows, on}] the 묶음 that go out (key = draft key)
//     rows       FlowSendRow per row in send order: key, title, on, stepId, kind ('linked' 이어진 일 | 'fixed' 박힌 날짜
//                | 'none' 날짜 없음), whenText ('이삿날 2주 전', '12/6', …), mine ('added' 더한 일 | 'edited' 제목 고침
//                | 'own' 내 폴더 | null 원래 단계), edits, near (±30일 박힌 날짜 → 잇기 추천), linkable, linked,
//                values [{id, kind, text, on}] (memo · place · cost · links · supplies · duration)
//     counts     steps (= linked + fixed + none), linked, fixed, none, off, mine {all, on}, near, memo {all, on},
//                extras {all, on} (장소·비용·링크 items), anchors, sections
//     issues     what could not go as it is (limits, links that cannot be counted, …), never dropped silently
//   planTextCheck(draft, planText) (separate, call it when the copy sheet opens): the step ids whose plan-text line does
//   not read back the same (a title with its own date words, a rule the reader has no words for).
//
// DONE ROWS (F6, user 12/4 option A): a 끝낸 할 일 goes by default as an open step; `status` is read only for the local
// FlowSendRow.done mark (the sheet's '끝냄' tag and its own switch), never copied into the draft.
// PRIVACY (기획 §2): layer ① is never read here (done_on, percent, day records, record notes, occurrences, day
// memos, time blocks, postpone_count, notify_off, ext, groups, origin, owner/device ids); real 이정표 dates leave only
// as gaps; row ids never leave (step ids are 'step-N'); links resolve inside this folder only, so no other folder's
// words go out; memo · 장소 · 비용 · 링크 go only when their switch is on and the row's value is not turned off. Your
// folder is never written: this returns new values only.
import { daysBetween, isTuDate, periodEnd, startOfWeek } from '../compute/dates';
import { isGoal, type TuGoal } from '../model/goal';
import type { TuAnchorSeries } from '../model/anchor-series';
import { compareOrder } from '../model/sort-key';
import type { TuRepeatRule } from '../model/stage3';
import { BASE_DEPTH_LIMIT, isMilestone, readBase, readDueBase, readSection, type TuGap } from '../model/task-base';
import { readExtraTexts, readGoal } from '../model/task-extra';
import { readLinks } from '../model/task-links';
import type { TuFolder, TuRepeat, TuTask } from '../model/types';
import { occurrencesBetween } from '../repeat/engine';
import type { FlowImport } from './api';
import { lineStepIds, pasteNumbered, pasteStepId } from './link-update';
import { sectionNames } from './section-names';
import { planAnchorName } from './plan-anchor-name';
import { stepDuration, stepMemo } from './plan-ops';
import { planWordLine } from './paste-v14';
import { offsetDate, stepDate, weekSpan } from './projection';
import { readPlanText } from './read/plan';
import { planToFlowDraftV14 } from './read/to-draft';
import type { FolderOrigin, OriginStep } from './tasks';
import { FLOW_V14_LIMITS, type FlowAnchorDef, type FlowDraftV14, type FlowOffset, type FlowSectionDef, type FlowStep, type FlowStepV14, type FlowWhen } from './types';

// ───────── contract types ─────────
export type FlowSendTask = Pick<TuTask, 'id' | 'folder_id' | 'parent_id' | 'title' | 'memo' | 'sort_key' | 'do_unit' | 'do_date' | 'do_time'
  | 'due_date' | 'deleted_at' | 'own_values' | 'repeat_from'> & {
  /** F6 (12/5, user option A): read only to mark a row 끝냄 on this device (FlowSendRow.done); never reaches the draft. */
  status?: TuTask['status'];
  created_at?: TuTask['created_at'];
};
export type FlowSendRepeat = Pick<TuRepeat, 'id' | 'folder_id' | 'title' | 'memo' | 'time' | 'checklist' | 'rule' | 'start_date' | 'ends'
  | 'stopped_on' | 'deleted_at'> & { goal?: TuRepeat['goal']; own_values?: TuRepeat['own_values']; created_at?: TuRepeat['created_at'] };
export type FlowSendOriginStep = Pick<FlowStep, 'id' | 'title' | 'description' | 'completion' | 'sourceUrl' | 'caution' | 'subchecks'> &
  Partial<Pick<FlowStep, 'when' | 'dueOffset' | 'repeat'>>;
/** FlowState.imports items fit this as they are. */
export type FlowSendOrigin = Pick<FlowImport, 'folderId' | 'undone' | 'items'> & Partial<Pick<FlowImport, 'id'>> & {
  anchor?: string | null;
  flow: {
    title: string;
    anchor?: 'first' | 'last';
    planText?: string | null;
    steps: readonly FlowSendOriginStep[];
  };
};
export type FolderToFlowInput = {
  folder: Pick<TuFolder, 'id' | 'title'> & Partial<Pick<TuFolder, 'created_at' | 'updated_at'>> & { ext?: TuFolder['ext'] | null };
  tasks: readonly FlowSendTask[];
  repeats?: readonly FlowSendRepeat[];
  imports?: readonly FlowSendOrigin[];
  sections?: readonly { key: string; label: string }[];
  /** Plan origin (planOrigin / importOrigin) for preserving anchor label/date, week spans, and calendar-month spans. */
  origin?: FolderOrigin | null;
  /**
   * 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1 'Flow로 보내기'): the repeats counted from an 이정표 go as their rule (gap from the
   * 이정표, count or end), never as the days placed now; one still waiting for a date goes too.
   */
  series?: readonly FlowSendSeries[];
};
export type FlowSendSeries = Pick<TuAnchorSeries, 'id' | 'folder_id' | 'anchor_task_id' | 'start_unit' | 'start_offset' | 'end_count'
  | 'until_offset' | 'definition' | 'projection_id' | 'origin' | 'deleted_at' | 'created_at'> & { ext?: TuAnchorSeries['ext'] };
export type FlowSendBasis = 'first' | 'last' | 'none';
export type FolderToFlowOptions = {
  basis?: FlowSendBasis; basisLabel?: string;
  /** Local-only custom reference date when sending a dated folder without origin; never leaves the device. */
  basisDate?: string;
  rowsOff?: readonly string[]; sectionsOff?: readonly string[];
  memo?: boolean; extras?: boolean; valuesOff?: readonly string[];
  linkFixed?: readonly string[];
  title?: string; summary?: string; authorLabel?: string;
  /**
   * 첫 판 2 고침 (LINK_SAME_ADDRESS on): each step takes its own line's id (link-update lineStepIds) in place of its place
   * number; `was` is the link's live 판's steps, when there is one. Unset: step-1, step-2, … as before.
   */
  lineIds?: { was: readonly { id: string; title: string }[] | null; pasted?: FlowDraftV14 };
};
export type FlowSendShape = 'milestones' | 'dates' | 'undated' | 'empty';
export type FlowSendValueKind = 'memo' | 'place' | 'cost' | 'links' | 'supplies' | 'duration';
export type FlowSendValue = { id: string; kind: FlowSendValueKind; text: string; on: boolean };
export type FlowSendKind = 'linked' | 'fixed' | 'none';
export type FlowSendRow = {
  /** The task or repeat id: the sheet's switch key. Local only. */
  key: string;
  title: string; repeat: boolean;
  /** The folder's 묶음 key (local), or null. */
  sectionKey: string | null;
  on: boolean;
  /** The draft step it became, or null when it does not go. */
  stepId: string | null;
  kind: FlowSendKind;
  /** The date words of its plan-text line ('이삿날 2주 전', '12/6부터 12/10까지', '매주 화 목 (이삿날 전날까지)'). */
  whenText: string;
  /** 더한 일 · 제목 고침 (a Flow folder's rows not as the Flow gave them), 'own' (a folder of my own), null (원래 단계). */
  mine: 'added' | 'edited' | 'own' | null;
  edits: ('title' | 'subchecks')[];
  /** A calendar day of the row within ±NEAR_DAYS of an 이정표 (signed days from it): '잇기 추천'. Kept after linking. */
  near: { anchorKey: string; label: string; days: number } | null;
  /** '이정표에 잇기' can turn its calendar days into D-N. */
  linkable: boolean;
  /** Sent as D-N because of options.linkFixed. */
  linked: boolean;
  values: FlowSendValue[];
  /** F6 (12/5, user option A): a 끝낸 할 일. It goes by default as an open step (a step has no done mark); its switch is rowsOff. */
  done: boolean;
};
export type FlowSendIssueWhy =
  /** More than 3 이정표: the 4th on go as ordinary rows without their private days. */
  | 'milestone-limit'
  /** More than 8 묶음 with rows on: the 9th on go without a 묶음. */
  | 'section-limit'
  /** More than 500 steps and 하위 할 일 together: the draft cannot be saved until rows are turned off. */
  | 'step-limit'
  /** A link that counts months and days through other tasks, with no date to count it: the row goes with its own day. */
  | 'uncounted-link'
  /** Its 마감 counts from another 이정표 than its day and there is no date to recount it: the 마감 goes as a calendar day or not at all. */
  | 'two-anchors'
  /** 이정표 that count from each other in a loop: the later one goes without its link. */
  | 'chain-loop'
  /** A week or month task ('이번 주 안에'): it goes on its first day. */
  | 'period-as-day'
  /** The plan text is longer than 20,000 characters (the stored plan-text limit). */
  | 'text-too-long'
  /** A 날짜 미정 repeat whose 이정표 was deleted or is not sent (the 4th on): it stays home (Codex r1 FIX 15). */
  | 'series-left';
export type FlowSendIssue = { why: FlowSendIssueWhy; key?: string };
export type FlowSendResult = {
  shape: FlowSendShape;
  basis: FlowSendBasis | null;
  suggestedBasis: FlowSendBasis | null;
  draft: FlowDraftV14;
  planText: string;
  anchors: { key: string; label: string; date: string | null }[];
  sections: { key: string; folderKey: string; label: string; anchorKey: string | null; rows: number; on: number }[];
  rows: FlowSendRow[];
  counts: {
    steps: number; linked: number; fixed: number; none: number; off: number;
    mine: { all: number; on: number }; near: number; memo: { all: number; on: number }; extras: { all: number; on: number };
    anchors: number; sections: number;
  };
  issues: FlowSendIssue[];
};

/** ±30 days (inclusive) from an 이정표 date: a calendar day this close shows when the real date was (기획 §5-2). */
export const NEAR_DAYS = 30;
const SUBCHECK_TOTAL = 500;
const PLAN_TEXT_MAX = 20000;
const EXTRA_KINDS: readonly FlowSendValueKind[] = ['place', 'cost', 'links'];

// ───────── small helpers ─────────
/** At most `max` UTF-16 units, cut between characters (the wire checks .length). */
function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  let out = '';
  for (const ch of s) { if (out.length + ch.length > max) break; out += ch; }
  return out;
}
const oneLine = (s: unknown, max: number) => clip(String(s ?? '').replace(/\u0000/g, '').replace(/\s+/g, ' ').trim(), max);
const block = (s: unknown, max: number) => clip(String(s ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n').trim(), max);
/** A milestone name the plan text can declare: '·' would split the '이정표:' line. */
const nameOf = (s: unknown, fallback: string) => oneLine(String(s ?? '').replace(/[·・･]/g, ' '), 100) || fallback;
const plain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const safeUrl = (x: unknown): string => {
  if (typeof x !== 'string' || !x || x.length > 2048) return '';
  try { const u = new URL(x); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? x : ''; } catch { return ''; }
};
const clockOf = (x: unknown): string | null => typeof x === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d/.test(x) ? x.slice(0, 5) : null;
const md = (date: string) => date.slice(5);
const mdWords = (fixed: string) => { const [m, d] = fixed.slice(-5).split('-'); return `${+m}/${+d}`; };
const sum = (gaps: readonly TuGap[]) => gaps.reduce((n, g) => n + g.days, 0);
const migrated = (t: FlowSendTask) => plain(t.repeat_from) && t.repeat_from.migration_series === t.id;
const goalOf = (x: unknown): TuGoal | null => (isGoal(x) ? { target: x.target, unit: x.unit } : null);
/** A repeat rule copied key by key (the allowlist holds for rules too). */
function cleanRule(r: TuRepeatRule): TuRepeatRule {
  const out: TuRepeatRule = { freq: r.freq };
  if (r.interval !== undefined) out.interval = r.interval;
  if (Array.isArray(r.weekdays)) out.weekdays = [...r.weekdays];
  if (r.month_day !== undefined) out.month_day = r.month_day;
  if (r.nth) out.nth = { week: r.nth.week, weekday: r.nth.weekday };
  if (r.month !== undefined) out.month = r.month;
  if (r.period_only !== undefined) out.period_only = r.period_only;
  if (Array.isArray(r.months)) out.months = [...r.months];
  if (r.from !== undefined) out.from = r.from;
  if (r.calendar !== undefined) out.calendar = r.calendar;
  if (r.leap !== undefined) out.leap = r.leap;
  return out;
}

/** The plan-text words for a gap ('2주 전', '전날', '1개월 뒤'); the reader reads each back to the same gap. */
export function gapWords(g: TuGap): string {
  const { months, days } = g;
  const dir = (n: number) => (n < 0 ? '전' : '뒤');
  const dayWords = (n: number) => {
    if (!n) return '당일';
    if (n === -1) return '전날';
    if (n === 1) return '다음 날';
    const a = Math.abs(n);
    if (a % 7 === 0 && a / 7 <= 999) return `${a / 7}주 ${dir(n)}`;
    return a <= 999 ? `${a}일 ${dir(n)}` : `D${n < 0 ? '-' : '+'}${a}`;
  };
  if (!months) return dayWords(days);
  const a = Math.abs(months);
  const m = a % 12 === 0 ? `${a / 12}년 ${dir(months)}` : `${a}개월 ${dir(months)}`;
  return days ? `${m} ${dayWords(days)}` : m;
}
const gapOfOffset = (o: FlowOffset): TuGap => (typeof o === 'number' ? { months: 0, days: o } : { months: o.months, days: o.days });
const whenOfGap = (g: TuGap): FlowWhen | null =>
  !g.months ? { unit: 'day', offset: g.days } : !g.days ? { unit: 'monthday', offset: g.months } : null;
/** A 마감 as the reader stores it: days, or months and days. */
const dueOfGap = (g: TuGap): FlowOffset => (g.months ? { months: g.months, days: g.days } : g.days);

const DOW_KO = '월화수목금토일';
const NTH_KO: Record<string, string> = { '1': '첫째', '2': '둘째', '3': '셋째', '4': '넷째', '5': '다섯째', '-1': '마지막' };
/**
 * The words for a repeat rule. Most read back to the same rule; an interval of weeks, months or years has no words the
 * reader keeps (planTextCheck lists those steps), the JSON keeps the exact rule.
 */
export function ruleWords(rule: TuRepeatRule, goal: TuGoal | null | undefined): string {
  if (rule.calendar === 'lunar') return `매년 음력 ${rule.leap ? '윤' : ''}${rule.month}월 ${rule.month_day}일`;
  const from = rule.from === 'plan' ? '정해진 날부터 ' : '';
  const n = rule.interval ?? 1;
  switch (rule.freq) {
    case 'daily': return n > 1 ? `${from}${n}일마다` : '매일';
    case 'weekdays': return '평일마다';
    case 'weekly': {
      if (rule.period_only) return goal && goal.unit === '회' && Number.isInteger(goal.target) && goal.target >= 1 && goal.target <= 7 ? `주 ${goal.target}회` : '매주';
      if (n > 1) return `${from}${n}주마다`;
      const days = (rule.weekdays ?? []).map(d => DOW_KO[d - 1]).filter(Boolean).join(' ');
      return days ? `매주 ${days}` : '매주';
    }
    case 'monthly':
      if (n > 1) return `${from}${n}개월마다`;
      if (rule.nth) return `매달 ${NTH_KO[String(rule.nth.week)] ?? '첫째'} ${DOW_KO[rule.nth.weekday - 1] ?? '월'}요일`;
      return `매달 ${rule.month_day ?? 1}일`;
    case 'yearly': {
      if (n > 1) return `${from}${n}년마다`;
      const months = rule.months?.length ? rule.months : [rule.month ?? 1];
      return `매년 ${months.join('·')}월 ${rule.month_day ?? 1}일`;
    }
  }
}

// ───────── the folder → its rows ─────────
/** About how many days an offset reaches past its 이정표 (its sign is what is read). */
const gapDays = (o: FlowOffset) => (typeof o === 'number' ? o : o.months * 30 + o.days);
type AnchorInfo = { key: string; rowId: string; label: string; date: string | null; base?: { key: string; months: number; days: number } };
type Row = {
  key: string; task: FlowSendTask | null; repeat: FlowSendRepeat | null;
  /** The rule this repeat is placed from (or the rule alone while it waits): it goes as the rule. */
  series: FlowSendSeries | null;
  title: string; sortKey: string; date: string | null; due: string | null; time: string | null;
  period: boolean; folderSection: string | null; checks: string[]; goal: TuGoal | null;
  from: FlowSendOriginStep | null; mine: FlowSendRow['mine']; edits: FlowSendRow['edits'];
  values: { kind: FlowSendValueKind; text: string }[];
};
type Placed = {
  when: FlowWhen; anchorKey?: string; dueOffset: FlowOffset | null; dueDate?: string;
  untilOffset: FlowOffset | null; count: number | null; kind: FlowSendKind;
  near: FlowSendRow['near']; linkable: boolean; linked: boolean;
};

function sectionDefs(input: FolderToFlowInput): { key: string; label: string; anchorKey: string | null }[] {
  const raw = plain(input.folder.ext) && Array.isArray(input.folder.ext.sections) ? input.folder.ext.sections : input.sections ?? [];
  const out: { key: string; label: string; anchorKey: string | null }[] = [];
  for (const item of raw as unknown[]) {
    if (!plain(item) || typeof item.key !== 'string' || !item.key.trim() || typeof item.label !== 'string' || !item.label.trim()) continue;
    if (!out.some(d => d.key === item.key)) out.push({ key: item.key, label: item.label, anchorKey: typeof item.anchorKey === 'string' ? item.anchorKey : null });
  }
  return out;
}

function linkText(l: { url: string; label?: string }): string {
  return `${l.label ? oneLine(l.label, 100) + ' ' : ''}${l.url}`;
}

/** Only a direct paste sends p-ids. A regular folder may have deliberately left private rows and values out. */
export function folderLinkIds(published?: FlowDraftV14 | null) {
  const was = published?.steps ?? null;
  const pasted = published && was?.length && was.every(s => /^p[1-9]\d*$/.test(s.id)) ? published : undefined;
  return { was, pasted };
}

/** A duplicate key cannot identify the row a review belongs to. */
function uniqueBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T | null> {
  const map = new Map<string, T | null>();
  for (const item of items) {
    const key = keyOf(item);
    map.set(key, map.has(key) ? null : item);
  }
  return map;
}

// takeV14 stores a repeat counted only at its end as an ordinary repeat. It keeps the
// projected end (none while waiting), but no series or anchor id. Never infer a new end.
function endOnly(step: FlowStepV14): boolean {
  return !!step.anchorKey && step.repeat?.untilOffset != null && (step.when.unit === 'none' || step.when.unit === 'fixed');
}

function sameProjectedEnd(step: FlowStepV14, row: Row, anchors: Map<string, AnchorInfo>): boolean {
  const anchor = anchors.get(step.anchorKey ?? ''), end = row.repeat?.ends;
  const offset = step.repeat?.untilOffset;
  if (!anchor || !end || offset == null || row.series) return false;
  if (!anchor.date) return end.kind === 'none';
  if (end.kind !== 'until') return false;
  try { return end.date === offsetDate(anchor.date, offset); }
  catch { return false; } // A moved milestone can put the old offset outside the supported calendar.
}

// putV14Ops writes the folder and all its rows together. A later replacement cannot
// inherit an ordinal, even if it has the same title, sort key and schedule.
function legacyPasteRows(folder: FolderToFlowInput['folder'], rows: Row[], draft: FlowDraftV14,
  anchorByRow: Map<string, AnchorInfo>, anchorByKey: Map<string, AnchorInfo>) {
  const result = new Map<string, FlowStepV14>();
  if (!folder.created_at || !pasteNumbered(draft.steps)) return result;
  const original = rows.filter(row => (row.task ?? row.series ?? row.repeat)?.created_at === folder.created_at);
  const slots = uniqueBy(original.filter(row => row.task), row => row.sortKey);
  // Repeats have no sort key. Only a unique rule with the same title and anchor
  // can be put back in its published position. Ignore the local projection date.
  const signature = (title: string, rule: TuRepeatRule, anchor?: string) => stable([title, sameRule(rule), anchor]);
  const repeatKey = (step: FlowStepV14) => signature(step.title, step.repeat!.rule, endOnly(step) ? undefined : step.anchorKey);
  const repeats = uniqueBy(draft.steps.filter(step => step.repeat), repeatKey);
  const definitions = uniqueBy(original.filter(row => !row.task), row =>
    signature(row.title, row.series?.definition.rule ?? row.repeat!.rule, anchorByRow.get(row.series?.anchor_task_id ?? '')?.key));
  for (const step of draft.steps) {
    if (step.repeat) {
      const key = repeatKey(step);
      const row = definitions.get(key);
      if (row && repeats.get(key) === step && (!endOnly(step) || sameProjectedEnd(step, row, anchorByKey))) result.set(row.key, step);
    } else {
      const rank = (draft.anchors?.length ?? 0) + Number(step.id.slice(1)) - 1;
      const row = slots.get(rank.toString(36).padStart(8, '0'));
      // Retain the slot for display. linkPending blocks any ordinal title change,
      // including direct writes, before a new version can carry the old reviews.
      if (row) result.set(row.key, step);
    }
  }
  return result;
}

/** The send of one folder (see the contract at the top). */
export function folderToFlowV14(input: FolderToFlowInput, options: FolderToFlowOptions = {}): FlowSendResult {
  const folderId = input.folder.id;
  const pasted = options.lineIds?.pasted;
  const issues: FlowSendIssue[] = [];
  const issue = (why: FlowSendIssueWhy, key?: string) => { if (!issues.some(i => i.why === why && i.key === key)) issues.push(key ? { why, key } : { why }); };
  const set = (x: readonly string[] | undefined) => new Set((x ?? []).filter(k => typeof k === 'string'));
  const rowsOff = set(options.rowsOff), sectionsOff = set(options.sectionsOff), valuesOff = set(options.valuesOff), linkFixed = set(options.linkFixed);

  // This folder's live rows. Children hang under a top task of this folder; nothing else is read.
  const live = input.tasks.filter(t => t && !t.deleted_at && !migrated(t));
  const tops = live.filter(t => !t.parent_id && t.folder_id === folderId).sort(compareOrder);
  const kids = new Map<string, FlowSendTask[]>();
  for (const t of live) if (t.parent_id) { const g = kids.get(t.parent_id); if (g) g.push(t); else kids.set(t.parent_id, [t]); }
  const byId = new Map(tops.map(t => [t.id, t]));
  const childTitles = (rootId: string): string[] => {
    const out: string[] = [], seen = new Set([rootId]);
    const walk = (id: string) => {
      for (const c of [...(kids.get(id) ?? [])].sort(compareOrder)) {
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
  const repeats = (input.repeats ?? []).filter(r => r && r.folder_id === folderId && !r.deleted_at && !r.stopped_on)
    .sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)) || (a.id < b.id ? -1 : 1));
  // 날짜 미정 일정 보관: this folder's live series, by the repeat showing each (none while it waits).
  const series = (input.series ?? []).filter(x => x && x.folder_id === folderId && !x.deleted_at)
    .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : 1));
  const seriesOfRepeat = new Map(series.flatMap(x => (x.projection_id ? [[x.projection_id, x] as const] : [])));
  const shownRepeats = new Set(repeats.map(r => r.id));
  // A repeat stopped with 그만하기 is over, its series too (Codex r1 FIX 12): neither goes out again.
  const stoppedRepeats = new Set((input.repeats ?? []).filter(r => r && r.folder_id === folderId && !r.deleted_at && r.stopped_on).map(r => r.id));

  // The Flow this folder was taken from: which rows are its steps as they were (기획 §2-1 ③, §3-2 1).
  const run = (input.imports ?? []).find(i => i && i.folderId === folderId && !i.undone) ?? null;
  const fromStep = new Map<string, FlowSendOriginStep>();
  const runSteps = new Map(run ? run.flow.steps.map(s => [s.id, s]) : []);
  if (run) for (const item of run.items) if (!item.parentId) { const st = runSteps.get(item.stepId); if (st) fromStep.set(item.id, st); }
  // A series is not an import item: its origin names the step (its repeat may have been made again since).
  const seriesStep = (x: FlowSendSeries | null): FlowSendOriginStep | null => {
    const o = plain(x?.origin) ? x!.origin as { import_id?: unknown; step_id?: unknown } : null;
    return run && o && typeof o.step_id === 'string' && (!run.id || o.import_id === run.id) ? runSteps.get(o.step_id) ?? null : null;
  };
  const mineOf = (id: string, title: string, checks: readonly string[], alt: FlowSendOriginStep | null = null) => {
    if (!run) return { from: null, mine: 'own' as const, edits: [] as FlowSendRow['edits'] };
    const from = fromStep.get(id) ?? alt;
    if (!from) return { from: null, mine: 'added' as const, edits: [] as FlowSendRow['edits'] };
    const edits: FlowSendRow['edits'] = [];
    if (title !== oneLine(from.title, 2000)) edits.push('title');
    const known = new Set(from.subchecks.map(c => oneLine(c.title, 2000)));
    if (checks.some(c => !known.has(c))) edits.push('subchecks');
    return { from, mine: edits.length ? 'edited' as const : null, edits };
  };
  const valuesOf = (memo: unknown, own: unknown, from: FlowSendOriginStep | null) => {
    const out: Row['values'] = [];
    const m = block(memo, 20000);
    if (m && m !== block(from?.description, 20000)) out.push({ kind: 'memo', text: m });
    const ex = readExtraTexts(own);
    if (ex.place) out.push({ kind: 'place', text: oneLine(ex.place, 500) });
    if (ex.cost) out.push({ kind: 'cost', text: oneLine(ex.cost, 500) });
    const links = readLinks(own);
    if (links.length) out.push({ kind: 'links', text: links.map(linkText).join('\n') });
    if (ex.supplies) out.push({ kind: 'supplies', text: oneLine(ex.supplies, PLAN_TEXT_MAX) });
    if (ex.duration) out.push({ kind: 'duration', text: oneLine(ex.duration, 500) });
    return out;
  };

  // 이정표: up to 3, by date. The 4th on go as ordinary rows.
  const dateOf = (t: FlowSendTask) => (isTuDate(t.do_date) && t.do_unit !== 'none' && t.do_unit !== 'year' ? t.do_date : null);
  const byDate = (a: FlowSendTask, b: FlowSendTask) => {
    const da = dateOf(a), db = dateOf(b);
    return da && db ? da.localeCompare(db) || compareOrder(a, b) : da ? -1 : db ? 1 : compareOrder(a, b);
  };
  const milestoneRows = tops.filter(t => isMilestone(t.own_values)).sort(pasted ? compareOrder : byDate);
  if (milestoneRows.length > FLOW_V14_LIMITS.anchors) issue('milestone-limit');
  const anchors: AnchorInfo[] = [];
  const usedNames = new Set<string>();
  for (const t of milestoneRows.slice(0, FLOW_V14_LIMITS.anchors)) {
    let label = nameOf(t.title, '이정표');
    for (let n = 2; usedNames.has(label); n++) label = nameOf(`${nameOf(t.title, '이정표')} ${n}`, '이정표');
    usedNames.add(label);
    anchors.push({ key: `m${anchors.length + 1}`, rowId: t.id, label, date: dateOf(t) });
  }
  const anchorByRow = new Map(anchors.map(a => [a.rowId, a]));
  const anchorByKey = new Map(anchors.map(a => [a.key, a]));
  // An overflow milestone is sent as an ordinary step. Neither its date nor a
  // date computed from it may become a fixed calendar day in the public plan.
  const overflow = new Set(milestoneRows.slice(FLOW_V14_LIMITS.anchors).map(t => t.id));
  const fromOverflow = (id?: string | null) => {
    if (!overflow.size) return false;
    for (let depth = 0; id && depth <= BASE_DEPTH_LIMIT; depth++) {
      if (overflow.has(id)) return true;
      if (anchorByRow.has(id)) break;
      id = readBase(byId.get(id)?.own_values)?.id;
    }
    return false;
  };

  /** Up the base chain (this folder only) to an 이정표: the gaps on the way. */
  const follow = (t: FlowSendTask, kind: 'base' | 'due_base'): { anchor: AnchorInfo; gaps: TuGap[] } | null => {
    const first = kind === 'base' ? readBase(t.own_values) : readDueBase(t.own_values);
    if (!first) return null;
    const gaps: TuGap[] = [first.gap], seen = new Set([t.id]);
    let id = first.id;
    for (let depth = 0; depth <= BASE_DEPTH_LIMIT; depth++) {
      if (seen.has(id)) return null;
      seen.add(id);
      const cur = byId.get(id);
      if (!cur) return null;
      const a = anchorByRow.get(cur.id);
      if (a) return { anchor: a, gaps };
      const up = readBase(cur.own_values);
      if (!up) return null;
      gaps.push(up.gap);
      id = up.id;
    }
    return null;
  };
  /** One gap for a chain: as stored for one step, summed when all in days, else counted from the real dates. */
  const gapOf = (gaps: readonly TuGap[], anchorDate: string | null, own: string | null): TuGap | null => {
    if (gaps.length === 1) return { months: gaps[0].months, days: gaps[0].days };
    if (gaps.every(g => !g.months)) return { months: 0, days: sum(gaps) };
    return anchorDate && own ? { months: 0, days: daysBetween(anchorDate, own) } : null;
  };

  // 이정표 chains: a chained one names its parent and the gap (counted from real dates when the gap mixes months and days).
  for (const a of anchors) {
    const t = byId.get(a.rowId)!;
    const up = follow(t, 'base');
    if (!up || up.anchor.key === a.key) continue;
    let g = gapOf(up.gaps, up.anchor.date, a.date);
    if (g && g.months && g.days && up.anchor.date && a.date) g = { months: 0, days: daysBetween(up.anchor.date, a.date) };
    if (g) a.base = { key: up.anchor.key, months: g.months, days: g.days };
  }
  for (const a of anchors) {
    const seen = new Set<string>();
    for (let cur: AnchorInfo | undefined = a; cur?.base; cur = anchorByKey.get(cur.base.key)) {
      if (seen.has(cur.key)) { issue('chain-loop'); delete a.base; break; }
      seen.add(cur.key);
    }
  }

  // Rows: every other top task and every repeat of the folder.
  const rows: Row[] = [];
  for (const t of tops) {
    if (anchorByRow.has(t.id)) continue;
    const title = oneLine(t.title, 2000) || '할 일';
    const checks = childTitles(t.id);
    const o = mineOf(t.id, title, checks);
    const unit = t.do_unit;
    const date = fromOverflow(t.id) ? null : dateOf(t);
    const hideDue = overflow.has(t.id) || fromOverflow(readDueBase(t.own_values)?.id);
    rows.push({
      key: t.id, task: t, repeat: null, series: null, title, sortKey: t.sort_key, date, due: !hideDue && isTuDate(t.due_date) ? t.due_date : null,
      time: unit === 'day' ? clockOf(t.do_time) : null, period: unit === 'week' || unit === 'month', folderSection: readSection(t.own_values),
      checks, goal: goalOf(readGoal(t.own_values)), from: o.from, mine: o.mine, edits: o.edits, values: valuesOf(t.memo, t.own_values, o.from),
    });
  }
  for (const r of repeats) {
    const title = oneLine(r.title, 2000) || '반복';
    const checks = (r.checklist ?? []).map(c => oneLine(c?.title, 2000)).filter(Boolean);
    const x = seriesOfRepeat.get(r.id) ?? null, bound = x?.anchor_task_id && anchorByRow.has(x.anchor_task_id) ? x : null;
    const o = mineOf(r.id, title, checks, seriesStep(x));
    rows.push({
      key: r.id, task: null, repeat: r, series: bound, title, sortKey: '', date: !fromOverflow(x?.anchor_task_id) && isTuDate(r.start_date) ? r.start_date : null, due: null,
      time: clockOf(r.time), period: false, folderSection: readSection(r.own_values), checks, goal: goalOf(r.goal),
      from: o.from, mine: o.mine, edits: o.edits, values: valuesOf(r.memo, r.own_values, o.from),
    });
  }
  // A series with no repeat on the days (waiting for its 이정표's date, or every counted day past): its rule alone, as its row.
  // One whose 이정표 is gone ('기준 날이 지워졌어요') or not sent (a 4th 이정표) has nothing to count from: it stays home.
  let left = 0;
  for (const x of series) {
    if (x.projection_id && (shownRepeats.has(x.projection_id) || stoppedRepeats.has(x.projection_id))) continue;
    if (!x.anchor_task_id || !anchorByRow.has(x.anchor_task_id)) { left++; continue; }
    const d = x.definition;
    const title = oneLine(d.title, 2000) || '반복';
    const checks = (d.checklist ?? []).map(c => oneLine(c?.title, 2000)).filter(Boolean);
    const o = mineOf(x.id, title, checks, seriesStep(x));
    rows.push({
      key: x.id, task: null, repeat: null, series: x, title, sortKey: '', date: null, due: null,
      time: clockOf(d.time), period: false, folderSection: readSection(d.own_values), checks, goal: goalOf(d.goal),
      from: o.from, mine: o.mine, edits: o.edits, values: valuesOf(d.memo, d.own_values, o.from),
    });
  }
  if (left) issue('series-left');

  // The paste sheet publishes the selected text in writing order. putV14Ops places milestones
  // first and keeps the original (even non-contiguous) step index in each task's sort key.
  const pastedRows = new Map<string, FlowStepV14>();
  const pastedSections = sectionNames(pasted ?? {});
  const pastedRepeats = new Map<FlowStepV14, Row>();
  if (pasted) {
    const byStep = new Map(pasted.steps.map(step => [step.id, step]));
    const legacy = legacyPasteRows(input.folder, rows, pasted, anchorByRow, anchorByKey);
    for (const row of rows) {
      const step = byStep.get(pasteStepId(folderId, row.series?.id ?? row.key)) ?? legacy.get(row.key);
      if (!step) continue;
      pastedRows.set(row.key, step);
      // Repeat definitions have neither a folder sort key nor the pasted section.
      if (!row.task) {
        pastedRepeats.set(step, row);
        if (!row.folderSection && step.sectionKey) row.folderSection = pastedSections.get(step.sectionKey) ?? null;
      }
    }
  }

  // Plan / import origin (next14 #2, #4, #5): keeps the plan's own anchor date, anchor name, week spans, and month spans.
  const runOrigin: FolderOrigin | null = !input.origin && run && isTuDate(run.anchor)
    ? {
        anchor: run.flow.anchor === 'last' ? 'last' : 'first',
        date: run.anchor,
        label: planAnchorName(run.flow.planText),
        steps: new Map([...fromStep.entries()].filter(([, st]) => !!st.when).map(([id, st]) => [id, {
          when: st.when!, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
          dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
        }])),
      }
    : null;
  const effectiveOrigin = input.origin ?? runOrigin;
  const hasDatedOrigin = !!effectiveOrigin && isTuDate(effectiveOrigin.date);

  // The shape (기획 §3-2) and, for a folder without 이정표, the day everything counts from. Plain repeat folders without a
  // dated plan origin stay 'undated' (순서만); repeat-only plan folders (next14 #4, F2) keep their dated origin.
  const taskRows = rows.filter(r => !r.repeat);
  const hasTaskDates = taskRows.some(r => r.date || r.due);
  const hasOriginRepeatDates = !hasTaskDates && hasDatedOrigin && rows.some(r => !!r.repeat && !!r.date);
  // flow-a1 #2 (12/7): a folder put in from a 매년 달력 plan counts from no date: its days go as calendar days (below).
  const calendarOrigin = !!effectiveOrigin?.calendar;
  const shape: FlowSendShape = !rows.length ? 'empty' : anchors.length ? 'milestones'
    : calendarOrigin || (pasted && !pasted.anchors?.length) ? 'undated' : (hasTaskDates || hasOriginRepeatDates) ? 'dates' : 'undated';
  const originBasis: FlowSendBasis | null = hasDatedOrigin ? effectiveOrigin!.anchor : null;
  const suggestedBasis: FlowSendBasis | null = shape === 'dates' ? (originBasis ?? 'first') : shape === 'undated' ? 'none' : null;
  const basis: FlowSendBasis | null = shape === 'dates'
    ? (options.basis === 'first' || options.basis === 'last' || options.basis === 'none' ? options.basis : (originBasis ?? 'first'))
    : shape === 'undated' ? 'none' : null;
  let basisDate: string | null = null;
  if (basis === 'first' || basis === 'last') {
    let days = taskRows.map(r => r.date).filter((d): d is string => !!d).sort();
    if (!days.length) days = taskRows.map(r => r.due).filter((d): d is string => !!d).sort();
    if (!days.length) days = rows.map(r => r.date).filter((d): d is string => !!d).sort();
    const useOriginDate = !options.basisDate && hasDatedOrigin && (options.basis === undefined || options.basis === originBasis);
    basisDate = (options.basisDate && isTuDate(options.basisDate) ? options.basisDate
      : useOriginDate ? effectiveOrigin!.date!
      : (basis === 'first' ? days[0] : days.at(-1))) ?? null;
    const defaultLabel = (useOriginDate && effectiveOrigin?.label) ? effectiveOrigin.label
      : (basis === 'first' ? '첫날' : '마지막 날');
    anchors.push({ key: 'm1', rowId: '', label: nameOf(options.basisLabel, defaultLabel), date: basisDate });
    anchorByKey.set('m1', anchors[0]);
  }

  // Origin lookup (next14 #4 weekSpan + #5 calendar-month): when basisDate matches the folder's origin anchor date, match
  // each row by row ID or validated title order + dates so weekSpan / monthday / {months, days} stay exact without guessing.
  const timingOf = new Map<string, OriginStep>();
  const weekSpanMatches = (st: OriginStep, row: Row): boolean => {
    const r = row.repeat;
    if (!r || !basisDate || r.ends.kind !== 'count' || st.repeat?.untilOffset == null) return false;
    const weeks = weekSpan({ when: st.when, repeat: { rule: r.rule, untilOffset: st.repeat.untilOffset, count: null } }, basisDate);
    return !!weeks?.length && weeks[0] === row.date && weeks.length === r.ends.count;
  };
  if ((basis === 'first' || basis === 'last') && basisDate) {
    const startMatches = (st: OriginStep, row: Row) =>
      (!!row.date && !row.period && st.when.unit !== 'none' && stepDate({ when: st.when }, basisDate!) === row.date) || weekSpanMatches(st, row);
    const dueMatches = (st: OriginStep, row: Row) =>
      row.due ? st.dueOffset != null && offsetDate(basisDate!, st.dueOffset) === row.due : st.dueOffset == null;
    const bothMatch = (st: OriginStep, row: Row) =>
      (row.date ? startMatches(st, row) : st.when.unit === 'none') && dueMatches(st, row);
    const anyMatch = (st: OriginStep, row: Row) => startMatches(st, row) || (!!row.due && dueMatches(st, row));
    const runMatches = !!run && isTuDate(run.anchor) && run.anchor === basisDate;
    const originMatches = !!effectiveOrigin && isTuDate(effectiveOrigin.date) && effectiveOrigin.date === basisDate;
    const seenTitle = new Map<string, number>();
    const usedTitle = new Map<string, Set<number>>();
    for (const row of rows) {
      if (runMatches) {
        const st = fromStep.get(row.key);
        if (st?.when) {
          timingOf.set(row.key, {
            when: st.when, description: st.description, completion: st.completion, sourceUrl: st.sourceUrl, caution: st.caution,
            dueOffset: st.dueOffset, repeat: st.repeat ? { untilOffset: st.repeat.untilOffset } : null,
          });
          continue;
        }
      }
      if (!originMatches) continue;
      const byIdStep = effectiveOrigin!.steps?.get(row.key);
      if (byIdStep) { timingOf.set(row.key, byIdStep); continue; }
      const candidates = effectiveOrigin!.byTitle?.get(row.title);
      if (!candidates?.length) continue;
      const nth = seenTitle.get(row.title) ?? 0;
      seenTitle.set(row.title, nth + 1);
      let used = usedTitle.get(row.title);
      if (!used) { used = new Set(); usedTitle.set(row.title, used); }
      let pick = -1;
      if (nth < candidates.length && !used.has(nth) && bothMatch(candidates[nth], row)) pick = nth;
      if (pick < 0) pick = candidates.findIndex((c, i) => !used!.has(i) && bothMatch(c, row));
      if (pick < 0 && nth < candidates.length && !used.has(nth) && anyMatch(candidates[nth], row)) pick = nth;
      if (pick < 0) pick = candidates.findIndex((c, i) => !used!.has(i) && anyMatch(c, row));
      if (pick >= 0) { used.add(pick); timingOf.set(row.key, candidates[pick]); }
    }
  }

  // flow-a1 #5 (12/7): a row put in from a plan on this device (no Flow behind it) takes the plan's own 주의 and the words it
  // shares by default ("7~8월에만"): its matched step above, else the k-th step of its title. The plan's 메모 lines and the
  // row's memo stay out (private) unless 메모도 같이 보내기 is on.
  const wordsOf = new Map<string, OriginStep>();
  if (effectiveOrigin) {
    const seen = new Map<string, number>();
    for (const row of rows) {
      if (row.from) continue;
      const nth = seen.get(row.title) ?? 0;
      seen.set(row.title, nth + 1);
      const st = timingOf.get(row.key) ?? effectiveOrigin.steps?.get(row.key) ?? effectiveOrigin.byTitle?.get(row.title)?.[nth];
      if (st) wordsOf.set(row.key, st);
    }
  }

  // Where each row's dates go.
  const dated = anchors.filter(a => a.date);
  const nearestTo = (days: readonly string[], among: readonly AnchorInfo[]) => {
    let best: { anchor: AnchorInfo; days: number } | null = null;
    for (const d of days) for (const a of among) {
      const n = daysBetween(a.date!, d);
      if (!best || Math.abs(n) < Math.abs(best.days)) best = { anchor: a, days: n };
    }
    return best;
  };
  const untilOf = (r: FlowSendRepeat, start: string): string | null => (r.ends.kind === 'until' && isTuDate(r.ends.date) && r.ends.date >= start ? r.ends.date : null);
  const countOf = (r: FlowSendRepeat): number | null => {
    if (r.ends.kind === 'count') return Number.isSafeInteger(r.ends.count) && r.ends.count >= 1 ? Math.min(r.ends.count, 1000000) : null;
    const until = isTuDate(r.start_date) ? untilOf(r, r.start_date) : null;
    if (!until) return null;
    const n = occurrencesBetween({ rule: r.rule, start_date: r.start_date, ends: r.ends, stopped_on: null, deleted_at: null }, r.start_date, until).length;
    return Math.min(Math.max(1, n), 1000000);
  };
  const place = (row: Row): Placed => {
    const out: Placed = { when: { unit: 'none', offset: 0 }, dueOffset: null, untilOffset: null, count: null, kind: 'none', near: null, linkable: false, linked: false };
    const original = pastedRows.get(row.key);
    const fixedDate = (day: string, was?: string) => was?.length === 10 ? day : md(day);
    const fixed = original?.when.unit === 'fixed' ? original.when.date : undefined;
    const r = row.repeat, lunar = r?.rule.calendar === 'lunar';
    // 날짜 미정 일정 보관 (FLOW-A2-SPEC 2-1): the rule as stored, the gap from its 이정표 and its count or end; the days placed
    // now (and the 이정표's date) stay home. take-v14 reads it back into the same series.
    const sx = row.series, sa = sx?.anchor_task_id ? anchorByRow.get(sx.anchor_task_id) : undefined;
    if (sx && sa) {
      out.when = { unit: sx.start_unit, offset: sx.start_offset };
      out.anchorKey = sa.key;
      const u = sx.until_offset;
      if (u !== null) out.untilOffset = typeof u === 'object' ? (u.first ? { months: u.months, days: u.days, first: true } : { months: u.months, days: u.days }) : u;
      else out.count = sx.end_count;
      out.kind = 'linked';
      return out;
    }
    if (row.period && row.date && basis !== 'none') issue('period-as-day', row.key);
    if (basis === 'none') {
      // A one-off keeps its actual year and whole period. The existing importer places a still-open window on
      // the receiver's today. A seasonal repeat uses the coming season; an annual day is carried by the rule itself.
      if (original && !lunar) {
        // A calendar day in the published text keeps its precision. Never add a private placement day.
        if (fixed && row.date) out.when = { unit: 'fixed', offset: 0, date: fixedDate(row.date, fixed) };
        if (original.dueDate && row.due) out.dueDate = fixedDate(row.due, original.dueDate);
        if (out.when.unit === 'fixed' || out.dueDate) out.kind = 'fixed';
      } else if (calendarOrigin && !lunar && !(r && r.rule.freq === 'yearly' && !r.rule.interval)) {
        if (row.date) out.when = { unit: 'fixed', offset: 0, date: r ? md(row.date) : row.date };
        if (!r) {
          const end = row.due ?? (row.period && row.task ? periodEnd(row.task.do_unit, row.date) : null);
          if (end) out.dueDate = end;
        }
        out.kind = out.when.unit === 'fixed' || out.dueDate ? 'fixed' : 'none';
      }
      if (r) out.count = countOf(r);
      return out;
    }
    if (basis === 'first' || basis === 'last') {
      if (!basisDate) return out;
      out.anchorKey = 'm1';
      const timing = timingOf.get(row.key) ?? null;
      if (r && !lunar && timing && weekSpanMatches(timing, row)) {
        out.when = { ...timing.when };
        const origUntil = timing.repeat!.untilOffset!;
        out.untilOffset = typeof origUntil === 'object'
          ? (origUntil.first ? { months: origUntil.months, days: origUntil.days, first: true } : { months: origUntil.months, days: origUntil.days })
          : { months: 0, days: origUntil };
        out.count = null;
      } else {
        if (row.date && !lunar) {
          if (r?.rule.freq === 'weekly' && r.rule.period_only && r.ends.kind === 'none') {
            out.when = { unit: 'week', offset: daysBetween(startOfWeek(basisDate), startOfWeek(row.date)) / 7 };
          } else if (timing && !row.period && timing.when.unit === 'monthday' && timing.when.offset !== 0 &&
            stepDate({ when: timing.when }, basisDate) === row.date) {
            out.when = { ...timing.when };
          } else {
            out.when = { unit: 'day', offset: daysBetween(basisDate, row.date) };
          }
        }
        if (row.due) {
          if (timing && timing.dueOffset != null && typeof timing.dueOffset === 'object' &&
            offsetDate(basisDate, timing.dueOffset) === row.due) {
            out.dueOffset = timing.dueOffset.first
              ? { months: timing.dueOffset.months, days: timing.dueOffset.days, first: true }
              : { months: timing.dueOffset.months, days: timing.dueOffset.days };
          } else {
            out.dueOffset = daysBetween(basisDate, row.due);
          }
        }
        if (r && !lunar) {
          const until = untilOf(r, r.start_date);
          if (until) {
            const origUntil = timing?.repeat?.untilOffset;
            if (origUntil != null && typeof origUntil === 'object' && origUntil.months !== 0 &&
              offsetDate(basisDate, origUntil) === until) {
              out.untilOffset = origUntil.first
                ? { months: origUntil.months, days: origUntil.days, first: true }
                : { months: origUntil.months, days: origUntil.days };
            } else {
              out.untilOffset = { months: 0, days: daysBetween(basisDate, until) };
            }
          } else out.count = countOf(r);
        } else if (r) out.count = countOf(r);
      }
      if (out.when.unit === 'none' && out.dueOffset === null && out.untilOffset === null) delete out.anchorKey;
      out.kind = out.when.unit !== 'none' || out.dueOffset !== null ? 'linked' : 'none';
      return out;
    }
    // 이정표 folders: a link to an 이정표 goes as its gap; a day of its own goes as that calendar day (기획 §5-2).
    const t = row.task;
    let fixedStart: string | null = null, fixedDue: string | null = null;
    const start = t ? follow(t, 'base') : null;
    if (start) {
      const g = gapOf(start.gaps, start.anchor.date, row.date);
      const w = g ? whenOfGap(g) ?? (start.anchor.date && row.date ? { unit: 'day' as const, offset: daysBetween(start.anchor.date, row.date) } : null) : null;
      if (w) { out.when = w; out.anchorKey = start.anchor.key; } else issue('uncounted-link', row.key);
    }
    // An unmatched paste (e.g. a renamed or ambiguous ordinal repeat) has no proof
    // that its start day was ever public. A copied undated Flow also starts locally.
    const localStart = r && (pasted ? !original || original.when.unit === 'none' : row.from?.when?.unit === 'none');
    if (out.when.unit === 'none' && row.date && !lunar && !localStart) { fixedStart = row.date; out.when = { unit: 'fixed', offset: 0, date: fixedDate(row.date, fixed) }; }
    const due = t ? follow(t, 'due_base') : null;
    if (due && (!out.anchorKey || out.anchorKey === due.anchor.key)) {
      const g = gapOf(due.gaps, due.anchor.date, row.due);
      if (g) {
        out.dueOffset = g.months && g.days && due.anchor.date && row.due ? daysBetween(due.anchor.date, row.due) : dueOfGap(g);
        out.anchorKey = due.anchor.key;
      } else issue('uncounted-link', row.key);
    } else if (due) {
      const own = anchorByKey.get(out.anchorKey!);
      if (own?.date && row.due) out.dueOffset = daysBetween(own.date, row.due);
      else issue('two-anchors', row.key);
    }
    if (out.dueOffset === null && row.due) { fixedDue = row.due; out.dueDate = fixedDate(row.due, original?.dueDate); }
    // FLOW-A2-SPEC 2-2 (새로 보내는 링크): a one-off with only a 마감 after its 이정표 starts on that 이정표 (day 0), so the
    // receiver is not asked. One taken from a step that left its start open (an old link, or one sent so) goes open again,
    // whatever start the receiver picked then: their day never reaches the next person.
    if (!start && original?.when.unit === 'none' && original.dueOffset != null && out.dueOffset !== null) {
      // The local start chosen for a deadline-only step belongs to the maker.
      out.when = { unit: 'none', offset: 0 };
      fixedStart = null;
    } else if (!r && out.dueOffset !== null && gapDays(out.dueOffset) > 0) {
      const f = row.from;
      // r4 rule 9 (Codex r3 P1-13): a row with no Flow step behind it keeps its start day; a copy into my own folder cannot
      // be told from a row made by hand, so its open start is not kept (ITEM6-REPORT, 뺀 범위).
      if (f && !f.repeat && f.when?.unit === 'none' && f.dueOffset != null && gapDays(f.dueOffset) > 0) {
        out.when = { unit: 'none', offset: 0 };
        fixedStart = null;
      } else if (out.when.unit === 'none') out.when = { unit: 'day', offset: 0 };
    }
    if (r && original && endOnly(original) && sameProjectedEnd(original, row, anchorByKey)) {
      out.anchorKey = original.anchorKey;
      out.untilOffset = original.repeat!.untilOffset;
    } else if (r) out.count = countOf(r);
    // ±30 days: a calendar day this close to an 이정표 date shows when it was; '이정표에 잇기' sends it as D-N instead.
    const fixedDays = [fixedStart, fixedDue].filter((d): d is string => !!d);
    if (fixedDays.length) {
      const nearest = nearestTo(fixedDays, dated);
      if (nearest && Math.abs(nearest.days) <= NEAR_DAYS) out.near = { anchorKey: nearest.anchor.key, label: nearest.anchor.label, days: nearest.days };
      const target = out.anchorKey ? anchorByKey.get(out.anchorKey) : nearestTo(fixedDays, dated)?.anchor;
      out.linkable = !!target?.date;
      if (out.linkable && linkFixed.has(row.key)) {
        const base = target!.date!;
        out.linked = true;
        out.anchorKey = target!.key;
        if (fixedStart) out.when = { unit: 'day', offset: daysBetween(base, fixedStart) };
        if (fixedDue) { delete out.dueDate; out.dueOffset = daysBetween(base, fixedDue); }
        if (r) { const until = untilOf(r, r.start_date); if (until) { out.untilOffset = { months: 0, days: daysBetween(base, until) }; out.count = null; } }
      }
    }
    out.kind = out.when.unit === 'fixed' ? 'fixed' : out.when.unit !== 'none' ? 'linked'
      : out.dueOffset !== null ? 'linked' : out.dueDate ? 'fixed' : 'none';
    return out;
  };
  const placed = new Map(rows.map(r => [r.key, place(r)]));

  // Send order: rows with no 묶음 first, then each 묶음; inside, by date (as the timeline reads), then folder order.
  const defs = sectionDefs(input);
  const folderSections: string[] = [];
  for (const d of defs) if (rows.some(r => r.folderSection === d.key)) folderSections.push(d.key);
  const position = (row: Row): [number, string, number] => {
    const p = placed.get(row.key)!;
    if (row.date) return [0, row.date, 0];
    if (row.due) return [0, row.due, 0];
    const a = p.anchorKey ? anchorByKey.get(p.anchorKey) : undefined;
    const g = p.when.unit === 'day' ? p.when.offset : p.when.unit === 'monthday' ? p.when.offset * 30 : null;
    if (a && g !== null) return [1, String(anchors.indexOf(a)), g];
    return [2, '', 0];
  };
  // Folder order is code point order of sort_key (compareOrder), never localeCompare: keys use all printable ASCII, where
  // locale order differs (Codex sim-loopa 12/11 P0 1: six undated lines went out 3·4·5·1·6·2).
  const byCode = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
  const sorted = rows.filter(r => r.task || !pastedRows.has(r.key)).sort((a, b) => {
    if (pasted) return byCode(a.sortKey, b.sortKey) || byCode(a.key, b.key);
    const pa = position(a), pb = position(b);
    return pa[0] - pb[0] || byCode(pa[1], pb[1]) || pa[2] - pb[2] || byCode(a.sortKey, b.sortKey) || byCode(a.key, b.key);
  });
  if (pastedRepeats.size) pasted?.steps.forEach((step, index) => {
    const repeat = pastedRepeats.get(step);
    if (repeat) sorted.splice(index, 0, repeat);
  });
  for (const r of sorted) if (r.folderSection && !folderSections.includes(r.folderSection)) folderSections.push(r.folderSection);
  const isOn = (r: Row) => !rowsOff.has(r.key) && !(r.folderSection && sectionsOff.has(r.folderSection));
  const sending = folderSections.filter(k => sorted.some(r => r.folderSection === k && isOn(r)));
  if (sending.length > FLOW_V14_LIMITS.sections) issue('section-limit');
  const originalSections = new Map([...pastedSections].map(([key, name]) => [name, key]));
  const sectionKeyOf = new Map(sending.slice(0, FLOW_V14_LIMITS.sections).map((k, i) =>
    [k, originalSections.get(k) ?? (pasted ? 'new' : 's') + (i + 1)]));
  const groupOf = (r: Row) => (r.folderSection ? sectionKeyOf.get(r.folderSection) ?? null : null);
  const order = [null, ...sectionKeyOf.values()];
  // Rows of a 묶음 that does not go (all off, or past the 8th) stay with the rows of no 묶음.
  const inOrder = order.flatMap(g => sorted.filter(r => groupOf(r) === g));

  // The sections that go: each leans on the 이정표 that sits in it (FolderV2Detail buildSectionGroups), else on its def's.
  const sections: FlowSendResult['sections'] = [];
  const draftSections: FlowSectionDef[] = [];
  for (const [folderKey, key] of sectionKeyOf) {
    const def = defs.find(d => d.key === folderKey);
    const ms = anchors.find(a => a.rowId && readSection(byId.get(a.rowId)?.own_values) === folderKey)
      ?? anchors.find(a => a.rowId && a.rowId === def?.anchorKey) ?? null;
    const label = oneLine(def?.label ?? folderKey, 100) || '묶음';
    // Only the first section sharing a milestone can hold its physical row in the folder.
    const original = pasted?.sections?.find(s => s.key === key);
    const anchorKey = ms?.key ?? (original?.anchorKey && anchorByKey.has(original.anchorKey) ? original.anchorKey : null);
    draftSections.push({ key, label, anchorKey });
    const members = rows.filter(r => r.folderSection === folderKey);
    sections.push({ key, folderKey, label, anchorKey, rows: members.length, on: members.filter(isOn).length });
  }

  // The draft, field by field (allowlist): nothing else of a row is copied.
  const steps: FlowStepV14[] = [];
  const outRows: FlowSendRow[] = [];
  let subchecks = 0;
  const lineIds = options.lineIds
    ? lineStepIds(input.folder.id, inOrder.filter(isOn).map(r => ({ key: r.key, title: r.title })), options.lineIds.was) : null;
  for (const row of inOrder) {
    const p = placed.get(row.key)!;
    const on = isOn(row);
    const values: FlowSendValue[] = row.values.map(v => {
      const id = `${row.key}#${v.kind}`;
      const master = v.kind === 'memo' ? !!options.memo : EXTRA_KINDS.includes(v.kind) ? !!options.extras : true;
      return { id, kind: v.kind, text: v.text, on: on && master && !valuesOff.has(id) };
    });
    let stepId: string | null = null;
    const rule = row.repeat?.rule ?? row.series?.definition.rule ?? null;
    const repeat: FlowStepV14['repeat'] = rule
      ? { rule: cleanRule(rule), untilOffset: p.untilOffset, count: p.untilOffset ? null : p.count }
      : null;
    const timeOk = p.when.unit === 'day' || p.when.unit === 'monthday' || p.when.unit === 'fixed' || !!repeat;
    const step: FlowStepV14 = {
      id: '', title: row.title, description: '', completion: '', sourceUrl: '', caution: '',
      when: p.when, time: timeOk ? row.time : null, dueOffset: p.dueOffset,
      subchecks: [], repeat,
      ...(row.goal ? { goal: row.goal } : {}),
      ...(p.anchorKey ? { anchorKey: p.anchorKey } : {}),
      ...(groupOf(row) ? { sectionKey: groupOf(row)! } : {}),
      ...(p.dueDate ? { dueDate: p.dueDate } : {}),
    };
    if (on) {
      const n = steps.length + 1;
      const original = pastedRows.get(row.key);
      // A task awaiting its milestone cannot store a clock until it has a day (take-v14).
      if (original?.time && timeOk && row.task?.do_unit === 'none' && p.anchorKey && p.anchorKey === original.anchorKey) step.time = original.time;
      stepId = original?.id ?? (lineIds ? lineIds[n - 1] : `step-${n}`);
      step.id = stepId;
      step.subchecks = row.checks.map((title, i) => ({ id: original?.subchecks[i]?.id ?? `check-${lineIds ? stepId!.slice(5) : n}-${i + 1}`, title }));
      subchecks += 1 + step.subchecks.length;
      // Words: the Flow step's own (public), then the values that go (준비물, 걸리는 시간 by default; the rest by switch).
      const lines: string[] = [];
      const add = (line: string) => { if (line && !lines.includes(line)) lines.push(line); };
      const words = row.from ? null : wordsOf.get(row.key) ?? null;
      // Never opt a personal memo into a link. Restore only the already published words.
      const memo = row.task?.memo ?? row.repeat?.memo ?? row.series?.definition.memo;
      const duration = original && row.task ? stepDuration(original.description) : null;
      const publicMemo = original && stepMemo(original.description, duration);
      const sameMemo = original && publicMemo && publicMemo === memo;
      const sameDuration = duration && values.some(v => v.kind === 'duration' && v.on && v.text === duration);
      if (sameMemo) add(sameDuration ? original.description : publicMemo);
      if (row.from?.description) add(block(row.from.description, 20000));
      else if (words?.shared) for (const l of block(words.shared, 2000).split('\n')) add(l);
      for (const kind of ['supplies', 'duration', 'memo', 'place', 'cost', 'links'] as const) {
        const v = values.find(x => x.kind === kind && x.on);
        if (!v || (kind === 'duration' && sameMemo && sameDuration)) continue;
        if (kind === 'supplies') add(`준비물: ${v.text}`);
        else if (kind === 'duration') add(`걸리는 시간: ${v.text}`);
        else if (kind === 'memo') add(v.text);
        else if (kind === 'place') add(`장소: ${v.text}`);
        else if (kind === 'cost') add(`비용: ${v.text}`);
        else for (const l of v.text.split('\n')) add(`링크: ${l}`);
      }
      step.description = clip(lines.join('\n'), 20000);
      if (row.from) {
        step.completion = block(row.from.completion, 2000);
        step.caution = block(row.from.caution, 2000);
        step.sourceUrl = safeUrl(row.from.sourceUrl);
      } else if (words?.caution) step.caution = block(words.caution, 2000);
      steps.push(step);
    }
    const lineDraft = { ...step, title: '' };
    outRows.push({
      key: row.key, title: row.title, repeat: !!repeat, sectionKey: row.folderSection, on, stepId, kind: p.kind,
      whenText: dateWords(lineDraft, name => anchors.find(a => a.key === name)?.label ?? ''),
      mine: row.mine, edits: row.edits, near: p.near, linkable: p.linkable, linked: p.linked, values,
      done: row.task?.status === 'done',
    });
  }
  if (steps.length > FLOW_V14_LIMITS.steps || subchecks > SUBCHECK_TOTAL) issue('step-limit');

  const draftAnchors: FlowAnchorDef[] = anchors.map(a => ({ key: a.key, label: a.label, ...(a.base ? { base: { ...a.base } } : {}) }));
  // A new paste can have a private folder name (including the automatic ' 2' suffix).
  // Only a subsequent edit of the folder can change the title of the published plan.
  const { created_at, updated_at } = input.folder;
  const title = pasted && created_at && created_at === updated_at ? pasted.title : input.folder.title;
  const draft: FlowDraftV14 = {
    title: oneLine(options.title ?? title, 100) || '이름 없는 Flow',
    summary: block(options.summary, 20000),
    authorLabel: oneLine(options.authorLabel, 100),
    source: { kind: 'mine', label: '', url: '' },
    anchor: basis === 'last' ? 'last' : 'first',
    steps,
    ...(draftAnchors.length ? { anchors: draftAnchors } : {}),
    ...(draftSections.length ? { sections: draftSections } : {}),
  };
  const planText = planTextOf(draft);
  if ([...planText].length > PLAN_TEXT_MAX) issue('text-too-long');

  const onRows = outRows.filter(r => r.on);
  const count = (f: (r: FlowSendRow) => boolean) => onRows.filter(f).length;
  const valueCount = (kinds: readonly FlowSendValueKind[]) => {
    const all = outRows.flatMap(r => r.values.filter(v => kinds.includes(v.kind)));
    return { all: all.length, on: all.filter(v => v.on).length };
  };
  return {
    shape, basis, suggestedBasis, draft, planText,
    anchors: anchors.map(a => ({ key: a.key, label: a.label, date: a.date })),
    sections, rows: outRows,
    counts: {
      steps: steps.length, linked: count(r => r.kind === 'linked'), fixed: count(r => r.kind === 'fixed'), none: count(r => r.kind === 'none'),
      off: outRows.length - onRows.length,
      mine: { all: outRows.filter(r => r.mine === 'added' || r.mine === 'edited').length, on: count(r => r.mine === 'added' || r.mine === 'edited') },
      near: count(r => r.kind === 'fixed' && !!r.near),
      memo: valueCount(['memo']), extras: valueCount(EXTRA_KINDS),
      anchors: draftAnchors.length, sections: draftSections.length,
    },
    issues,
  };
}

/** F6: the date words of one step of `draft` (no title), as its plan-text line writes them ('마감 20일 전'); '' without a date. */
export function stepDateWords(draft: FlowDraftV14, step: FlowStepV14): string {
  const anchors = draft.anchors ?? [];
  const label = new Map(anchors.map(a => [a.key, a.label]));
  return dateWords({ ...step, title: '' }, key => label.get(key) ?? anchors[0]?.label ?? '').trim();
}

// ───────── v1.4 plan text ─────────
/** The date words of a step's line (no title): what the row shows and what the plan text writes before the title. */
function dateWords(step: FlowStepV14, labelOf: (key: string) => string): string {
  const name = labelOf(step.anchorKey ?? '');
  const at = (w: FlowWhen) => (w.unit === 'fixed' ? mdWords(w.date) : w.unit === 'monthday' ? `${name} ${gapWords({ months: w.offset, days: 0 })}`
    : w.unit === 'week' ? `${name} ${gapWords({ months: 0, days: w.offset * 7 })}` : w.unit === 'month' ? `${name} ${gapWords({ months: w.offset, days: 0 })}`
      : `${name} ${gapWords({ months: 0, days: w.offset })}`);
  const due = step.dueOffset !== null ? `${name} ${gapWords(gapOfOffset(step.dueOffset))}` : step.dueDate ? mdWords(step.dueDate) : null;
  const start = step.when.unit !== 'none' ? at(step.when) : null;
  const words = (...parts: (string | null | false)[]) => parts.filter(Boolean).join(' ');
  // The clock never starts a line (two such lines make the reader take the text for a video's chapter list).
  if (step.repeat) {
    const r = step.repeat;
    const end = r.untilOffset !== null ? `(${name} ${gapWords(gapOfOffset(r.untilOffset))}까지)` : r.count ? `(${r.count}번)` : null;
    return words(start && `${start}부터`, ruleWords(r.rule, step.goal), step.time, step.title, end);
  }
  if (start && due) return words(`${start}부터`, step.time, `${due}까지`, step.title);
  if (start) return words(start, step.time, step.title);
  if (due) return words(`${due}까지`, step.title);
  return step.title;
}

/** A step's words under its line: '> ' lines (하위 할 일 '> - '), 주의 '※ '. The reader keeps them as the step's words. */
function memoLines(s: FlowStepV14): string[] {
  const out: string[] = [];
  // a memo line like '- 종이 상자 크기 확인' goes out as '> 메모: - …', so it does not read back as a 하위 할 일 (Codex next1 r2 B.2)
  for (const l of s.description.split('\n')) if (l.trim()) out.push(`> ${planWordLine(l.trim())}`);
  if (s.goal && !(s.repeat?.rule.period_only && s.goal.unit === '회')) out.push(`> 목표: ${s.goal.target}${s.goal.unit}`);
  for (const c of s.subchecks) out.push(`> - ${c.title}`);
  if (s.completion.trim()) out.push(`> 완료 기준: ${oneLine(s.completion, 2000)}`);
  for (const l of s.caution.split('\n')) if (l.trim()) out.push(`※ ${l.trim()}`);
  if (s.sourceUrl) out.push(`> 출처: ${s.sourceUrl}`);
  return out;
}

/**
 * The v1.4 plan text of a draft (BATCH-PLAN-v1.4 §10 grammar, read by flow/read/plan readPlanText): '● 제목', the 이정표
 * lines (a chained one names its parent and the gap), the steps with no 묶음, then each '묶음:' line and its steps. A step
 * line is its date words and its title: '이삿날 2주 전 짐 싸기', '12/6 인터넷 이전 신청', 'A부터 B까지', 'B까지', a repeat
 * '[A부터] 매주 화 목 [07:30] 운동 (이삿날 전날까지 | N번)'; its words follow as '> ' lines (하위 할 일 '> - ', 주의 '※ ';
 * a word line that starts with '- ' goes as '> 메모: - …', so it stays a word line: flow/paste-v14 planWordLine).
 * Everything here comes from the draft, so the text never holds what the draft does not.
 */
export function planTextOf(draft: FlowDraftV14): string {
  const anchors = draft.anchors ?? [];
  const label = new Map(anchors.map(a => [a.key, a.label]));
  const labelOf = (key: string) => label.get(key) ?? anchors[0]?.label ?? '';
  const sections = draft.sections ?? [];
  const known = new Set(sections.map(s => s.key));
  const lines: string[] = [`● ${oneLine(draft.title, 100)}`];
  for (const a of anchors) {
    const parent = a.base ? label.get(a.base.key) : undefined;
    lines.push(`이정표: ${a.label}${a.base && parent ? ` · ${parent} ${gapWords({ months: a.base.months, days: a.base.days })}` : ''}`);
  }
  for (const group of [null, ...sections.map(s => s.key)]) {
    const steps = draft.steps.filter(s => (s.sectionKey && known.has(s.sectionKey) ? s.sectionKey : null) === group);
    if (group !== null) {
      const sec = sections.find(s => s.key === group)!;
      const ms = sec.anchorKey ? label.get(sec.anchorKey) : undefined;
      lines.push('', `묶음: ${sec.label}${ms ? ` · 이정표 ${ms}` : ''}`);
    } else if (steps.length) lines.push('');
    for (const s of steps) lines.push(dateWords(s, labelOf), ...memoLines(s));
  }
  return lines.join('\n');
}

// ───────── plan-text check (왕복) ─────────
const stable = (x: unknown): string => JSON.stringify(x, (_k, v) => (plain(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
/** Rules that mean the same days (the reader writes 평일 for 월~금 and 매일 for every day). */
function sameRule(rule: TuRepeatRule): TuRepeatRule {
  const r = { ...rule };
  if (r.interval === 1) delete r.interval;
  if (r.freq === 'weekly' && !r.interval && !r.period_only && !r.from && (r.weekdays ?? []).join() === '1,2,3,4,5') return { freq: 'weekdays' };
  return r;
}
function sameStep(a: FlowStepV14, b: FlowStepV14 | undefined): boolean {
  if (!b) return false;
  const title = b.title === a.title || (!!a.time && b.title === `${a.time} ${a.title}`);
  const rep = (s: FlowStepV14) => (s.repeat ? { ...s.repeat, rule: sameRule(s.repeat.rule) } : null);
  // the words come back as one text: the '> ' lines without their mark, the '※' lines as they are
  const words = memoLines(a).map(l => (l.startsWith('> ') ? l.slice(2) : l)).join('\n');
  return title && b.description === words && stable(a.when) === stable(b.when) && (a.anchorKey ?? null) === (b.anchorKey ?? null)
    && (a.sectionKey ?? null) === (b.sectionKey ?? null) && stable(a.dueOffset) === stable(b.dueOffset)
    && (a.dueDate ?? null) === (b.dueDate ?? null) && (a.time ?? null) === (b.time ?? null) && stable(rep(a)) === stable(rep(b));
}

/**
 * Reads the plan text back (readPlanText → planToFlowDraftV14) and compares it with the draft: same 이정표, 묶음 and, step by
 * step, title, dates, 마감, time, repeat and the words under the line. `differs` lists the steps whose line reads back otherwise (a title holding
 * date words, a rule the reader has no words for); the copied text is still the plan, those lines just say less.
 */
export function planTextCheck(draft: FlowDraftV14, text: string = planTextOf(draft)): { same: boolean; differs: string[] } {
  const back = planToFlowDraftV14(readPlanText(text), { title: draft.title }).draft;
  if (!back) return { same: false, differs: draft.steps.map(s => s.id) };
  const anchors = (d: FlowDraftV14) => (d.anchors ?? []).map(a => ({ key: a.key, label: a.label, base: a.base ?? null }));
  const sameHead = stable(anchors(draft)) === stable(anchors(back)) && stable(draft.sections ?? []) === stable(back.sections ?? []);
  const differs = draft.steps.filter((s, i) => !sameStep(s, back.steps[i])).map(s => s.id);
  return { same: sameHead && back.steps.length === draft.steps.length && !differs.length, differs };
}
