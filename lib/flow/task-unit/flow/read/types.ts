// 묶음 v1.4 글 읽기 (BATCH-PLAN-v1.4 §1 P1·P5·P6, §10, §11, §12; spec/batch-v1.4/TECH-DESIGN.md §2-1).
// One reader for Flow plan text, pasted text and one-line input: the same date words, the same P6 base search, the same
// noise rules. Pure functions only: no clock (today is always passed in), no storage, no network.
//
// The output value types are the shared ones in model/task-base.ts (integration int-v14, 12/3); the Read* names stay as
// aliases so the reader reads the same.
import { TASK_CHECK_WORDS, type TaskCheck, type TuGap, type TuTaskBase, type TuV14Values } from '../../model/task-base';

/** months then days: '돌 1주 전' = {12, −7}, 'D-30' = {0, −30}, '1개월 전' = {−1, 0}, '같은 날' = {0, 0}. */
export type ReadGap = TuGap;
/** The parser's '확인' tags: the one list, fixed by the 20261204100000 own_values check. */
export const READ_CHECK_WORDS = TASK_CHECK_WORDS;
export type ReadCheck = TaskCheck;
/** The task a date counts from. `id` is the made row's id; the preview fills it with the milestone key. */
export type ReadTaskBase = TuTaskBase;
/** The v1.4 own_values a made task carries. */
export type ReadOwnValues = TuV14Values;

/** Per folder (BATCH-PLAN §2 순서 3, e3). Over these the preview asks (milestones, steps) or demotes (sections). */
export const READ_LIMITS = { milestones: 3, sections: 8, steps: 500 } as const;

/** How a relative date found its base (P6): the line's own name, a near name (+ '확인'), the 묶음 milestone, the folder's first. */
export type ReadVia = 'name' | 'name-near' | 'section' | 'folder' | 'birth' | 'birth-due' | 'start';
export type ReadAnchorRef = {
  milestoneKey: string; gap: ReadGap; via: ReadVia; phrase: string;
  /** Rules v2 'N주차 X요일' (PASTE-RULES 3절): the first such 요일 (0 = Sunday) on or after milestone + gap. */
  weekday?: number;
};
/** A calendar day as written. `weekday` is the 요일 written next to it, 0 = Sunday, or null. */
export type ReadDay = { year: number | null; month: number; day: number; weekday: number | null };
export type ReadPoint = { kind: 'relative'; ref: ReadAnchorRef } | { kind: 'fixed'; day: ReadDay };

/** Repeat rules as read (the simulator's shapes). Integration maps them to TuRepeatRule. */
export type ReadRepeatRule =
  | { type: 'daily' }
  /** `every`: rules v2 '격주 X요일' = every 2 weeks on those days (absent = every week). */
  | { type: 'weekly'; days: number[] | null; every?: number }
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
  /** Rules v2 (R4·R5): the list under a heading, or the 재료·준비물 lines, as the step's small checks (FlowStep.subchecks). */
  subtasks?: string[];
  /** Rules v2 (R3): the repeat came from the text's head ('매주 월수금' above the 주차 steps); the preview can turn it off. */
  headRepeat?: true;
  /** Rules v2 (R3): a lone 요일 read as every week ('금요일 치팅데이'): the preview asks '매주로 넣을까요?'. */
  askRepeat?: true;
  /**
   * Rules v2 (R11): the date came from a word counting from the paste day ('다음 주 화요일'). A folder memo paste keeps the
   * date; 1분 만들기 (a Flow for others) leaves it out with the note '오늘 기준 말이라 빼요'.
   */
  fromToday?: string;
  /** Rules v2 (R7): about how long it takes ('30분 이어 달리기', or the preface's '한 번에 20분' on a 주차 step); no data column, to-draft writes '약 N분'. */
  minutes?: number;
};
export type ReadMilestone = {
  key: string; name: string; lineNo: number; chain: { parentKey: string; gap: ReadGap } | null;
  /**
   * Rules v2 (R1·R2, 결정 b): not declared with '이정표:' but found in the text ('출발 2주 전' → 출발, '1주차' → 시작 날, a bare
   * 'D-7' → a name from the title or 'D-day'). The preview asks its date by this name. `example`: a date written next to the
   * name in the title ('시험일: 2027년 1월 8일'), only a preview example for the maker, never put in the Flow.
   */
  found?: { role: 'start' | 'event'; example: ReadDay | null };
};
export type ReadSection = { key: string; name: string; lineNo: number; milestoneKey: string | null };
export type ReadHeading = { name: string; lineNo: number; demoted: boolean };

/** Why a line was not put in (preview '안 넣은 줄 N'; each can be put back). */
export type ReadDropWhy = 'emoji' | 'hashtag' | 'timestamp' | 'promo' | 'table-separator' | 'closing-note' | 'no-task-above'
  /** Rules v2 (R4): sentences after the last blank line ('운동 전후 스트레칭 꼭 하세요!'), not tasks. */
  | 'trailing-prose'
  /** Rules v2 (R6): a pasted table's row of column names ('주차⇥요일⇥할 일'). */
  | 'table-header'
  /** Rules v2 (R6, G 12/12): a table's total row ('합계') or a row whose status is '취소'. */
  | 'table-skip';
/** 'title' / 'preface' / 'subtask' come only from rules v2 (the text's title line, the lines under it, a heading's list). */
export type ReadLineKind = 'blank' | 'milestone' | 'section' | 'heading' | 'step' | 'memo' | 'dropped' | 'title' | 'preface' | 'subtask';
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
  /** Rules v2 (R4): the text's first line read as the Flow's title (its 기준 날 example taken out), or null. */
  title?: string | null;
  /** Rules v2 (R4): the lines between the title and the first blank line (their repeat words cover the whole text, R3). */
  preface?: string[];
  /** Rules v2 (R3, 결정 c): the repeat written in the title or preface, put on every 주차 step and every undated step. */
  headRepeat?: ReadRepeatRule | null;
  /**
   * Rules v2 (R8·R9): '단계로 나눌 곳을 못 찾았어요' — the screen offers '문단마다 한 단계로' and the AI request copy
   * (`NO_SPLIT_REQUEST`) instead of a plan to fix. 'chapters': a chapter list with only greetings; 'one-line': one long line
   * with no list or date marks; 'prose': sentences, not a list; 'one-vague-step': one long step with no date, repeat or time.
   */
  noSplit?: { why: 'chapters' | 'one-line' | 'prose' | 'one-vague-step' };
  /** (12/12) The text ran past READ_LINE_CAP lines and only its first lines were read: the screen says so (line-cap cutNotice). */
  cut?: { read: number; total: number };
};
