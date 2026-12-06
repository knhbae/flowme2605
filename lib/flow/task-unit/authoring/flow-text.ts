/**
 * Pure Flow text parser & date resolver (no I/O, no React).
 * Implements the 1st-wave Korean natural-language timing & structure rules from
 * FLOW-AUTHORING-RETHINK-v2-20261123 (§2–§6).
 */
import { parseGoal, type Goal } from './goal';

export type ISODate = string;

export type FlowLineLayer = 'title' | 'anchor' | 'phase' | 'task' | 'note' | 'blank';

export type AnchorKindType = 'date' | 'calendar' | 'none';

/** Document-level anchor specification parsed from text or passed via options. */
export type FlowAnchor =
  | { kind: 'date'; label: string; exampleDate?: ISODate }
  | { kind: 'calendar'; year?: number }
  | { kind: 'none' };

/** Concrete anchor specification for date resolution. */
export type AnchorKind =
  | { kind: 'date'; label?: string; exampleDate?: ISODate }
  | { kind: 'calendar'; year?: number }
  | { kind: 'none' };

type ConcreteAnchorKind =
  | { kind: 'date'; label?: string; exampleDate: ISODate }
  | { kind: 'calendar'; year: number }
  | { kind: 'none' };

/** ISO weekday: 1 = 월, 2 = 화, 3 = 수, 4 = 목, 5 = 금, 6 = 토, 7 = 일. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type TimingSpan = {
  /** Exact matched substring inside the line's prefix-stripped text. */
  raw: string;
  /** Inclusive start offset inside the line's prefix-stripped text. */
  start: number;
  /** Exclusive end offset inside the line's prefix-stripped text. */
  end: number;
};

/** Rule 1: 1주차, 1~2주차 */
export type WeekNumberTiming = TimingSpan & {
  kind: 'week-number';
  startWeek: number;
  endWeek: number;
};

/** Rule 2: 2주 전, 8~7주 전, 3일 전, 1일 뒤, D-7, D+1, 2달 전, 1개월 뒤, 1개월 안에 */
export type RelativeOffsetTiming = TimingSpan & {
  kind: 'relative-offset';
  unit: 'day' | 'week' | 'month';
  direction: 'before' | 'after' | 'within';
  from: number;
  to: number;
  isRange: boolean;
  notation: 'korean' | 'd-day';
  /**
   * v7.8: "3개월 전부터 2주", "석 달 전부터 1주간" — from the same day N months off, for M weeks (7M days). A plain
   * "3개월 전" phase is the whole month. 12/1 flow-dates: a "N개월 뒤" / "N~M개월 뒤" phase counts from the anchor's own
   * day (생후 2개월 = 생일 11/27 → 1/27 ~ 2/26; 4~6개월 → 3/27 ~ 6/26), not whole calendar months.
   */
  spanWeeks?: number;
};

/** Rule 3: 당일, 전날, 다음 날, D-day (v6.2: 디데이, 이튿날, 전전날 = -2) */
export type AnchorDayTiming = TimingSpan & {
  kind: 'anchor-day';
  offsetDays: -2 | -1 | 0 | 1;
};

/** Rule 4: 1일째, 3일째, 10일차 */
export type DayNumberTiming = TimingSpan & {
  kind: 'day-number';
  day: number;
};

/**
 * Rule 5: 매주 월·수·금, 매일, 2일마다. flow-a1 #3 (12/7): 2주마다 · 격주 (every-n-weeks), 6개월마다 · 두 달마다 · 1년마다
 * (every-n-months, a year as 12 months). An interval counts from the day a round is done ("마지막 청소한 날부터 2주마다"
 * says the same); `from: 'plan'` when "정해진 날부터" comes right before it (the planned days whatever day a round is done).
 */
export type RepeatTiming = TimingSpan & { kind: 'repeat'; from?: 'plan' } & (
  | { pattern: 'weekly'; weekdays: IsoWeekday[] }
  | { pattern: 'daily' }
  | { pattern: 'every-n-days'; intervalDays: number }
  | { pattern: 'every-n-weeks'; intervalWeeks: number }
  | { pattern: 'every-n-months'; intervalMonths: number }
);

/** Rule 6: 월요일, 토, 1주차 월 */
export type WeekdayInWeekTiming = TimingSpan & {
  kind: 'weekday-in-week';
  weekday: IsoWeekday;
  weekNumber: number | null;
};

/** Rule 7: 주 1회 .. 주 7회 (task only, anchor kind 'date') */
export type WeeklyCountTiming = TimingSpan & {
  kind: 'weekly-count';
  count: number;
};

/**
 * Rule 8: 5월, 10월, 매년 10월, 5~6월 (anchor kind 'calendar' only).
 * v6.2: "5월 15일" / "매년 11월 20일" carry `day` (a single day of that month).
 */
export type CalendarMonthTiming = TimingSpan & {
  kind: 'calendar-month';
  startMonth: number;
  endMonth: number;
  yearly: boolean;
  day?: number;
};

/**
 * v6.2 Rule 9 (anchor kind 'date'): 12월 14일, 2027년 3월 3일. On a task: that day. On a phase: the phase's own date
 * (예: 과목별 시험일) — tasks under it count 전날 · 3일 전 · 2주 전 from this date instead of the document anchor.
 * Without a year, the year that puts the day nearest the anchor is used.
 */
export type AbsoluteDateTiming = TimingSpan & {
  kind: 'absolute-date';
  year: number | null;
  month: number;
  day: number;
};

export type FlowTiming =
  | WeekNumberTiming
  | RelativeOffsetTiming
  | AnchorDayTiming
  | DayNumberTiming
  | RepeatTiming
  | WeekdayInWeekTiming
  | WeeklyCountTiming
  | CalendarMonthTiming
  | AbsoluteDateTiming;

export type FlowPhaseVariant =
  | { kind: 'optional' }
  | { kind: 'choice'; group: string };

export type FlowNoteKind = 'caution' | 'bullet' | 'field' | 'text';

/** v6.2 task details ("세부 정보"): an indented "이름: 값" line with a known name. Unknown names stay 'text' notes. */
export type FlowFieldKey =
  | 'time' | 'due' | 'repeat' | 'alarm' | 'place' | 'note' | 'color' | 'priority' | 'tz'
  | 'cost' | 'prep' | 'duration' | 'check' | 'goal';

export type FlowNote = {
  lineIndex: number;
  kind: FlowNoteKind;
  /** Trimmed line text (preserves "주의:" or "- " prefix). */
  text: string;
  /** Content with "주의:" or "- " prefix stripped. */
  content: string;
  /** Present when kind === 'field': the canonical key, the name as written, and the value after the colon. */
  field?: { key: FlowFieldKey; name: string; value: string };
};

export type FlowTask = {
  id: string;
  lineIndex: number;
  raw: string;
  /** Line text after stripping leading indentation, list markers ("☐", "-", "1.") and a leading "[선택]". */
  text: string;
  /** Task title with recognized timing words stripped. */
  title: string;
  timing: FlowTiming | null;
  /**
   * v6.2: where `timing` came from — the task line, or its "반복:" detail line when the line has none. flow-a1 #3: or a
   * "메모:" line that is only a repeat ("메모: 마지막 청소한 날부터 2주마다."), when neither has one. A complete
   * "할 일: 2주마다." with no plan date is a named cadence and does not introduce a date anchor.
   */
  timingSource?: 'line' | 'repeat-field' | 'memo' | 'named-cadence';
  /** v6.2: a "[선택]" task, left out unless its id is in `include.optional`. */
  optional?: boolean;
  /** v6.2: weekdays written in the 반복 detail ("주 4회 (월·화·목·토)"), Monday = 1. */
  weekdays?: IsoWeekday[];
  /** v6.2: weeks written in the 반복 detail ("· 6주"), used when the task's phase has no range. */
  repeatWeeks?: number;
  /** 기록 종류 v3: the "목표: 8잔" detail (a number and a unit; a period word is read and dropped). */
  goal?: Goal;
  phaseId: string | null;
  phaseTitle: string | null;
  notes: FlowNote[];
};

export type FlowPhase = {
  id: string;
  lineIndex: number;
  raw: string;
  /** Line text after stripping leading indentation and "●" / "## " prefix. */
  text: string;
  /**
   * Phase title with [선택] markers stripped. v6.2: a timing word is taken out only when a "·" or ":" separates it
   * from the name ("4~3주 전 · 주제 정하기" → "주제 정하기", "운영체제 · 12월 14일" → "운영체제"); otherwise it is part of the
   * name ("출발 2주 전", "전날").
   */
  title: string;
  timing: FlowTiming | null;
  /** Optional or pick-one variant marker parsed from [선택] / [선택: 그룹]. */
  variant?: FlowPhaseVariant;
  /** Visual hint: true when an untimed phase heading ends with a Korean condition ending. */
  isCondition: boolean;
  notes: FlowNote[];
  tasks: FlowTask[];
};

export type FlowVariantOption = {
  /** Unique stable option ID (matches the phase ID). */
  id: string;
  /** Cleaned phase title displayed as the option label. */
  title: string;
  phaseId: string;
  phase: FlowPhase;
};

export type FlowVariantGroup = {
  group: string;
  phaseIds: string[];
  phases: FlowPhase[];
  /** Options in document order, each keyed by a unique stable ID. */
  options: FlowVariantOption[];
  /** Duplicate option titles found within this group (empty when all titles are unique). */
  duplicateTitles: string[];
};

export type FlowParsedLine = {
  lineIndex: number;
  raw: string;
  layer: FlowLineLayer;
  text: string;
  timing: FlowTiming | null;
};

export type FlowTextDoc = {
  title: string;
  /** Discriminated anchor model: 'date' | 'calendar' | 'none'. */
  anchor: FlowAnchor;
  /** Legacy convenience field: non-empty anchor label when anchor.kind === 'date', otherwise null. */
  anchorName: string | null;
  phases: FlowPhase[];
  /** Pick-one [선택: 이름] phase groups in first-appearance order for import toggling. */
  variantGroups: FlowVariantGroup[];
  /** Optional [선택] phases in document order for import toggling. */
  optionalPhases: FlowPhase[];
  unphasedTasks: FlowTask[];
  tasks: FlowTask[];
  lines: FlowParsedLine[];
  /** Structural document warnings (e.g. duplicate option titles in one [선택: 묶음] group). */
  warnings: FlowWarning[];
};

export type ParseTimingOptions = {
  anchorKind?: AnchorKindType;
  ignoredTokens?: readonly string[] | ReadonlySet<string>;
};

export type ParseFlowOptions = {
  layers?: readonly (FlowLineLayer | null | undefined)[];
  anchor?: FlowAnchor;
  anchorKind?: AnchorKindType;
  ignoredTokens?: readonly string[] | ReadonlySet<string>;
};

export type DateRange = {
  start: ISODate;
  end: ISODate;
};

export type WeeklyCountWeek = DateRange & {
  /** Effective target count for this week chunk: min(N, days in chunk). */
  count: number;
};

export type ResolveDatesSelection = {
  /** IDs of `[선택]` optional phases (and, since v6.2, `[선택]` tasks) to include. */
  optional?: readonly string[];
  /** Map from `[선택: 그룹]` group name to the chosen option/phase ID (selection is by ID only). */
  groups?: Readonly<Record<string, string | null | undefined>>;
};

export type ResolveDatesOptions = {
  include?: ResolveDatesSelection;
  /**
   * v6.2: weeks counted from the anchor for a repeat or "주 N회" task whose phase has no range (a 반복 plan without
   * phases: "주 4회 홈트 6주"). A task's own "반복: … · N주" wins. Unset keeps the old behavior (no dates).
   */
  defaultRepeatWeeks?: number;
  /**
   * v6.2: a task's own "· N주" under a one-day phase or no phase counts back from that day (정해진 날 plans: the weeks
   * before the exam). Unset counts forward (반복 plans: from the start day).
   */
  repeatWeeksBack?: boolean;
};

export type ResolvedTaskNoneReason =
  | 'no-timing'
  | 'anchor-none'
  | 'missing-anchor'
  | 'invalid-anchor'
  | 'missing-phase-range'
  | 'phase-not-single-week'
  | 'out-of-range'
  | 'range-too-large'
  | 'repeat-limit-exceeded';

export type FlowWarningCode =
  | 'missing-anchor'
  | 'invalid-anchor'
  | 'missing-phase-range'
  | 'phase-not-single-week'
  | 'out-of-range'
  | 'range-too-large'
  | 'repeat-limit-exceeded'
  | 'weekly-count-clamped'
  | 'duplicate-variant-title'
  | 'invalid-variant-selection';

export type FlowWarning = {
  code: FlowWarningCode;
  message: string;
  lineIndex: number;
  phaseId: string | null;
  taskId: string | null;
};

export type ResolvedTaskSchedule =
  | { kind: 'day'; date: ISODate }
  | { kind: 'repeat'; dates: ISODate[]; range: DateRange }
  | { kind: 'weekly-count'; count: number; weeks: WeeklyCountWeek[]; range: DateRange }
  | { kind: 'range'; start: ISODate; end: ISODate; inherited: boolean }
  | { kind: 'none'; reason: ResolvedTaskNoneReason };

export type ResolvedTask = {
  task: FlowTask;
  phaseId: string | null;
  schedule: ResolvedTaskSchedule;
  /** Concrete YYYY-MM-DD dates for single-day or repeat tasks; empty for range, weekly-count, or undated tasks. */
  dates: ISODate[];
  /** Concrete date range for range, repeat, or weekly-count tasks; null for single-day or undated tasks. */
  range: DateRange | null;
  warning?: FlowWarning;
};

export type ResolvedPhase = {
  phase: FlowPhase;
  range: DateRange | null;
  rangeError?: 'out-of-range' | 'range-too-large';
  tasks: ResolvedTask[];
};

export type ResolvedFlowDoc = {
  doc: FlowTextDoc;
  /** Concrete ISO date when anchorKind.kind === 'date', null for 'calendar' or 'none'. */
  anchor: ISODate | null;
  anchorKind: AnchorKind;
  phases: ResolvedPhase[];
  unphasedTasks: ResolvedTask[];
  tasks: ResolvedTask[];
  /** Tasks whose schedule.kind === 'none'. */
  undatedTasks: ResolvedTask[];
  /** Document, selection, and resolution warnings (date/timing warnings are omitted when anchorKind.kind === 'none'). */
  warnings: FlowWarning[];
};

// --- Calendar helpers (pure UTC, no external dependencies) ---

const DAY_MS = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Maximum calendar span in days across years 0001..9999 (~3.65M days). */
const MAX_CALENDAR_DAY_OFFSET = 4_000_000;
const MAX_CALENDAR_MONTH_OFFSET = 120_000;

/** Expansion caps to keep phase ranges and repeat schedules bounded. */
export const MAX_RANGE_WEEKS = 60;
export const MAX_RANGE_DAYS = MAX_RANGE_WEEKS * 7;
export const MAX_REPEAT_DATES = 400;

function parseUtcNoon(date: string): Date {
  return new Date(`${date}T12:00:00.000Z`);
}

function isIsoDate(value: string): boolean {
  if (typeof value !== 'string' || value.length !== 10 || !ISO_DATE_RE.test(value) || value.startsWith('0000')) {
    return false;
  }
  const d = parseUtcNoon(value);
  const time = d.getTime();
  if (!Number.isFinite(time)) return false;
  const year = d.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) return false;
  return d.toISOString().slice(0, 10) === value;
}

function isValidCalendarYear(year: unknown): year is number {
  return typeof year === 'number' && Number.isInteger(year) && year >= 1 && year <= 9999;
}

function tryAddDays(date: string, days: number): string | null {
  if (!Number.isSafeInteger(days) || Math.abs(days) > MAX_CALENDAR_DAY_OFFSET) return null;
  const d = new Date(parseUtcNoon(date).getTime() + days * DAY_MS);
  const time = d.getTime();
  if (!Number.isFinite(time)) return null;
  const year = d.getUTCFullYear();
  if (!(year >= 1 && year <= 9999)) return null;
  return d.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): number {
  return Math.round((parseUtcNoon(to).getTime() - parseUtcNoon(from).getTime()) / DAY_MS);
}

/** ISO weekday: Monday = 1 .. Sunday = 7. */
function isoWeekday(date: string): IsoWeekday {
  const day = parseUtcNoon(date).getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

function tryShiftYearMonth(
  year: number,
  month1Based: number,
  deltaMonths: number,
): { year: number; month: number } | null {
  if (!Number.isSafeInteger(deltaMonths) || Math.abs(deltaMonths) > MAX_CALENDAR_MONTH_OFFSET) {
    return null;
  }
  const total = year * 12 + (month1Based - 1) + deltaMonths;
  const newYear = Math.floor(total / 12);
  const newMonth = ((total % 12) + 12) % 12 + 1;
  if (!(newYear >= 1 && newYear <= 9999)) return null;
  return { year: newYear, month: newMonth };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function tryAddMonthsClamped(date: string, deltaMonths: number): string | null {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const shifted = tryShiftYearMonth(year, month, deltaMonths);
  if (!shifted) return null;
  const clampedDay = Math.min(day, daysInMonth(shifted.year, shifted.month));
  return formatYmd(shifted.year, shifted.month, clampedDay);
}

function tryMonthRangeShifted(date: string, deltaMonths: number): DateRange | null {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const shifted = tryShiftYearMonth(year, month, deltaMonths);
  if (!shifted) return null;
  const lastDay = daysInMonth(shifted.year, shifted.month);
  return {
    start: formatYmd(shifted.year, shifted.month, 1),
    end: formatYmd(shifted.year, shifted.month, lastDay),
  };
}

// --- Timing parser ---

const WORD_BEFORE_RE = /[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9]/;
const HANGUL_RE = /[가-힣ㄱ-ㅎㅏ-ㅣ]/;
const ASCII_OR_HANGUL_RE = /[가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9]/;

/**
 * Allowed Korean particles immediately attached after a recognized timing phrase (longest-first).
 * Must not be immediately followed by another Hangul character so noun-gluing (e.g. "전날에어컨",
 * "1주차의미", "1주차장", "전날씨") is still rejected.
 */
const TRAILING_PARTICLE_RE = /^(?:에는|까지|부터|안에|전에|에서|동안|에|엔|의|쯤)(?![가-힣ㄱ-ㅎㅏ-ㅣ])/;

/**
 * Allowed Korean particles immediately attached after a weekly-count token ("주 N회").
 * Supports frequency-specific suffixes like "씩", "정도", "만", "은", "는" while still rejecting
 * glued nouns like "주 3회전", "주 3회차", "주 3회분".
 */
const WEEKLY_COUNT_PARTICLE_RE =
  /^(?:씩이나|씩은|씩만|씩|정도|이상|에는|까지|부터|에서|동안|에|엔|의|쯤|은|는|만)(?![가-힣ㄱ-ㅎㅏ-ㅣA-Za-z0-9])/;

const PRECEDED_BY_SAENGHU_RE = /생후\s*$/;
const PRECEDED_BY_COMPLETION_RE = /(?:끝낸\s*뒤|끝낸\s*후|완료\s*후)\s*$/;
/**
 * flow-a1 #3: "정해진 날부터 2주마다" keeps the planned days (from: 'plan'), and those words are part of the timing (they leave
 * the task's name); otherwise an interval counts from the day a round is done.
 */
const PRECEDED_BY_PLAN_RE = /정해진\s*날(?:짜)?\s*부터\s*$/;
function withPlanLead<T extends { start: number; raw: string }>(text: string, timing: T): T & { from?: 'plan' } {
  const m = PRECEDED_BY_PLAN_RE.exec(text.slice(Math.max(0, timing.start - 12), timing.start));
  return m ? { ...timing, start: timing.start - m[0].length, raw: m[0] + timing.raw, from: 'plan' } : timing;
}

/** v6.2: native Korean day counts used with 전/뒤/후 (하루 전, 사흘 뒤, 보름 전). */
const KOREAN_DAY_WORDS: Record<string, number> = {
  하루: 1, 이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6, 이레: 7, 열흘: 10, 보름: 15,
};
/** v6.2: month counts written as words (한 달 전, 석 달 전, 두 개월 뒤). */
const KOREAN_MONTH_WORDS: Record<string, number> = {
  한: 1, 두: 2, 세: 3, 석: 3, 네: 4, 넉: 4, 다섯: 5, 여섯: 6,
};

const WEEKDAY_MAP: Record<string, IsoWeekday> = {
  월: 1,
  화: 2,
  수: 3,
  목: 4,
  금: 5,
  토: 6,
  일: 7,
};

// Heuristics for bare single-letter weekdays (Rule 6b):
// Reject ordinary-word collocations for ambiguous 1-char Korean nouns ("일" = work, "목" = neck,
// "화" = anger, "수" = bound noun / number) while allowing clear weekday uses (explicit separator,
// leading number/measurement, or mid-line weekday followed by a number or task word).
const BARE_EXPLICIT_SEP_RE = /^(?:[ \t]*[·ㆍ:：—–|][ \t]*|[ \t]+-[ \t]+)\S/;
const BARE_SPACE_DIGIT_RE = /^[ \t]+(\d\S*)/;
const BARE_SPACE_WORD_RE = /^[ \t]+([가-힣A-Za-z][가-힣A-Za-z0-9·ㆍ/-]*)/;
const ITEM_COUNTER_RE = /^\d+\s*(?:개|가지|건|명|권|장|병|잔|통|봉|팩|원|만|천|백|억)(?![가-힣A-Za-z])/;

const IL_ORDINARY_AFTER_RE =
  /^(?:정리|마무리|처리|끝|하기|보기|계획|점검|확인|검토|목록|체크|나누|분배|시작|우선|줄이|미루|기록|회고|보고|진행|준비|몰아|배정|파악|요약|비우)/;
const MOK_ORDINARY_AFTER_RE =
  /^(?:스트레칭|풀기|풀어|마사지|돌리|이완|찜질|온찜질|냉찜질|주변|운동|통증|보호|관리|워밍업|결림|뭉침|근력|디스크|테이핑|아플|아프|가볍게|천천히|숙이|젖히|기울|근육|강화|건강|보온|어깨|허리|등|승모근|관절|뻐근|피로)/;
const HWA_ORDINARY_AFTER_RE = /^(?:풀기|다스리|내기|내지|참기|삭히|가라앉|식히)/;
const SU_ORDINARY_AFTER_RE = /^(?:있|없|세기|계산)/;

const TIME_OF_DAY_PREV_RE = /^(?:오전|오후|아침|점심|저녁|새벽|밤)$/;

function matchAttachedParticleLength(tail: string, weeklyCount = false): number {
  const re = weeklyCount ? WEEKLY_COUNT_PARTICLE_RE : TRAILING_PARTICLE_RE;
  const m = re.exec(tail);
  return m ? m[0].length : 0;
}

function hasValidBefore(text: string, start: number): boolean {
  return start === 0 || !WORD_BEFORE_RE.test(text[start - 1]);
}

/**
 * Ensures a numeric timing token at `start` is not the tail of a larger numeric token
 * such as a decimal ("1.5주 전"), thousands-grouped number ("1,500일 전"),
 * fraction ("1/2주차", "1 / 2주 전"), or range ("0~2주차", "0 ~ 2주차").
 */
function hasValidNumericStart(text: string, start: number): boolean {
  if (!hasValidBefore(text, start)) return false;
  if (start === 0) return true;

  const prev = text[start - 1];
  if (prev === '.' || prev === '/' || prev === '／') return false;
  if (prev === ',' && start >= 2 && text[start - 2] >= '0' && text[start - 2] <= '9') {
    return false;
  }

  let i = start - 1;
  while (i >= 0 && (text[i] === ' ' || text[i] === '\t')) i--;
  if (
    i >= 0 &&
    (text[i] === '~' ||
      text[i] === '～' ||
      text[i] === '–' ||
      text[i] === '-' ||
      text[i] === '/' ||
      text[i] === '／')
  ) {
    let j = i - 1;
    while (j >= 0 && (text[j] === ' ' || text[j] === '\t')) j--;
    if (j >= 0 && text[j] >= '0' && text[j] <= '9') {
      return false;
    }
  }
  return true;
}

function hasValidAfter(
  text: string,
  end: number,
  asciiToken: boolean,
  allowParticle = true,
  weeklyCount = false,
): boolean {
  if (end >= text.length) return true;
  if (asciiToken ? !ASCII_OR_HANGUL_RE.test(text[end]) : !HANGUL_RE.test(text[end])) {
    return true;
  }
  if (allowParticle && matchAttachedParticleLength(text.slice(end, end + 6), weeklyCount) > 0) {
    return true;
  }
  return false;
}

function parseWeekdayChar(ch: string): IsoWeekday | null {
  return WEEKDAY_MAP[ch] ?? null;
}

/** Returns Hangul jongseong (batchim) index (0 = none, 4 = ㄴ, 8 = ㄹ), or -1 if non-syllable. */
function hangulBatchim(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code < 0xac00 || code > 0xd7a3) return -1;
  return (code - 0xac00) % 28;
}

function isOrdinaryBareWeekdayCollocation(wdChar: string, afterWord: string): boolean {
  if (wdChar === '일') return IL_ORDINARY_AFTER_RE.test(afterWord);
  if (wdChar === '목') return MOK_ORDINARY_AFTER_RE.test(afterWord);
  if (wdChar === '화') return HWA_ORDINARY_AFTER_RE.test(afterWord);
  if (wdChar === '수') return SU_ORDINARY_AFTER_RE.test(afterWord);
  return false;
}

function isBareSingleCharWeekday(timing: FlowTiming): boolean {
  return timing.kind === 'weekday-in-week' && timing.weekNumber === null && timing.raw.length === 1;
}

function sliceWindowAfterSpaces(text: string, pos: number, maxNonSpace = 64): string {
  let i = pos;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++;
  const prefix = i > pos ? text[pos] : '';
  return prefix + text.slice(i, Math.min(text.length, i + maxNonSpace));
}

function extractPrevWord(text: string, start: number): string {
  let end = start;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  if (end === 0) return '';
  let begin = end;
  while (begin > 0 && !/\s/.test(text[begin - 1])) begin--;
  return text.slice(begin, end);
}

const WEEKLY_COMPACT_RE = /([월화수목금토일]{2,7})/y;
const WEEKLY_ITEM_RE = /([월화수목금토일])(요일)?/y;
const WEEKLY_SEP_RE = /([ \t]*([·ㆍ,/])[ \t]*|[ \t]+)/y;

function isSpaceSeparatedBareWeekdayOrdinaryWord(text: string, wdChar: string, itemEnd: number): boolean {
  const after = sliceWindowAfterSpaces(text, itemEnd);
  if (after.length === 0) return false;

  const digitMatch = BARE_SPACE_DIGIT_RE.exec(after);
  if (digitMatch) {
    return wdChar === '일' && ITEM_COUNTER_RE.test(digitMatch[1]);
  }

  const wordMatch = BARE_SPACE_WORD_RE.exec(after);
  if (wordMatch) {
    return isOrdinaryBareWeekdayCollocation(wdChar, wordMatch[1]);
  }
  return false;
}

/**
 * Scans a weekly weekday list starting right after "매주 " (at `pos`).
 * Accepts:
 * - Punctuation-separated items (·, ㆍ, ,, /) with optional "요일" on each item
 * - Space-separated items ("매주 월 수 금", "매주 월요일 수요일", "매주 월요일 수 금")
 * - Compact unique single-char list ("매주 월수금")
 * Rejects glued words like "매주 수목원" and space-separated ordinary-word collocations
 * like "매주 월 목 스트레칭" or "매주 월요일 목 스트레칭".
 */
function scanWeeklyWeekdayList(
  text: string,
  pos: number,
): { end: number; weekdays: IsoWeekday[] } | null {
  // Strategy A: compact 2..7 unique weekday chars (e.g. "월수금", "화목")
  let compactMatch: { end: number; weekdays: IsoWeekday[] } | null = null;
  WEEKLY_COMPACT_RE.lastIndex = pos;
  const compactRe = WEEKLY_COMPACT_RE.exec(text);
  if (compactRe) {
    const raw = compactRe[1];
    const seen = new Set<string>();
    const days: IsoWeekday[] = [];
    let unique = true;
    for (const ch of raw) {
      if (seen.has(ch)) {
        unique = false;
        break;
      }
      seen.add(ch);
      const wd = parseWeekdayChar(ch);
      if (!wd) {
        unique = false;
        break;
      }
      days.push(wd);
    }
    const end = pos + raw.length;
    if (unique && hasValidAfter(text, end, false)) {
      compactMatch = {
        end,
        weekdays: [...new Set(days)].sort((a, b) => a - b) as IsoWeekday[],
      };
    }
  }

  // Strategy B: single item or punctuation/space-separated items with optional "요일" per item
  let sepMatch: { end: number; weekdays: IsoWeekday[] } | null = null;
  WEEKLY_ITEM_RE.lastIndex = pos;
  const firstRe = WEEKLY_ITEM_RE.exec(text);
  if (firstRe) {
    const firstWd = parseWeekdayChar(firstRe[1]);
    if (firstWd) {
      const days: IsoWeekday[] = [];
      const seen = new Set<IsoWeekday>();
      let cursor = pos + firstRe[0].length;

      // Validate boundary of first item: must be valid end or followed by a separator
      WEEKLY_SEP_RE.lastIndex = cursor;
      const firstSepAhead = WEEKLY_SEP_RE.test(text);
      if (hasValidAfter(text, cursor, false) || firstSepAhead) {
        days.push(firstWd);
        seen.add(firstWd);
        if (hasValidAfter(text, cursor, false)) {
          sepMatch = { end: cursor, weekdays: [firstWd] };
        }

        let iterations = 0;
        while (cursor < text.length && iterations < 14) {
          iterations++;
          WEEKLY_SEP_RE.lastIndex = cursor;
          const sepExec = WEEKLY_SEP_RE.exec(text);
          if (!sepExec) break;
          const isPunctSep = sepExec[2] !== undefined;
          const nextPos = cursor + sepExec[0].length;
          WEEKLY_ITEM_RE.lastIndex = nextPos;
          const nextItem = WEEKLY_ITEM_RE.exec(text);
          if (!nextItem) break;

          const itemHasYoil = nextItem[2] !== undefined;
          const nextWd = parseWeekdayChar(nextItem[1]);
          if (!nextWd) break;

          const itemEnd = nextPos + nextItem[0].length;

          // On space-only separation, avoid duplicating an already-seen weekday ("매주 일 일 정리")
          // or swallowing a bare noun followed by an ordinary collocation ("매주 월 목 스트레칭",
          // "매주 월요일 목 스트레칭"), while still allowing mixed lists like "매주 월요일 수 금 달리기".
          if (!isPunctSep) {
            if (seen.has(nextWd)) break;
            if (!itemHasYoil && isSpaceSeparatedBareWeekdayOrdinaryWord(text, nextItem[1], itemEnd)) {
              break;
            }
          }

          WEEKLY_SEP_RE.lastIndex = itemEnd;
          const nextSepAhead = WEEKLY_SEP_RE.test(text);
          if (!hasValidAfter(text, itemEnd, false) && !nextSepAhead) {
            break;
          }

          days.push(nextWd);
          seen.add(nextWd);
          cursor = itemEnd;

          if (hasValidAfter(text, cursor, false)) {
            sepMatch = {
              end: cursor,
              weekdays: [...new Set(days)].sort((a, b) => a - b) as IsoWeekday[],
            };
          }
        }
      }
    }
  }

  if (compactMatch && sepMatch) {
    return compactMatch.end >= sepMatch.end ? compactMatch : sepMatch;
  }
  return compactMatch ?? sepMatch;
}

/**
 * Evaluates whether a bare single-letter weekday at `start` (length 1) should be recognized
 * under Rule 6b. Documented heuristic:
 * - Never allows attached Korean particles ("목에", "일에").
 * - At start of line: matches on explicit separator ("목 · 스트레칭", "목：코어 운동") or
 *   space + number ("토 8km", excluding "일" + item counters like "3가지"); for space + word,
 *   rejects ordinary-word collocations ("일 정리하기", "목 스트레칭").
 * - In middle of line (strict): requires preceding whitespace (not preceded by a digit or
 *   rejected "N주차" token like "3 월 5일", "0주차 월"), and only matches when followed by an
 *   explicit separator ("오후 월 · 하체 운동", "오전 목: 코어 운동", "오전 목：코어 운동") or
 *   space + digit ("오전 토 8km", excluding adnominal "일" / item counters like "할 일 3가지").
 *   Bare single-letter weekdays before ordinary mid-line words ("어깨랑 목 주변에 온찜질하기",
 *   "아침 목 스트레칭") are left untouched.
 */
function isValidBareWeekday(text: string, start: number, wdChar: string): boolean {
  if (start + 1 >= text.length) return false;
  const after = sliceWindowAfterSpaces(text, start + 1);

  if (start === 0) {
    if (BARE_EXPLICIT_SEP_RE.test(after)) {
      return true;
    }

    const digitMatch = BARE_SPACE_DIGIT_RE.exec(after);
    if (digitMatch) {
      if (wdChar === '일' && ITEM_COUNTER_RE.test(digitMatch[1])) return false;
      return true;
    }

    const wordMatch = BARE_SPACE_WORD_RE.exec(after);
    if (wordMatch) {
      return !isOrdinaryBareWeekdayCollocation(wdChar, wordMatch[1]);
    }
    return false;
  }

  // Middle of line: must be preceded by whitespace
  if (!/[ \t]/.test(text[start - 1])) return false;

  const prevWord = extractPrevWord(text, start);
  if (prevWord.length === 0) return false;
  const prevLastChar = prevWord[prevWord.length - 1] ?? '';

  // Reject counter/date/episode prefixes like "3 월 5일", "1 화: 줄거리"
  // and rejected week prefixes like "0주차 월 운동", "0~2주차 월 운동".
  if (/\d$/.test(prevWord) || (prevWord.endsWith('주차') && /\d/.test(prevWord))) return false;

  const isAdnominalIl =
    wdChar === '일' &&
    !TIME_OF_DAY_PREV_RE.test(prevWord) &&
    (hangulBatchim(prevLastChar) === 4 || hangulBatchim(prevLastChar) === 8 || prevLastChar === '의');

  if (BARE_EXPLICIT_SEP_RE.test(after)) {
    return !isAdnominalIl;
  }

  const digitMatch = BARE_SPACE_DIGIT_RE.exec(after);
  if (digitMatch) {
    if (wdChar === '일' && (ITEM_COUNTER_RE.test(digitMatch[1]) || isAdnominalIl)) {
      return false;
    }
    return true;
  }

  return false;
}

type Candidate = {
  timing: FlowTiming;
  priority: number;
};

function toIgnoredSet(
  ignoredTokens?: readonly string[] | ReadonlySet<string>,
): ReadonlySet<string> | null {
  if (!ignoredTokens) return null;
  if (ignoredTokens instanceof Set) {
    return ignoredTokens.size > 0 ? ignoredTokens : null;
  }
  const arr = ignoredTokens as readonly string[];
  return arr.length > 0 ? new Set(arr) : null;
}

function isTimingIgnored(
  text: string,
  timing: FlowTiming,
  ignoredSet: ReadonlySet<string> | null,
): boolean {
  if (!ignoredSet) return false;
  if (ignoredSet.has(timing.raw)) return true;
  if (!isBareSingleCharWeekday(timing)) {
    const particleLen = matchAttachedParticleLength(
      text.slice(timing.end, timing.end + 6),
      timing.kind === 'weekly-count',
    );
    if (particleLen > 0 && ignoredSet.has(text.slice(timing.start, timing.end + particleLen))) {
      return true;
    }
  }
  return false;
}

/**
 * Recognizes the first (leftmost, then longest) timing expression in a phase or task line.
 * - anchorKind === 'none': always returns null.
 * - anchorKind === 'calendar': only Rule 8 (calendar months like "5월", "매년 10월") is active.
 * - anchorKind === 'date' (default): Rules 1–7 are active; Rule 8 is disabled to prevent false positives.
 * Rules 5 (repeat), 6 (weekday-in-week), and 7 (weekly-count) are only recognized on task lines.
 */
export function parseTiming(
  text: string,
  layer: 'phase' | 'task',
  options?: ParseTimingOptions,
): FlowTiming | null {
  const anchorKind: AnchorKindType = options?.anchorKind ?? 'date';
  if (anchorKind === 'none') return null;

  const ignoredSet = toIgnoredSet(options?.ignoredTokens);
  const candidates: Candidate[] = [];
  const push = (timing: FlowTiming, priority: number) => {
    if (isTimingIgnored(text, timing, ignoredSet)) return;
    candidates.push({ timing, priority });
  };

  // Rule 8 (calendar anchor only): 5월, 10월, 매년 10월, 5~6월
  if (anchorKind === 'calendar') {
    const reMonth = /(?:(매년)\s*)?(?<!\d)(\d+)(?:\s*[~～–-]\s*(\d+))?\s*월/g;
    let m: RegExpExecArray | null;
    // v6.2: 5월 15일, 매년 11월 20일 (one day of that month)
    const reMonthDay = /(?:(매년)\s*)?(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
    while ((m = reMonthDay.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const yearly = m[1] !== undefined;
      const month = Number(m[2]);
      const day = Number(m[3]);
      const validStart = yearly ? hasValidBefore(text, start) : hasValidNumericStart(text, start);
      if (validStart && month >= 1 && month <= 12 && day >= 1 && day <= 31 && hasValidAfter(text, end, false)) {
        push({ kind: 'calendar-month', startMonth: month, endMonth: month, yearly, day, raw: m[0], start, end }, 60);
      }
    }
    while ((m = reMonth.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const yearly = m[1] !== undefined;
      const m1 = Number(m[2]);
      const m2 = m[3] !== undefined ? Number(m[3]) : m1;
      const validStart = yearly ? hasValidBefore(text, start) : hasValidNumericStart(text, start);
      if (
        validStart &&
        m1 >= 1 &&
        m1 <= 12 &&
        m2 >= 1 &&
        m2 <= 12 &&
        m1 <= m2 &&
        hasValidAfter(text, end, false)
      ) {
        push(
          {
            kind: 'calendar-month',
            startMonth: m1,
            endMonth: m2,
            yearly,
            raw: m[0],
            start,
            end,
          },
          50,
        );
      }
    }

    if (candidates.length === 0) return null;
    candidates.sort((a, b) => {
      if (a.timing.start !== b.timing.start) return a.timing.start - b.timing.start;
      const lenDiff = (b.timing.end - b.timing.start) - (a.timing.end - a.timing.start);
      if (lenDiff !== 0) return lenDiff;
      return b.priority - a.priority;
    });
    return candidates[0].timing;
  }

  // Rule 6a (task only): N주차 <weekday> (e.g. "1주차 월", "1주차 월요일")
  if (layer === 'task') {
    const re = /(?<!\d)(\d+)\s*주차\s+([월화수목금토일])(?:요일)?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const weekNumber = Number(m[1]);
      const wd = parseWeekdayChar(m[2]);
      if (weekNumber >= 1 && wd && hasValidNumericStart(text, start) && hasValidAfter(text, end, false)) {
        push({ kind: 'weekday-in-week', weekday: wd, weekNumber, raw: m[0], start, end }, 60);
      }
    }
  }

  // Rule 1: N주차, N~M주차, N-M주차 (0 rejected)
  {
    const re = /(?<!\d)(\d+)(?:\s*[~～–-]\s*(\d+))?\s*주차/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const n1 = Number(m[1]);
      const n2 = m[2] !== undefined ? Number(m[2]) : n1;
      if (n1 >= 1 && n2 >= 1 && hasValidNumericStart(text, start) && hasValidAfter(text, end, false)) {
        push(
          {
            kind: 'week-number',
            startWeek: Math.min(n1, n2),
            endWeek: Math.max(n1, n2),
            raw: m[0],
            start,
            end,
          },
          50,
        );
      }
    }
  }

  // v6.2 Rule 9: absolute dates (12월 14일, 2027년 3월 3일) — a fixed day, or a phase's own date.
  {
    const re = /(?:(?<!\d)(\d{4})\s*년\s*)?(?<!\d)(\d{1,2})월\s*(\d{1,2})\s*일(?!\s*(?:째|차|마다|전|뒤|후))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const year = m[1] !== undefined ? Number(m[1]) : null;
      const month = Number(m[2]);
      const day = Number(m[3]);
      if (
        month >= 1 && month <= 12 && day >= 1 && day <= 31 &&
        (year === null || (year >= 1 && year <= 9999)) &&
        hasValidNumericStart(text, start) &&
        hasValidAfter(text, end, false)
      ) {
        push({ kind: 'absolute-date', year, month, day, raw: m[0], start, end }, 65);
      }
    }
  }

  // v6.2: everyday Korean amounts — 하루/이틀/…/보름 전, 일주일·한 주·두 주 전, 한 달·석 달 전, 반년 전.
  {
    const pushWord = (start: number, raw: string, unit: 'day' | 'week' | 'month', n: number, dirRaw: string) => {
      const end = start + raw.length;
      if (!hasValidBefore(text, start) || !hasValidAfter(text, end, false)) return;
      push({ kind: 'relative-offset', unit, direction: dirRaw === '전' ? 'before' : 'after', from: n, to: n, isRange: false,
        notation: 'korean', raw, start, end }, 50);
    };
    let m: RegExpExecArray | null;
    const reDay = /(하루|이틀|사흘|나흘|닷새|엿새|이레|열흘|보름)\s*(전|뒤|후)/g;
    while ((m = reDay.exec(text)) !== null) pushWord(m.index, m[0], 'day', KOREAN_DAY_WORDS[m[1]], m[2]);
    const reWeek = /(일\s*주일|한\s*주일?|두\s*주일?|세\s*주일?|네\s*주일?)\s*(전|뒤|후)/g;
    while ((m = reWeek.exec(text)) !== null) {
      const word = m[1].replace(/\s+/g, '');
      const n = word.startsWith('일') || word.startsWith('한') ? 1 : word.startsWith('두') ? 2 : word.startsWith('세') ? 3 : 4;
      pushWord(m.index, m[0], 'week', n, m[2]);
    }
    const reMonth = /(한|두|세|석|네|넉|다섯|여섯)\s*(?:달|개월)\s*(전|뒤|후)/g;
    while ((m = reMonth.exec(text)) !== null) pushWord(m.index, m[0], 'month', KOREAN_MONTH_WORDS[m[1]], m[2]);
    const reHalf = /반\s*년\s*(전|뒤|후)/g;
    while ((m = reHalf.exec(text)) !== null) pushWord(m.index, m[0], 'month', 6, m[1]);
  }

  // v6.2: 6주간, 6주 동안, 1주~2주 (weeks counted from the anchor, like 1~6주차)
  {
    const re = /(?<!\d)(\d+)\s*주\s*(?:[~～–-]\s*(\d+)\s*주(?:차)?(?!\s*(?:일|전|뒤|후))|(간|동안))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const n1 = Number(m[1]);
      const n2 = m[2] !== undefined ? Number(m[2]) : n1;
      const from = m[2] !== undefined ? Math.min(n1, n2) : 1;
      const to = m[2] !== undefined ? Math.max(n1, n2) : n1;
      if (from >= 1 && hasValidNumericStart(text, start) && hasValidAfter(text, end, false)) {
        push({ kind: 'week-number', startWeek: from, endWeek: to, raw: m[0], start, end }, 48);
      }
    }
  }

  // Rule 2a: Korean relative offset (2주 전, 8~7주 전, 4-3주 전, 3일 전, 1일 뒤, 2달 전, 1개월 뒤, 1개월 안에; v6.2: 2주일 전)
  {
    const re = /(?<!\d)(\d+)(?:\s*[~～–-]\s*(\d+))?\s*(일|주일|주|달|개월)\s*(전|뒤|후)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const n1 = Number(m[1]);
      const isRange = m[2] !== undefined;
      const n2 = isRange ? Number(m[2]) : n1;
      const unitRaw = m[3];
      const dirRaw = m[4];
      const beforeSlice = text.slice(Math.max(0, start - 10), start);
      if (
        n1 >= 1 &&
        n2 >= 1 &&
        !PRECEDED_BY_SAENGHU_RE.test(beforeSlice) &&
        hasValidNumericStart(text, start) &&
        hasValidAfter(text, end, false)
      ) {
        const unit = unitRaw === '일' ? 'day' : unitRaw === '주' || unitRaw === '주일' ? 'week' : 'month';
        const direction = dirRaw === '전' ? 'before' : 'after';
        push(
          {
            kind: 'relative-offset',
            unit,
            direction,
            from: n1,
            to: n2,
            isRange,
            notation: 'korean',
            raw: m[0],
            start,
            end,
          },
          50,
        );
      }
    }

    // v7.8: N개월 전부터 M주 / 석 달 전부터 M주 (뒤·후, M주간 · M주 동안, M 1~12): longer than "N개월 전", so it wins.
    const reSpan = /(?<!\d)(\d+|한|두|세|석|네|넉|다섯|여섯)\s*(?:달|개월)\s*(전|뒤|후)\s*부터\s*(\d{1,2})\s*주(?:\s*(?:간|동안))?/g;
    while ((m = reSpan.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const numeric = /^\d/.test(m[1]);
      const n = numeric ? Number(m[1]) : KOREAN_MONTH_WORDS[m[1]];
      const weeks = Number(m[3]);
      const beforeSlice = text.slice(Math.max(0, start - 10), start);
      if (
        n >= 1 && weeks >= 1 && weeks <= 12 &&
        !PRECEDED_BY_SAENGHU_RE.test(beforeSlice) &&
        (numeric ? hasValidNumericStart(text, start) : hasValidBefore(text, start)) &&
        hasValidAfter(text, end, false)
      ) {
        push({ kind: 'relative-offset', unit: 'month', direction: m[2] === '전' ? 'before' : 'after', from: n, to: n,
          isRange: false, notation: 'korean', spanWeeks: weeks, raw: m[0], start, end }, 55);
      }
    }

    // Rule 2a (within N months): 1개월 안에, 2달 안에, 1개월 이내 (anchor ~ anchor + N months)
    const reWithin = /(?<!\d)(\d+)\s*(달|개월)\s*(?:안에|이내)/g;
    while ((m = reWithin.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const n = Number(m[1]);
      const beforeSlice = text.slice(Math.max(0, start - 10), start);
      if (
        n >= 1 &&
        !PRECEDED_BY_SAENGHU_RE.test(beforeSlice) &&
        hasValidNumericStart(text, start) &&
        hasValidAfter(text, end, false)
      ) {
        push(
          {
            kind: 'relative-offset',
            unit: 'month',
            direction: 'within',
            from: n,
            to: n,
            isRange: true,
            notation: 'korean',
            raw: m[0],
            start,
            end,
          },
          50,
        );
      }
    }
  }

  // Rule 2b: D-N, D+N
  {
    const re = /[Dd]([+-])(\d+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const n = Number(m[2]);
      const followedByNumericContinuation =
        (text[end] === '.' || text[end] === ',' || text[end] === '/' || text[end] === '／') &&
        end + 1 < text.length &&
        text[end + 1] >= '0' &&
        text[end + 1] <= '9';
      if (
        Number.isSafeInteger(n) &&
        !followedByNumericContinuation &&
        hasValidBefore(text, start) &&
        hasValidAfter(text, end, true)
      ) {
        push(
          {
            kind: 'relative-offset',
            unit: 'day',
            direction: m[1] === '-' ? 'before' : 'after',
            from: n,
            to: n,
            isRange: false,
            notation: 'd-day',
            raw: m[0],
            start,
            end,
          },
          50,
        );
      }
    }
  }

  // Rule 3: 당일, 전날, 다음 날, 다음날, D-day (case-insensitive); v6.2: 디데이, 이튿날, 전전날·그전날 (-2)
  {
    const reKo = /(당일|전날|다음\s*날|디데이|이튿\s*날|전전\s*날|그전\s*날)/g;
    let m: RegExpExecArray | null;
    while ((m = reKo.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (hasValidBefore(text, start) && hasValidAfter(text, end, false)) {
        const word = m[1].replace(/\s+/g, '');
        const offsetDays: -2 | -1 | 0 | 1 =
          word === '전날' ? -1 : word === '당일' || word === '디데이' ? 0 : word === '전전날' || word === '그전날' ? -2 : 1;
        push({ kind: 'anchor-day', offsetDays, raw: m[0], start, end }, 45);
      }
    }

    const reEn = /d-day/gi;
    while ((m = reEn.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (hasValidBefore(text, start) && hasValidAfter(text, end, true)) {
        push({ kind: 'anchor-day', offsetDays: 0, raw: m[0], start, end }, 45);
      }
    }
  }

  // Rule 4: 1일째, 3일째, 10일차 (0 rejected)
  {
    const re = /(?<!\d)(\d+)\s*일(?:째|차)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const day = Number(m[1]);
      if (day >= 1 && hasValidNumericStart(text, start) && hasValidAfter(text, end, false)) {
        push({ kind: 'day-number', day, raw: m[0], start, end }, 45);
      }
    }
  }

  // Rule 7 (task only): 주 1회 .. 주 7회 (0 and >= 8 rejected; 2nd-wave completion phrases untouched)
  if (layer === 'task') {
    const reWeeklyCount = /(?:매)?주\s*(\d+)\s*회/g;
    let m: RegExpExecArray | null;
    while ((m = reWeeklyCount.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const count = Number(m[1]);
      if (
        count >= 1 &&
        count <= 7 &&
        hasValidBefore(text, start) &&
        hasValidAfter(text, end, true, true, true)
      ) {
        push({ kind: 'weekly-count', count, raw: m[0], start, end }, 55);
      }
    }
  }

  // Rule 5 (task only): 매주 월·수·금 / 매주 월 수 금 / 매주 월요일, 수요일, 매일, 2일마다 (0 rejected)
  if (layer === 'task') {
    const reWeeklyStart = /매주[ \t]+/g;
    let m: RegExpExecArray | null;
    while ((m = reWeeklyStart.exec(text)) !== null) {
      const start = m.index;
      if (!hasValidBefore(text, start)) continue;
      const scanned = scanWeeklyWeekdayList(text, start + m[0].length);
      if (scanned) {
        push(
          {
            kind: 'repeat',
            pattern: 'weekly',
            weekdays: scanned.weekdays,
            raw: text.slice(start, scanned.end),
            start,
            end: scanned.end,
          },
          55,
        );
      }
    }

    const reDaily = /매일/g;
    while ((m = reDaily.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (hasValidBefore(text, start) && hasValidAfter(text, end, false)) {
        push({ kind: 'repeat', pattern: 'daily', raw: m[0], start, end }, 50);
      }
    }

    const reEveryN = /(?<!\d)(\d+)\s*일\s*마다/g;
    while ((m = reEveryN.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const intervalDays = Number(m[1]);
      const beforeSlice = text.slice(Math.max(0, start - 12), start);
      if (
        intervalDays >= 1 &&
        !PRECEDED_BY_COMPLETION_RE.test(beforeSlice) &&
        hasValidNumericStart(text, start) &&
        hasValidAfter(text, end, false)
      ) {
        push(withPlanLead(text, { kind: 'repeat', pattern: 'every-n-days', intervalDays, raw: m[0], start, end }), 50);
      }
    }

    // flow-a1 #3: 2주마다 · 격주 · 6개월마다 · 두 달마다 · 1년마다 (a year is 12 months; at most 52 weeks or 24 months).
    const intervals: { re: RegExp; read: (m: RegExpExecArray) => { weeks: number } | { months: number }; numeric: boolean }[] = [
      { re: /(?<!\d)(\d+)\s*주\s*마다/g, read: (x) => ({ weeks: Number(x[1]) }), numeric: true },
      { re: /격주/g, read: () => ({ weeks: 2 }), numeric: false },
      { re: /(?<!\d)(\d+)\s*(?:개월|달)\s*마다/g, read: (x) => ({ months: Number(x[1]) }), numeric: true },
      { re: /(한|두|세|석|네|넉|다섯|여섯)\s*달\s*마다/g, read: (x) => ({ months: KOREAN_MONTH_WORDS[x[1]] }), numeric: false },
      { re: /(?<!\d)(\d+)\s*년\s*마다/g, read: (x) => ({ months: Number(x[1]) * 12 }), numeric: true },
    ];
    for (const { re, read, numeric } of intervals) {
      while ((m = re.exec(text)) !== null) {
        const start = m.index;
        const end = start + m[0].length;
        const beforeSlice = text.slice(Math.max(0, start - 12), start);
        const n = read(m);
        const ok = 'weeks' in n ? n.weeks >= 1 && n.weeks <= 52 : n.months >= 1 && n.months <= 24;
        if (
          ok &&
          !PRECEDED_BY_COMPLETION_RE.test(beforeSlice) &&
          (numeric ? hasValidNumericStart(text, start) : hasValidBefore(text, start)) &&
          hasValidAfter(text, end, false)
        ) {
          push(withPlanLead(text, 'weeks' in n
            ? { kind: 'repeat' as const, pattern: 'every-n-weeks' as const, intervalWeeks: n.weeks, raw: m[0], start, end }
            : { kind: 'repeat' as const, pattern: 'every-n-months' as const, intervalMonths: n.months, raw: m[0], start, end }), 50);
        }
      }
    }
  }

  // Rule 6b (task only): 월요일..일요일 anywhere, or bare single-char 월..일 at start or mid-line
  if (layer === 'task') {
    const reFull = /([월화수목금토일])요일/g;
    let m: RegExpExecArray | null;
    while ((m = reFull.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      const wd = parseWeekdayChar(m[1]);
      if (wd && hasValidBefore(text, start) && hasValidAfter(text, end, false)) {
        push({ kind: 'weekday-in-week', weekday: wd, weekNumber: null, raw: m[0], start, end }, 30);
      }
    }

    const hasExplicitCandidate = candidates.length > 0;
    const reBare = /(?:^|[ \t])([월화수목금토일])(?=$|[ \t,·ㆍ.:：;—–|)\]-])/g;
    while ((m = reBare.exec(text)) !== null) {
      const wdChar = m[1];
      const start = m.index + (m[0].length - 1);
      // Mid-line bare weekdays act as a fallback only when no explicit timing rule matched.
      if (start > 0 && hasExplicitCandidate) continue;
      const wd = parseWeekdayChar(wdChar);
      if (wd && isValidBareWeekday(text, start, wdChar)) {
        push(
          { kind: 'weekday-in-week', weekday: wd, weekNumber: null, raw: wdChar, start, end: start + 1 },
          start === 0 ? 20 : 15,
        );
      }
    }
  }

  if (candidates.length === 0) return null;

  // Leftmost first; on equal start, longest first; then highest priority.
  candidates.sort((a, b) => {
    if (a.timing.start !== b.timing.start) return a.timing.start - b.timing.start;
    const lenDiff = (b.timing.end - b.timing.start) - (a.timing.end - a.timing.start);
    if (lenDiff !== 0) return lenDiff;
    return b.priority - a.priority;
  });

  return candidates[0].timing;
}

const LEADING_SEP_RE = /^\s*(?:[·ㆍ:：—–|]\s*|-\s+)/;

function isWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\u00a0';
}

function stripTrailingSep(s: string): string {
  let end = s.length;
  while (end > 0 && isWhitespaceChar(s[end - 1])) end--;
  if (end === 0) return '';
  const last = s[end - 1];
  if (
    last === '·' ||
    last === 'ㆍ' ||
    last === ':' ||
    last === '：' ||
    last === '—' ||
    last === '–' ||
    last === '|'
  ) {
    end--;
    while (end > 0 && isWhitespaceChar(s[end - 1])) end--;
    return s.slice(0, end);
  }
  if (last === '-' && end >= 2 && isWhitespaceChar(s[end - 2])) {
    end--;
    while (end > 0 && isWhitespaceChar(s[end - 1])) end--;
    return s.slice(0, end);
  }
  return s.slice(0, end);
}

/** Removes the recognized timing substring (plus any attached Korean particle) and cleans adjacent separators/whitespace. */
export function stripTimingFromText(text: string, timing: FlowTiming | null): string {
  if (!timing) return text.trim();
  const before = text.slice(0, timing.start);
  let after = text.slice(timing.end);

  if (!isBareSingleCharWeekday(timing)) {
    const particleLen = matchAttachedParticleLength(after, timing.kind === 'weekly-count');
    if (particleLen > 0) {
      after = after.slice(particleLen);
    }
  }

  if (before.trim() === '') {
    return after.replace(LEADING_SEP_RE, '').trim();
  }
  if (after.trim() === '') {
    return stripTrailingSep(before).trim();
  }
  const cleanedAfter = isBareSingleCharWeekday(timing) ? after.replace(LEADING_SEP_RE, '') : after;
  return `${before.trimEnd()} ${cleanedAfter.trimStart()}`.replace(/\s{2,}/g, ' ').trim();
}

// --- Line classification & document parser ---

/** Per-line cap for heading/marker scanning so very long lines stay strictly linear/O(1). */
const MAX_HEADING_SCAN_LEN = 300;

const ANCHOR_DATE_COLON_PREFIX_RE = /^기준\s*날\s*[:：]\s*/;
const ANCHOR_DATE_BARE_RE = /^기준\s*날$/;
const ANCHOR_CALENDAR_RE = /^(?:기준\s*[:：]\s*)?매년\s*달력(?:\s*[:：]\s*(\d{4})년?)?$/;
const ANCHOR_NONE_RE = /^(?:기준\s*[:：]\s*)?기준\s*없음$|^기준\s*[:：]\s*없음$/;
/** "●" or a pasted markdown heading ("## 출발 2주 전"); v6.2 drops the marks from the phase name. */
const PHASE_PREFIX_RE = /^(?:●\s*|#{1,6}[ \t]+)/;
/** A single "# " on the first line is the plan's name. */
const TITLE_HEADING_RE = /^#[ \t]+(?=\S)/;
/** Boxed task markers: ☐, and v6.2 pasted checklists (☑, □, ■, [ ], [x]). */
const TASK_PREFIX_RE = /^(?:[☐☑□■]|\[[ xX]\])\s*/;
const CAUTION_PREFIX_RE = /^주의\s*[:：]\s*/;
const BULLET_PREFIX_RE = /^-\s+/;
/**
 * v6.2: list markers from pasted notes ("- ", "* ", "• ", "1. ", "2) "). Deeper than the task above, a marked line is that
 * task's check item; otherwise it is a task of its own.
 */
const LIST_PREFIX_RE = /^(?:[-*•]|\d{1,3}[.)])[ \t]+(?=\S)/;
/** v6.2 detail names ("이름: 값"), matched after whitespace is collapsed. Unknown names stay plain notes. */
const FIELD_KEYS: Record<string, FlowFieldKey> = {
  시각: 'time', 시간: 'time', '끝 시각': 'time', 끝시각: 'time', '하루 종일': 'time', 하루종일: 'time', 종일: 'time',
  마감: 'due', 마감일: 'due',
  반복: 'repeat',
  알림: 'alarm', '미리 알림': 'alarm', 미리알림: 'alarm',
  장소: 'place', 위치: 'place',
  메모: 'note', 설명: 'note', 세부정보: 'note', '세부 정보': 'note',
  색: 'color', 색상: 'color',
  중요도: 'priority',
  시간대: 'tz',
  비용: 'cost',
  준비물: 'prep',
  '걸리는 시간': 'duration', 걸리는시간: 'duration', '소요 시간': 'duration', 소요시간: 'duration',
  '확인 목록': 'check', 확인목록: 'check',
  목표: 'goal',
};
const FIELD_LINE_RE = /^([^:：]{1,12}?)\s*[:：]\s*(.*)$/;

const NON_CONDITION_TTAE_RE = /(?:물때|손때|기름때|찌든때)$/;
const NON_CONDITION_RAMYEON_NOUN_RE = /^(?:봉지라면|비빔라면|볶음라면|짜장라면|우동라면|사발라면|컵라면|신라면|진라면|열라면|라면)$/;

function isHeadingTrailingPunct(ch: string): boolean {
  return (
    ch === '?' ||
    ch === '!' ||
    ch === ':' ||
    ch === '：' ||
    ch === '…' ||
    ch === '·' ||
    ch === '.' ||
    isWhitespaceChar(ch)
  );
}

function extractLastWord(s: string): string {
  let end = s.length;
  while (end > 0 && isWhitespaceChar(s[end - 1])) end--;
  let start = end;
  while (start > 0 && !isWhitespaceChar(s[start - 1])) start--;
  return s.slice(start, end);
}

/**
 * Parses a leading `[선택]` or `[선택: 묶음이름]` phase variant marker.
 * Scans only the first MAX_HEADING_SCAN_LEN characters for the closing `]` to guarantee O(1) failure on long lines.
 * Returns the parsed variant (if present), the remaining text, and the character offset stripped.
 */
export function parsePhaseVariant(text: string): {
  variant?: FlowPhaseVariant;
  text: string;
  offset: number;
} {
  if (!text.startsWith('[선택')) {
    return { text, offset: 0 };
  }

  if (text.startsWith('[선택]')) {
    let offset = 4;
    while (offset < text.length && isWhitespaceChar(text[offset])) offset++;
    return {
      variant: { kind: 'optional' },
      text: text.slice(offset),
      offset,
    };
  }

  const limit = Math.min(text.length, MAX_HEADING_SCAN_LEN);
  let i = 3;
  while (i < limit && isWhitespaceChar(text[i])) i++;
  if (i < limit && (text[i] === ':' || text[i] === '：')) {
    const head = text.slice(0, limit);
    const closeIdx = head.indexOf(']', i + 1);
    if (closeIdx !== -1) {
      const group = head.slice(i + 1, closeIdx).trim();
      if (group.length > 0) {
        let offset = closeIdx + 1;
        while (offset < text.length && isWhitespaceChar(text[offset])) offset++;
        return {
          variant: { kind: 'choice', group },
          text: text.slice(offset),
          offset,
        };
      }
    }
  }

  return { text, offset: 0 };
}

function isPhaseVariantPrefixed(trimmed: string): boolean {
  return parsePhaseVariant(trimmed).variant !== undefined;
}

/**
 * Visual hint for condition-heading phases (v2 §2.2 / §6.1 #2).
 * Requires a genuine Korean conditional ending (~하면, ~으면, ~되면, ~이면/predicate+면,
 * ~할 때, ~일 때, ~때는, ~경우) rather than any trailing "면", so ordinary noun headings
 * like "자동차 후면" and "사진의 전면" are not flagged as conditions.
 */
export function isConditionHeading(title: string): boolean {
  let start = 0;
  let end = title.length;
  while (start < end && isWhitespaceChar(title[start])) start++;
  while (end > start && isWhitespaceChar(title[end - 1])) end--;
  if (end - start < 2 || end - start > MAX_HEADING_SCAN_LEN) return false;

  const trimmed = title.slice(start, end);
  const stripped = parsePhaseVariant(trimmed).text;
  let cleanEnd = stripped.length;
  while (cleanEnd > 0 && isHeadingTrailingPunct(stripped[cleanEnd - 1])) cleanEnd--;
  if (cleanEnd < 2) return false;

  const cleaned = stripped.slice(0, cleanEnd);

  // 1. ~할 때 / ~일 때 / ~ㄹ 때 / ~는 때 / ~던 때 (with optional 는/에/엔/에는/만)
  let ttaeEnd = cleaned.length;
  if (cleaned.endsWith('에는')) ttaeEnd -= 2;
  else if (
    cleaned.endsWith('엔') ||
    cleaned.endsWith('에') ||
    cleaned.endsWith('는') ||
    cleaned.endsWith('만')
  ) {
    ttaeEnd -= 1;
  }
  if (ttaeEnd >= 2 && cleaned[ttaeEnd - 1] === '때') {
    const ttaeStem = cleaned.slice(0, ttaeEnd);
    const lastTtaeWord = extractLastWord(ttaeStem);
    if (ttaeStem !== '때' && !NON_CONDITION_TTAE_RE.test(lastTtaeWord)) {
      let prevIdx = ttaeStem.length - 2;
      if (prevIdx >= 0 && isWhitespaceChar(ttaeStem[prevIdx])) {
        while (prevIdx >= 0 && isWhitespaceChar(ttaeStem[prevIdx])) prevIdx--;
        if (prevIdx >= 0) {
          const prevChar = ttaeStem[prevIdx];
          if (hangulBatchim(prevChar) === 8 || prevChar === '는' || prevChar === '던') {
            return true;
          }
        }
      } else if (ttaeStem.length >= 3) {
        const prevChar = ttaeStem[prevIdx];
        if (hangulBatchim(prevChar) === 8 || prevChar === '는' || prevChar === '던') {
          return true;
        }
      }
    }
  }

  // 2. ~경우 (with optional 는/에/엔/에는/라면) preceded by an adnominal modifier
  let gyeongwuEnd = cleaned.length;
  if (cleaned.endsWith('에는') || cleaned.endsWith('라면')) gyeongwuEnd -= 2;
  else if (cleaned.endsWith('엔') || cleaned.endsWith('에') || cleaned.endsWith('는')) {
    gyeongwuEnd -= 1;
  }
  if (gyeongwuEnd > 2 && cleaned.slice(gyeongwuEnd - 2, gyeongwuEnd) === '경우') {
    let prevIdx = gyeongwuEnd - 3;
    while (prevIdx >= 0 && isWhitespaceChar(cleaned[prevIdx])) prevIdx--;
    if (prevIdx >= 0) {
      const prevChar = cleaned[prevIdx];
      const batchim = hangulBatchim(prevChar);
      if (batchim === 4 || batchim === 8 || prevChar === '는' || prevChar === '던') {
        return true;
      }
    }
  }

  // 3. Explicit Korean conditional endings on ~면 (allowlist; rejects ordinary nouns like 후면/전면/화면)
  if (!cleaned.endsWith('면') || cleaned.length < 3) {
    return false;
  }

  const lastWord = extractLastWord(cleaned);
  if (lastWord.length < 2) return false;

  // Always conditional verb: ~되면 (e.g. "문제가 되면", "안 되면", "완료되면")
  if (lastWord.endsWith('되면')) return true;

  // ~으면 (e.g. "체온이 높으면", "있으면", "없으면", "않으면")
  if (lastWord.length >= 3 && lastWord.endsWith('으면')) return true;

  // ~하면 (e.g. "필요하면", "불편하면", or predicate/adverb + " 하면")
  if (lastWord.length >= 3 && lastWord.endsWith('하면')) return true;
  if (
    lastWord === '하면' &&
    /(?:야|어야|아야|해야|고|게|잘|못|안|더|덜|다|꼭|다시|먼저|직접|계속|이렇게|그렇게)\s+하면$/.test(cleaned)
  ) {
    return true;
  }

  // ~이면 after a predicate or noun stem (len >= 3, e.g. "학생이면", "미만이면", "보이면"; excludes 2-char noun "이면")
  if (lastWord.length >= 3 && lastWord.endsWith('이면')) return true;

  // ~이라면 / ~다면 / ~려면 / ~자면 / ~냐면
  if (lastWord.length >= 4 && lastWord.endsWith('이라면')) return true;
  if (lastWord.length >= 3 && /(?:다면|려면|자면|냐면)$/.test(lastWord)) return true;

  // ~라면 on vowel-ending stem (e.g. "초보자라면", "아이라면"; rejects "라면", "컵라면", "신라면", "봉지라면")
  if (
    lastWord.length >= 3 &&
    lastWord.endsWith('라면') &&
    !NON_CONDITION_RAMYEON_NOUN_RE.test(lastWord) &&
    hangulBatchim(lastWord[lastWord.length - 3]) === 0
  ) {
    return true;
  }

  // Common 3+ char verbal stems + 면 (e.g. "바뀌면", "켜지면", "꺼지면", "생기면", "막히면", "걸리면", "다치면", "아프면", "오르면", "끝나면", "멈추면")
  if (
    lastWord.length >= 3 &&
    /(?:지면|기면|히면|리면|치면|키면|프면|쁘면|르면|나면|오면|보면|주면|뀌면|꾸면|추면|우면|시면|니면|끼면|티면|디면|미면|피면|루면|누면|두면|가면|매면|채면|쓰면|들면|울면)$/.test(
      lastWord,
    )
  ) {
    return true;
  }

  // 2-char predicate verb after subject/negation (e.g. "열이 나면", "비가 오면", "숨이 차면", "안 가면", "물이 새면")
  if (
    lastWord.length === 2 &&
    /(?:[이가을를]|안|못)\s+(?:나면|오면|가면|차면|크면|트면|쓰면|뜨면|끄면|뛰면|쉬면|피면|비면|새면|깨면|끼면|찌면|타면|울면)$/.test(
      cleaned,
    )
  ) {
    return true;
  }

  return false;
}

/** Groups `[선택: 이름]` choice phases by group name in first-appearance order. */
export function getVariantGroups(phases: readonly FlowPhase[]): FlowVariantGroup[] {
  const byGroup = new Map<string, FlowVariantGroup>();
  const seenTitlesByGroup = new Map<string, Set<string>>();
  const duplicateTitleSetByGroup = new Map<string, Set<string>>();

  for (const phase of phases) {
    if (phase.variant?.kind !== 'choice') continue;
    const group = phase.variant.group;
    const option: FlowVariantOption = {
      id: phase.id,
      title: phase.title,
      phaseId: phase.id,
      phase,
    };
    const existing = byGroup.get(group);
    if (existing) {
      existing.phaseIds.push(phase.id);
      existing.phases.push(phase);
      existing.options.push(option);
      const seenTitles = seenTitlesByGroup.get(group)!;
      if (seenTitles.has(phase.title)) {
        const dupSet = duplicateTitleSetByGroup.get(group)!;
        if (!dupSet.has(phase.title)) {
          dupSet.add(phase.title);
          existing.duplicateTitles.push(phase.title);
        }
      } else {
        seenTitles.add(phase.title);
      }
    } else {
      byGroup.set(group, {
        group,
        phaseIds: [phase.id],
        phases: [phase],
        options: [option],
        duplicateTitles: [],
      });
      seenTitlesByGroup.set(group, new Set([phase.title]));
      duplicateTitleSetByGroup.set(group, new Set());
    }
  }
  return [...byGroup.values()];
}

function collectDuplicateVariantTitleWarnings(
  variantGroups: readonly FlowVariantGroup[],
): FlowWarning[] {
  const warnings: FlowWarning[] = [];
  for (const group of variantGroups) {
    const seenTitles = new Set<string>();
    for (const option of group.options) {
      if (seenTitles.has(option.title)) {
        warnings.push({
          code: 'duplicate-variant-title',
          message: `선택 묶음 '${group.group}'에 같은 이름 '${option.title}'이(가) 중복돼요. 단계 ID(${option.id})로 구분해 선택하세요`,
          lineIndex: option.phase.lineIndex,
          phaseId: option.phaseId,
          taskId: null,
        });
      } else {
        seenTitles.add(option.title);
      }
    }
  }
  return warnings;
}

function isAnchorLineText(trimmed: string, hasTitle: boolean): boolean {
  if (!trimmed.startsWith('기준') && !trimmed.startsWith('매년')) return false;
  const head = trimmed.length > MAX_HEADING_SCAN_LEN ? trimmed.slice(0, MAX_HEADING_SCAN_LEN) : trimmed;
  if (ANCHOR_DATE_COLON_PREFIX_RE.test(head)) return true;
  if (trimmed.length <= MAX_HEADING_SCAN_LEN) {
    if (ANCHOR_CALENDAR_RE.test(trimmed)) return true;
    if (ANCHOR_NONE_RE.test(trimmed)) return true;
    if (hasTitle && ANCHOR_DATE_BARE_RE.test(trimmed)) return true;
  }
  return false;
}

function parseAnchorLine(trimmed: string): { anchor: FlowAnchor; displayText: string } {
  if (trimmed.length <= MAX_HEADING_SCAN_LEN) {
    if (ANCHOR_NONE_RE.test(trimmed)) {
      return { anchor: { kind: 'none' }, displayText: trimmed };
    }
    const calMatch = ANCHOR_CALENDAR_RE.exec(trimmed);
    if (calMatch) {
      const year = calMatch[1] ? Number(calMatch[1]) : undefined;
      return {
        anchor: year !== undefined ? { kind: 'calendar', year } : { kind: 'calendar' },
        displayText: trimmed,
      };
    }
    if (ANCHOR_DATE_BARE_RE.test(trimmed)) {
      return { anchor: { kind: 'date', label: '' }, displayText: '' };
    }
  }
  const head = trimmed.length > MAX_HEADING_SCAN_LEN ? trimmed.slice(0, MAX_HEADING_SCAN_LEN) : trimmed;
  const datePrefixMatch = ANCHOR_DATE_COLON_PREFIX_RE.exec(head);
  if (datePrefixMatch) {
    const label = trimmed.slice(datePrefixMatch[0].length).trim();
    return { anchor: { kind: 'date', label }, displayText: label };
  }
  return { anchor: { kind: 'date', label: trimmed }, displayText: trimmed };
}

function countIndent(raw: string): number {
  let width = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 2;
    else break;
  }
  return width;
}

function matchCautionPrefixLength(trimmed: string): number {
  if (!trimmed.startsWith('주의')) return 0;
  const head = trimmed.length > MAX_HEADING_SCAN_LEN ? trimmed.slice(0, MAX_HEADING_SCAN_LEN) : trimmed;
  const m = CAUTION_PREFIX_RE.exec(head);
  return m ? m[0].length : 0;
}

function isNotePrefixed(trimmed: string): boolean {
  return matchCautionPrefixLength(trimmed) > 0 || BULLET_PREFIX_RE.test(trimmed);
}

function findNextNonBlank(rawLines: string[], fromIndex: number): { index: number; raw: string; trimmed: string; indent: number } | null {
  for (let i = fromIndex + 1; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length > 0) {
      return { index: i, raw: rawLines[i], trimmed, indent: countIndent(rawLines[i]) };
    }
  }
  return null;
}

function makeNote(lineIndex: number, trimmed: string): FlowNote {
  const cautionLen = matchCautionPrefixLength(trimmed);
  if (cautionLen > 0) {
    return {
      lineIndex,
      kind: 'caution',
      text: trimmed,
      content: trimmed.slice(cautionLen).trim(),
    };
  }
  const listMarker = BULLET_PREFIX_RE.exec(trimmed) ?? LIST_PREFIX_RE.exec(trimmed) ?? TASK_PREFIX_RE.exec(trimmed);
  if (listMarker) {
    return {
      lineIndex,
      kind: 'bullet',
      text: trimmed,
      content: trimmed.slice(listMarker[0].length).trim(),
    };
  }
  const field = parseFieldLine(trimmed);
  if (field) {
    return { lineIndex, kind: 'field', text: trimmed, content: field.value, field };
  }
  return {
    lineIndex,
    kind: 'text',
    text: trimmed,
    content: trimmed,
  };
}

/** v6.2: "장소: 3층 회의실" → {key:'place', name:'장소', value:'3층 회의실'}; "하루 종일" alone is a time detail. */
export function parseFieldLine(trimmed: string): { key: FlowFieldKey; name: string; value: string } | null {
  if (/^하루\s*종일$/.test(trimmed)) return { key: 'time', name: '시각', value: '하루 종일' };
  const head = trimmed.length > MAX_HEADING_SCAN_LEN ? trimmed.slice(0, MAX_HEADING_SCAN_LEN) : trimmed;
  const m = FIELD_LINE_RE.exec(head);
  if (!m) return null;
  const name = m[1].trim().replace(/\s+/g, ' ');
  const key = FIELD_KEYS[name];
  if (!key) return null;
  const value = trimmed.slice(head.length - m[2].length).trim();
  if (!value) return null;
  return { key, name, value };
}

/** v6.2: strips a leading "[선택]" from a task line (a pick-one "[선택: 묶음]" stays a phase-only marker). */
function parseTaskOptional(text: string): { optional: boolean; text: string } {
  if (!text.startsWith('[선택]')) return { optional: false, text };
  const rest = text.slice(4).trimStart();
  return rest ? { optional: true, text: rest } : { optional: false, text };
}

/**
 * flow-a1 #3: a repeat in words, read as on a 정해진 날 plan's line (no other timing), for a 순서만 or 매년 plan's 반복 line:
 * "반복: 2주마다" there says how often; its days come where the task is put (순서만) or in its months (매년).
 */
function repeatOnly(value: string, options: ParseTimingOptions): RepeatTiming | null {
  if (options.anchorKind !== 'none' && options.anchorKind !== 'calendar') return null;
  const timing = parseTiming(value, 'task', { ...options, anchorKind: 'date' });
  return timing?.kind === 'repeat' ? timing : null;
}

/** What may come before the repeat in a memo that is only a repeat: "마지막 청소한 날부터", "끝낸 날부터", "정해진 날부터". */
const CADENCE_LEAD_RE = /^(?:마지막[가-힣\s]{0,12}?부터|끝낸\s*날\s*부터|정해진\s*날(?:짜)?\s*부터)?\s*$/;

/**
 * flow-a1 #3: "메모: 마지막 청소한 날부터 2주마다." or "메모: 1년마다." — a memo line that is only how often the task comes
 * (nothing else in it) gives a task with no other timing its repeat. A memo with more in it ("1만 km 또는 12개월 중 먼저
 * 오는 때") stays words only.
 */
function memoCadence(value: string, options: ParseTimingOptions): RepeatTiming | null {
  const text = value.trim().replace(/[.。!]+$/, '').trim();
  const timing = parseTiming(text, 'task', { ...options, anchorKind: 'date' });
  if (timing?.kind !== 'repeat') return null;
  return CADENCE_LEAD_RE.test(text.slice(0, timing.start)) && !text.slice(timing.end).trim() ? timing : null;
}

/** A whole "할 일: 마지막 …부터 N주마다." line says how often without supplying a plan date. */
function namedCadence(text: string, options: ParseTimingOptions): RepeatTiming | null {
  const colon = text.search(/[:：]/);
  if (colon < 1) return null;
  const name = text.slice(0, colon).trim();
  if (!name || /[,，;；]/.test(name)) return null;
  const value = text.slice(colon + 1).trimStart();
  const timing = memoCadence(value, options);
  if (!timing || !timing.pattern.startsWith('every-n-')) return null;
  if (parseTiming(name, 'task', { anchorKind: 'calendar' }) || parseTiming(name, 'task', { anchorKind: 'date' })) return null;
  const offset = text.length - value.length;
  return { ...timing, start: offset + timing.start, end: offset + timing.end };
}

/** v6.2: "주 4회 (월·화·목·토) · 6주" → weekdays [1,2,4,6] and 6 weeks. */
function parseRepeatFieldExtras(value: string): { weekdays?: IsoWeekday[]; weeks?: number } {
  const out: { weekdays?: IsoWeekday[]; weeks?: number } = {};
  const paren = /\(([^)]{1,40})\)/.exec(value);
  if (paren) {
    const days = new Set<IsoWeekday>();
    for (const ch of paren[1]) {
      const wd = parseWeekdayChar(ch);
      if (wd) days.add(wd);
    }
    if (days.size) out.weekdays = [...days].sort((a, b) => a - b);
  }
  const weeks = /(?:^|[·,\s])(\d{1,2})\s*주(?:\s*(?:간|동안))?\s*$/.exec(value);
  if (weeks) {
    const n = Number(weeks[1]);
    if (n >= 1 && n <= MAX_RANGE_WEEKS) out.weeks = n;
  }
  return out;
}

/**
 * v6.2 phase names: a recognized timing word is dropped from the name only when "·" or ":" separates it from the rest
 * ("1주차 · 적응하기" → "적응하기"); "출발 2주 전" and "전날" keep their words.
 */
function phaseTitleFrom(text: string, timing: FlowTiming | null): string {
  if (!timing) return text.trim();
  const before = text.slice(0, timing.start).trim();
  const after = text.slice(timing.end).trim();
  const sep = /^[·ㆍ:：]/;
  if (!before && sep.test(after) && after.replace(/^[·ㆍ:：\s]+/, '').trim()) return stripTimingFromText(text, timing);
  if (!after && /[·ㆍ:：]$/.test(before) && before.replace(/[·ㆍ:：\s]+$/, '').trim()) return stripTimingFromText(text, timing);
  return text.trim();
}

/**
 * v6.2: 당일 · 전날 · 다음 날 on a phase date the phase only when they stand alone ("전날", "전날 · 짐 챙기기");
 * "이사 당일" and "입학 직전과 당일" are names.
 */
function isStandalonePhaseDay(text: string, timing: FlowTiming): boolean {
  if (timing.kind !== 'anchor-day') return true;
  if (/[가-힣A-Za-z0-9]/.test(text.slice(0, timing.start))) return false;
  const after = text.slice(timing.end);
  if (!/[가-힣A-Za-z0-9]/.test(after)) return true;
  return /^\s*[·ㆍ:：]/.test(after);
}

/**
 * Parses Flow authoring plain text into a structured FlowTextDoc.
 * Accepts either a per-line `layers` array (legacy) or a `ParseFlowOptions` object
 * supporting `layers`, `anchor`, `anchorKind`, and `ignoredTokens`.
 */
export function parseFlowText(
  text: string,
  layersOrOptions?: readonly (FlowLineLayer | null | undefined)[] | ParseFlowOptions,
  extraOptions?: ParseFlowOptions,
): FlowTextDoc {
  const isLayersArray = Array.isArray(layersOrOptions);
  const options: ParseFlowOptions | undefined = isLayersArray
    ? extraOptions
    : (layersOrOptions as ParseFlowOptions | undefined);
  const layers = isLayersArray
    ? (layersOrOptions as readonly (FlowLineLayer | null | undefined)[])
    : options?.layers;

  const rawLines = text === '' ? [] : text.split(/\r?\n/);

  let title = '';
  let hasTitle = false;
  let parsedAnchor: FlowAnchor | null = null;
  let sawAnchor = false;
  let inBody = false;

  const explicitAnchor = options?.anchor ?? null;
  const explicitAnchorKind: AnchorKindType | null = explicitAnchor?.kind ?? options?.anchorKind ?? null;
  const ignoredTokens = options?.ignoredTokens;

  const currentAnchorKind = (): AnchorKindType => {
    if (explicitAnchorKind) return explicitAnchorKind;
    return parsedAnchor?.kind ?? 'date';
  };

  const phases: FlowPhase[] = [];
  const unphasedTasks: FlowTask[] = [];
  const tasks: FlowTask[] = [];
  const parsedLines: FlowParsedLine[] = [];

  let currentPhase: FlowPhase | null = null;
  let currentTask: FlowTask | null = null;
  let currentTaskIndent: number | null = null;
  let sawIndentedOrBoxedTask = false;
  let sawPhase = false;

  let phaseSeq = 0;
  let taskSeq = 0;
  const firstContentLine = rawLines.findIndex((line) => line.trim() !== '');

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    const indent = countIndent(raw);
    const explicitLayer = layers?.[i] ?? null;

    let layer: FlowLineLayer;

    if (explicitLayer) {
      layer = trimmed === '' && explicitLayer !== 'title' && explicitLayer !== 'anchor' ? 'blank' : explicitLayer;
    } else if (trimmed === '') {
      layer = 'blank';
    } else if (!inBody && isAnchorLineText(trimmed, hasTitle) && indent === 0) {
      layer = 'anchor';
    } else if (
      !inBody &&
      !hasTitle &&
      indent === 0 &&
      (!PHASE_PREFIX_RE.test(trimmed) || (i === firstContentLine && TITLE_HEADING_RE.test(trimmed))) &&
      !isPhaseVariantPrefixed(trimmed) &&
      !TASK_PREFIX_RE.test(trimmed) &&
      !LIST_PREFIX_RE.test(trimmed) &&
      !isNotePrefixed(trimmed)
    ) {
      layer = 'title';
    } else if (isAnchorLineText(trimmed, hasTitle) && indent === 0 && !sawAnchor && !sawPhase && tasks.length === 0) {
      layer = 'anchor';
    } else if (PHASE_PREFIX_RE.test(trimmed)) {
      layer = 'phase';
    } else if (indent === 0 && isPhaseVariantPrefixed(trimmed) && !TASK_PREFIX_RE.test(trimmed)) {
      layer = 'phase';
    } else if (TASK_PREFIX_RE.test(trimmed) || LIST_PREFIX_RE.test(trimmed)) {
      // v6.2: a list line deeper than the task above is that task's check item; otherwise it is a task.
      layer = currentTask !== null && currentTaskIndent !== null && indent > currentTaskIndent ? 'note' : 'task';
    } else if (isNotePrefixed(trimmed)) {
      layer = 'note';
    } else if (indent > 0) {
      if (currentTask !== null && currentTaskIndent !== null && indent > currentTaskIndent) {
        layer = 'note';
      } else {
        layer = 'task';
      }
    } else {
      // Unindented line with no explicit prefix in the body.
      const next = findNextNonBlank(rawLines, i);
      const nextIsChildTask =
        next !== null &&
        ((next.indent > 0 && !isNotePrefixed(next.trimmed) && !LIST_PREFIX_RE.test(next.trimmed) && !PHASE_PREFIX_RE.test(next.trimmed)) ||
          TASK_PREFIX_RE.test(next.trimmed) ||
          // v6.2: a pasted heading line followed by a list at the same level ("출발 준비\n- 비자") is a phase.
          (next.indent === 0 && LIST_PREFIX_RE.test(next.trimmed)));

      if (nextIsChildTask) {
        layer = 'phase';
      } else if (sawPhase && sawIndentedOrBoxedTask) {
        // Document already uses phases + indented/boxed tasks, so an unindented non-boxed line is a new phase.
        layer = 'phase';
      } else {
        // Flat unphased task list (e.g. a Flow without phases).
        layer = 'task';
      }
    }

    if (layer === 'blank') {
      parsedLines.push({ lineIndex: i, raw, layer: 'blank', text: '', timing: null });
      continue;
    }

    if (layer === 'title') {
      title = trimmed.replace(TITLE_HEADING_RE, '');
      hasTitle = true;
      parsedLines.push({ lineIndex: i, raw, layer: 'title', text: title, timing: null });
      continue;
    }

    if (layer === 'anchor') {
      const parsed = parseAnchorLine(trimmed);
      parsedAnchor = parsed.anchor;
      sawAnchor = true;
      parsedLines.push({ lineIndex: i, raw, layer: 'anchor', text: parsed.displayText, timing: null });
      continue;
    }

    inBody = true;
    const timingOptions: ParseTimingOptions = {
      anchorKind: currentAnchorKind(),
      ignoredTokens,
    };

    if (layer === 'phase') {
      const content = trimmed.replace(PHASE_PREFIX_RE, '').trim();
      const variantRes = parsePhaseVariant(content);
      const parsedTiming = parseTiming(variantRes.text, 'phase', timingOptions);
      const bodyTiming = parsedTiming && isStandalonePhaseDay(variantRes.text, parsedTiming) ? parsedTiming : null;
      const timing: FlowTiming | null = bodyTiming
        ? { ...bodyTiming, start: bodyTiming.start + variantRes.offset, end: bodyTiming.end + variantRes.offset }
        : null;
      const phaseTitle = phaseTitleFrom(variantRes.text, bodyTiming);
      const isCondition = timing === null && isConditionHeading(phaseTitle);
      phaseSeq += 1;
      const phase: FlowPhase = variantRes.variant
        ? {
            id: `phase-${phaseSeq}`,
            lineIndex: i,
            raw,
            text: content,
            title: phaseTitle,
            timing,
            variant: variantRes.variant,
            isCondition,
            notes: [],
            tasks: [],
          }
        : {
            id: `phase-${phaseSeq}`,
            lineIndex: i,
            raw,
            text: content,
            title: phaseTitle,
            timing,
            isCondition,
            notes: [],
            tasks: [],
          };
      phases.push(phase);
      currentPhase = phase;
      currentTask = null;
      currentTaskIndent = null;
      sawPhase = true;
      parsedLines.push({ lineIndex: i, raw, layer: 'phase', text: content, timing });
      continue;
    }

    if (layer === 'task') {
      const marker = TASK_PREFIX_RE.exec(trimmed) ?? LIST_PREFIX_RE.exec(trimmed);
      const isBoxed = marker !== null;
      const marked = marker ? trimmed.slice(marker[0].length).trim() : trimmed;
      const optionalRes = parseTaskOptional(marked);
      const content = optionalRes.text;
      const named = timingOptions.anchorKind === 'none' || (!sawAnchor && !explicitAnchor && !explicitAnchorKind && !currentPhase?.timing)
        ? namedCadence(content, timingOptions) : null;
      const timing = named ?? parseTiming(content, 'task', timingOptions);
      const taskTitle = named ? content : stripTimingFromText(content, timing);
      taskSeq += 1;
      const task: FlowTask = {
        id: `task-${taskSeq}`,
        lineIndex: i,
        raw,
        text: content,
        title: taskTitle,
        timing,
        ...(timing ? { timingSource: named ? 'named-cadence' as const : 'line' as const } : {}),
        ...(optionalRes.optional ? { optional: true } : {}),
        phaseId: currentPhase ? currentPhase.id : null,
        phaseTitle: currentPhase ? currentPhase.title : null,
        notes: [],
      };
      if (currentPhase) {
        currentPhase.tasks.push(task);
      } else {
        unphasedTasks.push(task);
      }
      tasks.push(task);
      currentTask = task;
      currentTaskIndent = indent;
      if (indent > 0 || isBoxed) {
        sawIndentedOrBoxedTask = true;
      }
      parsedLines.push({ lineIndex: i, raw, layer: 'task', text: content, timing });
      continue;
    }

    // layer === 'note'
    const note = makeNote(i, trimmed);
    if (currentTask) {
      currentTask.notes.push(note);
      // v6.2: one repeat setting — "반복: 주 4회 (월·화·목·토) · 6주" under a task reads like the same words on its line.
      if (note.field?.key === 'goal') {
        const goal = parseGoal(note.field.value);
        if (goal) currentTask.goal = goal;
      }
      if (note.field?.key === 'repeat') {
        const extras = parseRepeatFieldExtras(note.field.value);
        if (extras.weekdays) currentTask.weekdays = extras.weekdays;
        if (extras.weeks) currentTask.repeatWeeks = extras.weeks;
        if (!currentTask.timing) {
          // flow-a1 #3: in a 순서만 or 매년 plan the 반복 line still says how often (its days come at put).
          const fieldTiming = parseTiming(note.field.value, 'task', timingOptions) ?? repeatOnly(note.field.value, timingOptions);
          if (fieldTiming) {
            currentTask.timing = fieldTiming;
            currentTask.timingSource = 'repeat-field';
          }
        }
      } else if (note.field?.key === 'note' && !currentTask.timing) {
        const cadence = memoCadence(note.field.value, timingOptions);
        if (cadence) {
          currentTask.timing = cadence;
          currentTask.timingSource = 'memo';
        }
      }
    } else if (currentPhase) {
      currentPhase.notes.push(note);
    }
    parsedLines.push({ lineIndex: i, raw, layer: 'note', text: trimmed, timing: null });
  }

  let anchor: FlowAnchor;
  if (explicitAnchor) {
    anchor = explicitAnchor;
  } else if (explicitAnchorKind) {
    if (explicitAnchorKind === 'none') {
      anchor = { kind: 'none' };
    } else if (explicitAnchorKind === 'calendar') {
      anchor = parsedAnchor?.kind === 'calendar' ? parsedAnchor : { kind: 'calendar' };
    } else {
      anchor = parsedAnchor?.kind === 'date' ? parsedAnchor : { kind: 'date', label: '' };
    }
  } else {
    anchor = parsedAnchor ?? { kind: 'date', label: '' };
  }

  const anchorName = anchor.kind === 'date' && anchor.label.length > 0 ? anchor.label : null;
  const variantGroups = getVariantGroups(phases);
  const optionalPhases = phases.filter((phase) => phase.variant?.kind === 'optional');
  const warnings = collectDuplicateVariantTitleWarnings(variantGroups);

  return {
    title,
    anchor,
    anchorName,
    phases,
    variantGroups,
    optionalPhases,
    unphasedTasks,
    tasks,
    lines: parsedLines,
    warnings,
  };
}

// --- Date resolution ---

type RangeResolution =
  | { ok: true; range: DateRange | null }
  | { ok: false; reason: 'out-of-range' | 'range-too-large' };

function finalizeRange(start: string | null, end: string | null): RangeResolution {
  if (!start || !end) return { ok: false, reason: 'out-of-range' };
  const ordered = start <= end ? { start, end } : { start: end, end: start };
  const spanDays = daysBetween(ordered.start, ordered.end) + 1;
  if (spanDays > MAX_RANGE_DAYS) {
    return { ok: false, reason: 'range-too-large' };
  }
  return { ok: true, range: ordered };
}

/** v6.2: 12월 14일 → the nearest such day to the anchor (a year away at most), or the written year. */
function resolveAbsoluteDate(timing: AbsoluteDateTiming, anchor: ISODate): ISODate | null {
  const anchorYear = Number(anchor.slice(0, 4));
  const at = (year: number) =>
    year >= 1 && year <= 9999 && timing.day <= daysInMonth(year, timing.month) ? formatYmd(year, timing.month, timing.day) : null;
  if (timing.year !== null) return at(timing.year);
  const same = at(anchorYear);
  if (!same) return at(anchorYear + 1) ?? at(anchorYear - 1);
  const diff = daysBetween(anchor, same);
  if (diff > 270) return at(anchorYear - 1) ?? same;
  if (diff < -270) return at(anchorYear + 1) ?? same;
  return same;
}

function resolveCalendarMonthRange(timing: CalendarMonthTiming, year: number): RangeResolution {
  if (timing.day !== undefined) {
    if (timing.day > daysInMonth(year, timing.startMonth)) return { ok: false, reason: 'out-of-range' };
    const day = formatYmd(year, timing.startMonth, timing.day);
    return finalizeRange(day, day);
  }
  const start = formatYmd(year, timing.startMonth, 1);
  const end = formatYmd(year, timing.endMonth, daysInMonth(year, timing.endMonth));
  return finalizeRange(start, end);
}

function resolveRangeTiming(timing: FlowTiming | null, anchorKind: ConcreteAnchorKind): RangeResolution {
  if (!timing) return { ok: true, range: null };
  if (anchorKind.kind === 'none') return { ok: true, range: null };

  if (anchorKind.kind === 'calendar') {
    if (timing.kind === 'calendar-month') {
      return resolveCalendarMonthRange(timing, anchorKind.year);
    }
    return { ok: true, range: null };
  }

  const anchor = anchorKind.exampleDate;

  switch (timing.kind) {
    case 'week-number': {
      const weekCount = timing.endWeek - timing.startWeek + 1;
      if (!Number.isSafeInteger(weekCount) || weekCount > MAX_RANGE_WEEKS) {
        return { ok: false, reason: 'range-too-large' };
      }
      const startOffset = (timing.startWeek - 1) * 7;
      const endOffset = timing.endWeek * 7 - 1;
      return finalizeRange(tryAddDays(anchor, startOffset), tryAddDays(anchor, endOffset));
    }
    case 'relative-offset': {
      const lo = Math.min(timing.from, timing.to);
      const hi = Math.max(timing.from, timing.to);

      if (timing.spanWeeks && timing.unit === 'month' && timing.direction !== 'within') {
        // v7.8: the same day N months off, for M weeks.
        const first = tryAddMonthsClamped(anchor, (timing.direction === 'before' ? -1 : 1) * timing.from);
        return finalizeRange(first, first ? tryAddDays(first, timing.spanWeeks * 7 - 1) : null);
      }

      if (timing.direction === 'within') {
        if (hi > 15) {
          return { ok: false, reason: 'range-too-large' };
        }
        const end = tryAddMonthsClamped(anchor, hi);
        return finalizeRange(anchor, end);
      }

      const sign = timing.direction === 'before' ? -1 : 1;

      if (timing.unit === 'day') {
        if (hi - lo + 1 > MAX_RANGE_DAYS) {
          return { ok: false, reason: 'range-too-large' };
        }
        return finalizeRange(tryAddDays(anchor, sign * timing.from), tryAddDays(anchor, sign * timing.to));
      }

      if (timing.unit === 'week') {
        const weekCount = hi - lo + 1;
        if (!Number.isSafeInteger(weekCount) || weekCount > MAX_RANGE_WEEKS) {
          return { ok: false, reason: 'range-too-large' };
        }
        if (timing.direction === 'before') {
          // 1주 전 = D-7 ~ D-1; N주 전 = D-7N ~ D-7(N-1)-1; 4~3주 전 = D-28 ~ D-15
          return finalizeRange(tryAddDays(anchor, -7 * hi), tryAddDays(anchor, -7 * (lo - 1) - 1));
        }
        // Symmetric after: 1주 뒤 = D+1 ~ D+7; N주 뒤 = D+7(N-1)+1 ~ D+7N
        return finalizeRange(tryAddDays(anchor, 7 * (lo - 1) + 1), tryAddDays(anchor, 7 * hi));
      }

      // unit === 'month' -> full calendar month(s) before; after: from the anchor's day N months on to the day before
      // M+1 months on (12/1 flow-dates: 월령 counts from the birthday, 생후 2개월 = 11/27 → 1/27 ~ 2/26).
      if (hi - lo + 1 > 15) {
        return { ok: false, reason: 'range-too-large' };
      }
      if (timing.direction === 'after') {
        const next = tryAddMonthsClamped(anchor, hi + 1);
        return finalizeRange(tryAddMonthsClamped(anchor, lo), next ? tryAddDays(next, -1) : null);
      }
      const startMonth = tryMonthRangeShifted(anchor, -hi);
      const endMonth = tryMonthRangeShifted(anchor, -lo);
      return finalizeRange(startMonth?.start ?? null, endMonth?.end ?? null);
    }
    case 'anchor-day': {
      const d = tryAddDays(anchor, timing.offsetDays);
      return finalizeRange(d, d);
    }
    case 'day-number': {
      const d = tryAddDays(anchor, timing.day - 1);
      return finalizeRange(d, d);
    }
    case 'absolute-date': {
      const d = resolveAbsoluteDate(timing, anchor);
      return finalizeRange(d, d);
    }
    case 'repeat':
    case 'weekday-in-week':
    case 'weekly-count':
    case 'calendar-month':
      return { ok: true, range: null };
  }
}

/** v6.2: the weeks a repeat / 주 N회 task spans when its phase has no range ("반복: 주 4회 · 6주", or the plan's N주). */
function fallbackRepeatRange(task: FlowTask, anchor: ISODate, defaultWeeks: number | undefined): DateRange | null {
  const weeks = task.repeatWeeks ?? defaultWeeks;
  if (!weeks || !Number.isSafeInteger(weeks) || weeks < 1 || weeks > MAX_RANGE_WEEKS) return null;
  const end = tryAddDays(anchor, weeks * 7 - 1);
  return end ? { start: anchor, end } : null;
}

/**
 * v6.2: where a repeat / 주 N회 task runs. Weeks written in its 반복 detail ("· 2주") count from the start of a phase that
 * spans a week or more; under a one-day phase (시험일, 전날) or with no phase they count back from that day in a 정해진 날
 * plan (`weeksBack`, "the 2 weeks before the exam") and forward in a 반복 plan. Without written weeks: the phase range,
 * or `defaultRepeatWeeks` from the anchor.
 */
function taskRepeatRange(
  task: FlowTask,
  phaseRange: DateRange | null,
  phaseRangeError: 'out-of-range' | 'range-too-large' | undefined,
  anchor: ISODate,
  defaultWeeks: number | undefined,
  weeksBack: boolean,
): DateRange | null {
  if (phaseRangeError) return null;
  const weeks = task.repeatWeeks;
  if (weeks && Number.isSafeInteger(weeks) && weeks >= 1 && weeks <= MAX_RANGE_WEEKS) {
    if (phaseRange && daysBetween(phaseRange.start, phaseRange.end) >= 6) {
      const end = tryAddDays(phaseRange.start, weeks * 7 - 1);
      return end ? { start: phaseRange.start, end } : null;
    }
    const base = phaseRange ? phaseRange.start : anchor;
    if (weeksBack) {
      const start = tryAddDays(base, -weeks * 7);
      const end = tryAddDays(base, -1);
      return start && end ? { start, end } : null;
    }
    const end = tryAddDays(base, weeks * 7 - 1);
    return end ? { start: base, end } : null;
  }
  return phaseRange ?? fallbackRepeatRange(task, anchor, defaultWeeks);
}

function splitRangeIntoWeeks(range: DateRange, targetCount: number): WeeklyCountWeek[] | null {
  const totalDays = daysBetween(range.start, range.end);
  if (totalDays < 0) return [];
  const weeks: WeeklyCountWeek[] = [];
  for (let offset = 0; offset <= totalDays; offset += 7) {
    const start = tryAddDays(range.start, offset);
    const endOffset = Math.min(offset + 6, totalDays);
    const end = tryAddDays(range.start, endOffset);
    if (!start || !end) return null;
    const daysInChunk = endOffset - offset + 1;
    weeks.push({ start, end, count: Math.min(targetCount, daysInChunk) });
  }
  return weeks;
}

function countRepeatInRange(timing: RepeatTiming, range: DateRange): number {
  const totalDays = daysBetween(range.start, range.end);
  if (totalDays < 0) return 0;

  if (timing.pattern === 'daily') {
    return totalDays + 1;
  }

  if (timing.pattern === 'every-n-days') {
    return Math.floor(totalDays / timing.intervalDays) + 1;
  }
  if (timing.pattern === 'every-n-weeks') {
    return Math.floor(totalDays / (timing.intervalWeeks * 7)) + 1;
  }
  if (timing.pattern === 'every-n-months') {
    // At most one a month: an upper bound good enough for the limit check (expandRepeatInRange counts exactly).
    return Math.floor(totalDays / 28 / timing.intervalMonths) + 1;
  }

  // weekly: exact O(1) count before allocating
  const allowed = new Set<IsoWeekday>(timing.weekdays);
  const inclusiveDays = totalDays + 1;
  const fullWeeks = Math.floor(inclusiveDays / 7);
  const remDays = inclusiveDays % 7;
  const startWd = isoWeekday(range.start);
  let count = fullWeeks * allowed.size;
  for (let r = 0; r < remDays; r++) {
    const wd = (((startWd - 1 + r) % 7) + 1) as IsoWeekday;
    if (allowed.has(wd)) count++;
  }
  return count;
}

function expandRepeatInRange(timing: RepeatTiming, range: DateRange): string[] | null {
  const totalDays = daysBetween(range.start, range.end);
  if (totalDays < 0) return [];
  if (countRepeatInRange(timing, range) > MAX_REPEAT_DATES) return null;

  const dates: string[] = [];
  if (timing.pattern === 'weekly') {
    const allowed = new Set<IsoWeekday>(timing.weekdays);
    for (let offset = 0; offset <= totalDays; offset++) {
      const day = tryAddDays(range.start, offset);
      if (!day) return null;
      if (allowed.has(isoWeekday(day))) {
        dates.push(day);
      }
    }
    return dates;
  }

  if (timing.pattern === 'daily') {
    for (let offset = 0; offset <= totalDays; offset++) {
      const day = tryAddDays(range.start, offset);
      if (!day) return null;
      dates.push(day);
    }
    return dates;
  }

  if (timing.pattern === 'every-n-months') {
    // flow-a1 #3: every N months from the start; a day a shorter month lacks stays shorter after (as the repeat engine).
    for (let day: string | null = range.start; ; day = tryAddMonthsClamped(day, timing.intervalMonths)) {
      if (!day) return null;
      if (day > range.end) return dates;
      dates.push(day);
    }
  }

  // every-n-days, every-n-weeks
  const step = timing.pattern === 'every-n-weeks' ? timing.intervalWeeks * 7 : timing.intervalDays;
  for (let offset = 0; offset <= totalDays; offset += step) {
    const day = tryAddDays(range.start, offset);
    if (!day) return null;
    dates.push(day);
  }
  return dates;
}

function resolveWeekdayInSingleWeekRange(range: DateRange, targetWeekday: IsoWeekday): string | null {
  if (daysBetween(range.start, range.end) !== 6) return null;
  const startWd = isoWeekday(range.start);
  const offset = (targetWeekday - startWd + 7) % 7;
  return tryAddDays(range.start, offset);
}

function resolveTaskSchedule(
  task: FlowTask,
  phaseRange: DateRange | null,
  phaseRangeError: 'out-of-range' | 'range-too-large' | undefined,
  anchorKind: ConcreteAnchorKind,
  defaultRepeatWeeks?: number,
  weeksBack = false,
): ResolvedTaskSchedule {
  if (anchorKind.kind === 'none') {
    return { kind: 'none', reason: 'anchor-none' };
  }

  const timing = task.timing;

  if (anchorKind.kind === 'calendar') {
    if (timing?.kind === 'calendar-month') {
      const res = resolveCalendarMonthRange(timing, anchorKind.year);
      if (!res.ok) return { kind: 'none', reason: res.reason };
      if (!res.range) return { kind: 'none', reason: 'out-of-range' };
      if (timing.day !== undefined) return { kind: 'day', date: res.range.start };
      return { kind: 'range', start: res.range.start, end: res.range.end, inherited: false };
    }
    // flow-a1 #3: "7~8월 · 반복: 14일마다" — the repeat on its days within the phase's months.
    if (timing?.kind === 'repeat' && phaseRange) {
      const dates = expandRepeatInRange(timing, phaseRange);
      if (!dates) return { kind: 'none', reason: 'repeat-limit-exceeded' };
      return { kind: 'repeat', dates, range: { ...phaseRange } };
    }
    if (phaseRange) {
      return { kind: 'range', start: phaseRange.start, end: phaseRange.end, inherited: true };
    }
    if (phaseRangeError) {
      return { kind: 'none', reason: phaseRangeError };
    }
    return { kind: 'none', reason: 'no-timing' };
  }

  const anchor = anchorKind.exampleDate;

  if (!timing) {
    if (phaseRange) {
      return { kind: 'range', start: phaseRange.start, end: phaseRange.end, inherited: true };
    }
    if (phaseRangeError) {
      return { kind: 'none', reason: phaseRangeError };
    }
    return { kind: 'none', reason: 'no-timing' };
  }

  switch (timing.kind) {
    case 'week-number': {
      const res = resolveRangeTiming(timing, anchorKind);
      if (!res.ok) return { kind: 'none', reason: res.reason };
      if (!res.range) return { kind: 'none', reason: 'out-of-range' };
      return {
        kind: 'range',
        start: res.range.start,
        end: res.range.end,
        inherited: false,
      };
    }
    case 'relative-offset': {
      // Explicit range (e.g. "4~3주 전"), within-N-months ("1개월 안에") or v7.8 "3개월 전부터 2주" on a task line resolves as a range.
      if (timing.isRange || timing.direction === 'within' || timing.spanWeeks) {
        const res = resolveRangeTiming(timing, anchorKind);
        if (!res.ok) return { kind: 'none', reason: res.reason };
        if (!res.range) return { kind: 'none', reason: 'out-of-range' };
        return { kind: 'range', start: res.range.start, end: res.range.end, inherited: false };
      }

      const sign = timing.direction === 'before' ? -1 : 1;
      let date: string | null = null;
      if (timing.unit === 'day') {
        date = tryAddDays(anchor, sign * timing.from);
      } else if (timing.unit === 'week') {
        // Approved decision: on a task line, "N주 전" / "N주 뒤" is a single day (D ± 7N).
        date = tryAddDays(anchor, sign * 7 * timing.from);
      } else {
        // unit === 'month': same day N months before/after (clamped to month length).
        date = tryAddMonthsClamped(anchor, sign * timing.from);
      }
      if (!date) return { kind: 'none', reason: 'out-of-range' };
      return { kind: 'day', date };
    }
    case 'anchor-day': {
      const date = tryAddDays(anchor, timing.offsetDays);
      if (!date) return { kind: 'none', reason: 'out-of-range' };
      return { kind: 'day', date };
    }
    case 'day-number': {
      const date = tryAddDays(anchor, timing.day - 1);
      if (!date) return { kind: 'none', reason: 'out-of-range' };
      return { kind: 'day', date };
    }
    case 'repeat': {
      const repeatRange = taskRepeatRange(task, phaseRange, phaseRangeError, anchor, defaultRepeatWeeks, weeksBack);
      if (!repeatRange) {
        return { kind: 'none', reason: phaseRangeError ?? 'missing-phase-range' };
      }
      const dates = expandRepeatInRange(timing, repeatRange);
      if (!dates) {
        return { kind: 'none', reason: 'repeat-limit-exceeded' };
      }
      return { kind: 'repeat', dates, range: { ...repeatRange } };
    }
    case 'weekly-count': {
      const repeatRange = taskRepeatRange(task, phaseRange, phaseRangeError, anchor, defaultRepeatWeeks, weeksBack);
      if (!repeatRange) {
        return { kind: 'none', reason: phaseRangeError ?? 'missing-phase-range' };
      }
      const weeks = splitRangeIntoWeeks(repeatRange, timing.count);
      if (!weeks) {
        return { kind: 'none', reason: 'out-of-range' };
      }
      return { kind: 'weekly-count', count: timing.count, weeks, range: { ...repeatRange } };
    }
    case 'absolute-date': {
      const date = resolveAbsoluteDate(timing, anchor);
      if (!date) return { kind: 'none', reason: 'out-of-range' };
      return { kind: 'day', date };
    }
    case 'weekday-in-week': {
      if (timing.weekNumber !== null) {
        const start = tryAddDays(anchor, (timing.weekNumber - 1) * 7);
        const end = tryAddDays(anchor, timing.weekNumber * 7 - 1);
        if (!start || !end) return { kind: 'none', reason: 'out-of-range' };
        const date = resolveWeekdayInSingleWeekRange({ start, end }, timing.weekday);
        if (!date) return { kind: 'none', reason: 'out-of-range' };
        return { kind: 'day', date };
      }
      if (!phaseRange) {
        return { kind: 'none', reason: phaseRangeError ?? 'missing-phase-range' };
      }
      const date = resolveWeekdayInSingleWeekRange(phaseRange, timing.weekday);
      if (!date) {
        return { kind: 'none', reason: 'phase-not-single-week' };
      }
      return { kind: 'day', date };
    }
    case 'calendar-month':
      return { kind: 'none', reason: 'no-timing' };
  }
}

function makeTaskWarning(task: FlowTask, schedule: ResolvedTaskSchedule): FlowWarning | undefined {
  if (schedule.kind === 'weekly-count') {
    const clamped = schedule.weeks.find((w) => w.count < schedule.count);
    if (!clamped) return undefined;
    const days = daysBetween(clamped.start, clamped.end) + 1;
    return {
      code: 'weekly-count-clamped',
      message: `마지막 구간(${clamped.start}~${clamped.end}, ${days}일)이 주 ${schedule.count}회보다 짧아 ${clamped.count}회로 조정했어요`,
      lineIndex: task.lineIndex,
      phaseId: task.phaseId,
      taskId: task.id,
    };
  }
  if (schedule.kind !== 'none') return undefined;
  const reason = schedule.reason;
  if (
    reason === 'no-timing' ||
    reason === 'anchor-none' ||
    reason === 'missing-anchor' ||
    reason === 'invalid-anchor'
  ) {
    return undefined;
  }

  let message: string;
  switch (reason) {
    case 'missing-phase-range':
      message =
        task.timing?.kind === 'weekly-count'
          ? '큰 단계 기간이 있어야 주별 횟수를 계산해요'
          : task.timing?.kind === 'repeat'
            ? '큰 단계 기간이 있어야 반복 날짜를 계산해요'
            : '큰 단계 기간이 있어야 요일 날짜를 계산해요';
      break;
    case 'phase-not-single-week':
      message = '1주짜리 큰 단계 아래에서만 요일 하루를 계산해요';
      break;
    case 'out-of-range':
      message = '계산한 날짜가 달력 범위를 벗어났어요';
      break;
    case 'range-too-large':
      message = '기간이 너무 길어 계산할 수 없어요';
      break;
    case 'repeat-limit-exceeded':
      message = '반복 횟수가 너무 많아 계산할 수 없어요';
      break;
  }

  return {
    code: reason,
    message,
    lineIndex: task.lineIndex,
    phaseId: task.phaseId,
    taskId: task.id,
  };
}

function buildResolvedTask(
  task: FlowTask,
  phaseRange: DateRange | null,
  phaseRangeError: 'out-of-range' | 'range-too-large' | undefined,
  anchorKind: ConcreteAnchorKind | null,
  anchorFailureReason?: 'missing-anchor' | 'invalid-anchor',
  defaultRepeatWeeks?: number,
  weeksBack = false,
): ResolvedTask {
  const schedule: ResolvedTaskSchedule = anchorKind
    ? resolveTaskSchedule(task, phaseRange, phaseRangeError, anchorKind, defaultRepeatWeeks, weeksBack)
    : { kind: 'none', reason: anchorFailureReason ?? 'invalid-anchor' };
  const dates =
    schedule.kind === 'day'
      ? [schedule.date]
      : schedule.kind === 'repeat'
        ? schedule.dates
        : [];
  const range =
    schedule.kind === 'range'
      ? { start: schedule.start, end: schedule.end }
      : schedule.kind === 'repeat' || schedule.kind === 'weekly-count'
        ? schedule.range
        : null;
  const warning =
    !anchorKind || anchorKind.kind === 'none' ? undefined : makeTaskWarning(task, schedule);

  return warning
    ? { task, phaseId: task.phaseId, schedule, dates, range, warning }
    : { task, phaseId: task.phaseId, schedule, dates, range };
}

type NormalizedAnchorResult =
  | { ok: true; anchorKind: ConcreteAnchorKind }
  | {
      ok: false;
      anchorKind: AnchorKind;
      code: 'missing-anchor' | 'invalid-anchor';
      message: string;
    };

function normalizeResolveAnchor(doc: FlowTextDoc, anchor?: ISODate | AnchorKind): NormalizedAnchorResult {
  if (anchor === undefined || anchor === null || (typeof anchor === 'string' && anchor.trim() === '')) {
    if (doc.anchor.kind === 'none') return { ok: true, anchorKind: { kind: 'none' } };
    if (doc.anchor.kind === 'calendar') {
      if (doc.anchor.year === undefined) {
        return {
          ok: false,
          anchorKind: { kind: 'calendar' },
          code: 'missing-anchor',
          message: '기준 연도가 없어 날짜를 계산할 수 없어요',
        };
      }
      if (!isValidCalendarYear(doc.anchor.year)) {
        return {
          ok: false,
          anchorKind: { kind: 'calendar', year: doc.anchor.year },
          code: 'invalid-anchor',
          message: '기준 연도가 올바르지 않아 날짜를 계산할 수 없어요',
        };
      }
      return { ok: true, anchorKind: { kind: 'calendar', year: doc.anchor.year } };
    }
    if (!doc.anchor.exampleDate || doc.anchor.exampleDate.trim() === '') {
      return {
        ok: false,
        anchorKind: { kind: 'date', label: doc.anchor.label },
        code: 'missing-anchor',
        message: '기준 날짜가 없어 날짜를 계산할 수 없어요',
      };
    }
    if (!isIsoDate(doc.anchor.exampleDate)) {
      return {
        ok: false,
        anchorKind: { kind: 'date', label: doc.anchor.label, exampleDate: doc.anchor.exampleDate },
        code: 'invalid-anchor',
        message: '기준 날짜 형식이 올바르지 않아 날짜를 계산할 수 없어요',
      };
    }
    return {
      ok: true,
      anchorKind: { kind: 'date', label: doc.anchor.label, exampleDate: doc.anchor.exampleDate },
    };
  }

  if (typeof anchor === 'string') {
    if (doc.anchor.kind === 'none') return { ok: true, anchorKind: { kind: 'none' } };
    const trimmed = anchor.trim();
    if (!isIsoDate(trimmed)) {
      if (doc.anchor.kind === 'calendar') {
        return {
          ok: false,
          anchorKind:
            doc.anchor.year !== undefined
              ? { kind: 'calendar', year: doc.anchor.year }
              : { kind: 'calendar' },
          code: 'invalid-anchor',
          message: '기준 날짜 형식이 올바르지 않아 날짜를 계산할 수 없어요',
        };
      }
      return {
        ok: false,
        anchorKind: { kind: 'date', label: doc.anchor.label, exampleDate: anchor },
        code: 'invalid-anchor',
        message: '기준 날짜 형식이 올바르지 않아 날짜를 계산할 수 없어요',
      };
    }
    if (doc.anchor.kind === 'calendar') {
      return { ok: true, anchorKind: { kind: 'calendar', year: Number(trimmed.slice(0, 4)) } };
    }
    return {
      ok: true,
      anchorKind: {
        kind: 'date',
        label: doc.anchor.label,
        exampleDate: trimmed,
      },
    };
  }

  if (typeof anchor === 'object' && 'kind' in anchor) {
    if (anchor.kind === 'none') return { ok: true, anchorKind: { kind: 'none' } };
    if (anchor.kind === 'calendar') {
      if (anchor.year === undefined) {
        return {
          ok: false,
          anchorKind: { kind: 'calendar' },
          code: 'missing-anchor',
          message: '기준 연도가 없어 날짜를 계산할 수 없어요',
        };
      }
      if (!isValidCalendarYear(anchor.year)) {
        return {
          ok: false,
          anchorKind: { kind: 'calendar', year: anchor.year },
          code: 'invalid-anchor',
          message: '기준 연도가 올바르지 않아 날짜를 계산할 수 없어요',
        };
      }
      return { ok: true, anchorKind: { kind: 'calendar', year: anchor.year } };
    }
    if (anchor.kind === 'date') {
      const label = anchor.label ?? (doc.anchor.kind === 'date' ? doc.anchor.label : '');
      if (!anchor.exampleDate || anchor.exampleDate.trim() === '') {
        return {
          ok: false,
          anchorKind: { kind: 'date', label },
          code: 'missing-anchor',
          message: '기준 날짜가 없어 날짜를 계산할 수 없어요',
        };
      }
      if (!isIsoDate(anchor.exampleDate)) {
        return {
          ok: false,
          anchorKind: { kind: 'date', label, exampleDate: anchor.exampleDate },
          code: 'invalid-anchor',
          message: '기준 날짜 형식이 올바르지 않아 날짜를 계산할 수 없어요',
        };
      }
      return {
        ok: true,
        anchorKind: {
          kind: 'date',
          label,
          exampleDate: anchor.exampleDate,
        },
      };
    }
  }

  return {
    ok: false,
    anchorKind: doc.anchor,
    code: 'invalid-anchor',
    message: '기준 설정이 올바르지 않아 날짜를 계산할 수 없어요',
  };
}

function isResolveDatesOptions(value: unknown): value is ResolveDatesOptions {
  return typeof value === 'object' && value !== null && !('kind' in value);
}

function selectIncludedPhases(
  phases: readonly FlowPhase[],
  include?: ResolveDatesSelection,
): { phases: FlowPhase[]; warnings: FlowWarning[] } {
  if (!include) return { phases: [...phases], warnings: [] };

  const optionalSet = new Set(include.optional ?? []);
  const groups = include.groups ?? {};
  const warnings: FlowWarning[] = [];

  const chosenByGroup = new Map<string, string>();
  for (const [groupName, choice] of Object.entries(groups)) {
    if (!choice) continue;
    const groupPhases = phases.filter(
      (p) => p.variant?.kind === 'choice' && p.variant.group === groupName,
    );
    const byId = groupPhases.find((p) => p.id === choice);
    if (byId) {
      chosenByGroup.set(groupName, byId.id);
    } else {
      warnings.push({
        code: 'invalid-variant-selection',
        message: `선택 묶음 '${groupName}'에서 '${choice}'에 해당하는 단계 ID를 찾을 수 없어요. 제목 대신 고유 단계 ID로 선택하세요`,
        lineIndex: groupPhases[0]?.lineIndex ?? 0,
        phaseId: null,
        taskId: null,
      });
    }
  }

  const selected = phases.filter((phase) => {
    if (!phase.variant) return true;
    if (phase.variant.kind === 'optional') {
      return optionalSet.has(phase.id);
    }
    return chosenByGroup.get(phase.variant.group) === phase.id;
  });

  return { phases: selected, warnings };
}

function findAnchorLineIndex(doc: FlowTextDoc): number {
  const anchorLine = doc.lines.find((line) => line.layer === 'anchor');
  return anchorLine ? anchorLine.lineIndex : 0;
}

/**
 * Resolves all phase ranges and concrete task schedules for a parsed FlowTextDoc
 * given an ISO anchor date string (YYYY-MM-DD) or an AnchorKind discriminated union.
 * Accepts optional phase selection via `options.include` to include chosen `[선택]`
 * optional phases and one phase per `[선택: 그룹]` variant group (by ID only), dropping excluded
 * phases and their tasks from `phases`, `tasks`, `undatedTasks`, and `warnings`.
 * Never throws for missing or invalid anchors; returns warnings and undated tasks instead.
 */
export function resolveDates(
  doc: FlowTextDoc,
  anchor?: ISODate | AnchorKind | ResolveDatesOptions,
  options?: ResolveDatesOptions,
): ResolvedFlowDoc {
  let effectiveAnchor: ISODate | AnchorKind | undefined;
  let effectiveOptions: ResolveDatesOptions | undefined = options;
  if (isResolveDatesOptions(anchor) && options === undefined) {
    effectiveAnchor = undefined;
    effectiveOptions = anchor;
  } else {
    effectiveAnchor = anchor as ISODate | AnchorKind | undefined;
  }

  const anchorResult = normalizeResolveAnchor(doc, effectiveAnchor);
  const concreteAnchor: ConcreteAnchorKind | null = anchorResult.ok ? anchorResult.anchorKind : null;
  const anchorFailureReason = anchorResult.ok ? undefined : anchorResult.code;
  const warnings: FlowWarning[] = [];

  if (!anchorResult.ok) {
    warnings.push({
      code: anchorResult.code,
      message: anchorResult.message,
      lineIndex: findAnchorLineIndex(doc),
      phaseId: null,
      taskId: null,
    });
  }

  warnings.push(...collectDuplicateVariantTitleWarnings(getVariantGroups(doc.phases)));

  const selection = selectIncludedPhases(doc.phases, effectiveOptions?.include);
  warnings.push(...selection.warnings);
  // v6.2: "[선택]" tasks follow the same rule as "[선택]" phases — kept unless a selection is given without them.
  const include = effectiveOptions?.include;
  const optionalIds = new Set(include?.optional ?? []);
  const includeTask = (task: FlowTask) => !task.optional || !include || optionalIds.has(task.id);
  const defaultRepeatWeeks = effectiveOptions?.defaultRepeatWeeks;
  const weeksBack = effectiveOptions?.repeatWeeksBack === true;
  const selectedPhases = selection.phases;
  const includedPhaseIds = new Set(selectedPhases.map((p) => p.id));

  const phaseRangeById = new Map<
    string,
    { range: DateRange | null; rangeError?: 'out-of-range' | 'range-too-large' }
  >();
  const resolvedPhases: ResolvedPhase[] = [];
  const resolvedByTaskId = new Map<string, ResolvedTask>();

  for (const phase of selectedPhases) {
    const res = concreteAnchor
      ? resolveRangeTiming(phase.timing, concreteAnchor)
      : ({ ok: true, range: null } as const);
    const range = res.ok ? res.range : null;
    const rangeError = res.ok ? undefined : res.reason;
    if (rangeError && concreteAnchor && concreteAnchor.kind !== 'none') {
      warnings.push({
        code: rangeError,
        message:
          rangeError === 'out-of-range'
            ? '계산한 날짜가 달력 범위를 벗어났어요'
            : '기간이 너무 길어 계산할 수 없어요',
        lineIndex: phase.lineIndex,
        phaseId: phase.id,
        taskId: null,
      });
    }
    phaseRangeById.set(phase.id, { range, rangeError });
    // v6.2: a phase with its own date (과목 · 12월 14일) is the anchor its tasks count from.
    const taskAnchor: ConcreteAnchorKind | null =
      concreteAnchor && concreteAnchor.kind === 'date' && phase.timing?.kind === 'absolute-date' && range
        ? { ...concreteAnchor, exampleDate: range.start }
        : concreteAnchor;
    const resolvedTasks = phase.tasks.filter(includeTask).map((task) => {
      const resolved = buildResolvedTask(task, range, rangeError, taskAnchor, anchorFailureReason, defaultRepeatWeeks, weeksBack);
      if (resolved.warning) warnings.push(resolved.warning);
      resolvedByTaskId.set(task.id, resolved);
      return resolved;
    });
    const resolvedPhase: ResolvedPhase = rangeError
      ? { phase, range, rangeError, tasks: resolvedTasks }
      : { phase, range, tasks: resolvedTasks };
    resolvedPhases.push(resolvedPhase);
  }

  const resolvedUnphased = doc.unphasedTasks.filter(includeTask).map((task) => {
    const resolved = buildResolvedTask(task, null, undefined, concreteAnchor, anchorFailureReason, defaultRepeatWeeks, weeksBack);
    if (resolved.warning) warnings.push(resolved.warning);
    resolvedByTaskId.set(task.id, resolved);
    return resolved;
  });

  const allTasks: ResolvedTask[] = [];
  for (const task of doc.tasks) {
    const existing = resolvedByTaskId.get(task.id);
    if (existing) {
      allTasks.push(existing);
      continue;
    }
    // Drop tasks belonging to excluded or removed phases instead of resurrecting them.
    if (task.phaseId !== null && !includedPhaseIds.has(task.phaseId)) {
      continue;
    }
    if (!includeTask(task)) continue;
    const info = task.phaseId ? phaseRangeById.get(task.phaseId) : undefined;
    const resolved = buildResolvedTask(
      task,
      info?.range ?? null,
      info?.rangeError,
      concreteAnchor,
      anchorFailureReason,
      defaultRepeatWeeks,
      weeksBack,
    );
    if (resolved.warning) warnings.push(resolved.warning);
    allTasks.push(resolved);
  }

  const undatedTasks = allTasks.filter((item) => item.schedule.kind === 'none');

  return {
    doc,
    anchor: concreteAnchor && concreteAnchor.kind === 'date' ? concreteAnchor.exampleDate : null,
    anchorKind: anchorResult.anchorKind,
    phases: resolvedPhases,
    unphasedTasks: resolvedUnphased,
    tasks: allTasks,
    undatedTasks,
    warnings,
  };
}
