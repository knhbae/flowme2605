// 묶음 v1.4 글 읽기 (BATCH-PLAN-v1.4 §1 P1·P5·P6, §10, §11, §12; spec/batch-v1.4/TECH-DESIGN.md §2-1).
// One reader for Flow plan text, pasted text and one-line input: the same date words, the same P6 base search, the same
// noise rules. Pure functions only: no clock (today is always passed in), no storage, no network.
//
// The local output types below mirror model/task-base.ts on the data branch (dev-v14-data) exactly; integration switches
// them to the shared ones: ReadGap = TuGap, ReadTaskBase = TuTaskBase, ReadCheck = TaskCheck (TASK_CHECK_WORDS),
// ReadOwnValues = TuV14Values.

/** months then days: '돌 1주 전' = {12, −7}, 'D-30' = {0, −30}, '1개월 전' = {−1, 0}, '같은 날' = {0, 0}. (= TuGap) */
export type ReadGap = { months: number; days: number };
/** The parser's '확인' tags; the list is fixed by the 20261204100000 own_values check (= TASK_CHECK_WORDS). */
export const READ_CHECK_WORDS = ['no-base', 'near-name', 'ampm', 'unreadable', 'multiple-dates', 'duplicate', 'checkmark', 'year-far',
  'typo', 'weekday-mismatch'] as const;
export type ReadCheck = typeof READ_CHECK_WORDS[number];
/** The task a date counts from (= TuTaskBase). `id` is the made row's id; the preview fills it with the milestone key. */
export type ReadTaskBase = { id: string; gap: ReadGap };
/** The v1.4 own_values a made task carries (= TuV14Values). */
export type ReadOwnValues = { base?: ReadTaskBase; due_base?: ReadTaskBase; milestone?: true; checks?: ReadCheck[]; section?: string };

/** Per folder (BATCH-PLAN §2 순서 3, e3). Over these the preview asks (milestones, steps) or demotes (sections). */
export const READ_LIMITS = { milestones: 3, sections: 8, steps: 500 } as const;

/** How a relative date found its base (P6): the line's own name, a near name (+ '확인'), the 묶음 milestone, the folder's first. */
export type ReadVia = 'name' | 'name-near' | 'section' | 'folder' | 'birth' | 'birth-due';
export type ReadAnchorRef = { milestoneKey: string; gap: ReadGap; via: ReadVia; phrase: string };
/** A calendar day as written. `weekday` is the 요일 written next to it, 0 = Sunday, or null. */
export type ReadDay = { year: number | null; month: number; day: number; weekday: number | null };
export type ReadPoint = { kind: 'relative'; ref: ReadAnchorRef } | { kind: 'fixed'; day: ReadDay };

/** Repeat rules as read (the simulator's shapes). Integration maps them to TuRepeatRule. */
export type ReadRepeatRule =
  | { type: 'daily' }
  | { type: 'weekly'; days: number[] | null }
  | { type: 'perWeek'; count: number }
  | { type: 'monthlyLast' }
  | { type: 'monthlyNth'; nth: number; dow: number }
  | { type: 'monthlyDay'; day: number }
  | { type: 'yearly'; months: number[]; day: number }
  | { type: 'interval'; months: number; days: number; from: 'done' | 'plan' };

export type ReadWhen =
  | { kind: 'relative'; ref: ReadAnchorRef }
  /** Rule '라' (§10, §11): a year-less day is placed before/after `refKey`'s date by the nearest linked line above (else below). */
  | { kind: 'fixed'; day: ReadDay; side: 'before' | 'after' | 'none'; refKey: string | null }
  | { kind: 'repeat'; rule: ReadRepeatRule; start: ReadPoint | null; end: { count: number } | { point: ReadPoint } | null }
  | { kind: 'lunar'; month: number; day: number; leap: boolean }
  /** Q5 (12/3): a line with only 'B까지' is the period 'import day ~ B': placed on the import day (fixed, no base), 마감 = the step's due. */
  | { kind: 'today' }
  /** No date. `noBase`: a relative date whose base was not found (e1) → no date + 'no-base'; `until`: it was a 'B까지' (Q5). */
  | { kind: 'none'; noBase: { gap: ReadGap; phrase: string; until?: true } | null }
  | { kind: 'unreadable'; phrase: string };

export type ReadTime = { hhmm: string; ampmKnown: boolean; raw: string };
export type ReadStep = {
  key: string; lineNo: number; text: string; title: string; sectionKey: string | null; phase: string | null;
  when: ReadWhen;
  /** Period 'A ~ B' (결정판 8차, §12): when = A, due = B (the existing 마감 칸). */
  due: ReadPoint | null;
  time: ReadTime | null; checks: ReadCheck[];
  /** '※'·'참고' lines and link lines attached under this step (§11, §12), in order. */
  memo: string[];
  /** Written with ✔ / [x]: the preview's '끝낸 걸로 넣기' box. */
  done: boolean;
  /** Phone typos fixed before reading ('젼' → '전', …); non-empty adds 'typo'. */
  fixes: string[];
};
export type ReadMilestone = { key: string; name: string; lineNo: number; chain: { parentKey: string; gap: ReadGap } | null };
export type ReadSection = { key: string; name: string; lineNo: number; milestoneKey: string | null };
export type ReadHeading = { name: string; lineNo: number; demoted: boolean };

/** Why a line was not put in (preview '안 넣은 줄 N'; each can be put back). */
export type ReadDropWhy = 'emoji' | 'hashtag' | 'timestamp' | 'promo' | 'table-separator' | 'closing-note' | 'no-task-above';
export type ReadLineKind = 'blank' | 'milestone' | 'section' | 'heading' | 'step' | 'memo' | 'dropped';
export type ReadLine = { lineNo: number; raw: string; kind: ReadLineKind; why?: ReadDropWhy; stepKey?: string; memoKind?: 'note' | 'link' | 'memo' };
export type ReadAsk = { kind: 'milestone-limit'; count: number } | { kind: 'step-limit'; count: number };

export type ReadPlan = {
  milestones: ReadMilestone[]; sections: ReadSection[]; headings: ReadHeading[]; steps: ReadStep[]; lines: ReadLine[];
  /** e3: the 9th 묶음 onward is read as a heading line (info flag in the preview). */
  demotedSections: { name: string; lineNo: number }[];
  /** e3: 4+ milestones or 500+ steps → the preview must ask ('하나 빼기' / '둘로 나누기'), never cut silently. */
  asks: ReadAsk[];
  /** A milestone chain that closed a loop is read as a standalone milestone (the later line). */
  brokenChains: { key: string; lineNo: number }[];
};
