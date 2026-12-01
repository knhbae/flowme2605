/**
 * 12/1 flow-dates (Codex r4 → r5): a reference calculator for what a plan's words mean on a given date, written apart from
 * the product (no product module is imported here). Months by the same-day rule (or that month's last day); weeks and
 * days as that many days. flow-dates-eval.test.ts makes a Flow from each plan on one date, takes it on another through
 * the real path (draft.create → flow.publish → import.create, import.anchor: createImport/editImport → commitFlow), and
 * checks what is stored against this.
 *
 * What a plan says, and what each says it in:
 * - 단계 시점·길이 (a phase): days "10~5일 전", "3~12일 뒤"; weeks "8~6주 전", "2~3주 뒤", "1~2주차"; months "2개월 뒤",
 *   "2~4개월 뒤", "1개월 안에", "2개월 뒤부터 2주" (months, then weeks), "2개월 전부터 3주", and calendar months "2개월 전",
 *   "4~2개월 전" (whole months).
 * - 할 일 (a task in a phase): the phase's span — a day task from its first day due its last, or a month task for a
 *   calendar month.
 * - 반복 간격: 매일, 2일마다, 14일마다, 매주 월·목, 매주 일, 매주 화·토 — the rule's days within the span. A series with none
 *   of its days in the span is no series: one task with no date, as the text gives (r6: 반복은 자기 구간 밖에 생기지 않는다;
 *   매주 일 in a 6-day span has 0 or 1, 매주 화·토 in a 2-day span 0 to 2).
 * - 반복 길이: the phase's span, or the series' own "반복: 매일 · 4주" / "반복: 매주 화 · 3주" (weeks from the span's first day).
 * - 반복 횟수: "주 2회" without days — one "매주 안에" a week, each 7-day stretch of the span as the Monday–Sunday week
 *   holding most of it.
 * - 할 일 시점 and 마감 (a task's own words): "D-20", "3주 전", "2개월 전", "D+5", "2주 뒤", "2개월 뒤"; dues "D-10",
 *   "1주 전", "1개월 전", "D+70", "10주 뒤", "3개월 뒤".
 * - '다른 날' (a step already over put on a picked day): a task on that day, due as said; a series from that day as long as
 *   it was from its first day (capped at the plan's date when the plan counts back from it); a "매주 안에" series the same
 *   number of weeks from that day's week.
 */

// ---- Reference date math (UTC days; nothing from the product) ----
const MS = 86400000;
const t = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const plus = (d: string, n: number) => iso(t(d) + n * MS);
const diff = (a: string, b: string) => Math.round((t(b) - t(a)) / MS);
/** ISO weekday, 1 = Monday. */
const wd = (d: string) => ((new Date(t(d)).getUTCDay() + 6) % 7) + 1;
const monday = (d: string) => plus(d, 1 - wd(d));
/** The same day `n` months on, or that month's last day. */
export function months(d: string, n: number): string {
  const total = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 + n, y = Math.floor(total / 12), m = total - y * 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(Date.UTC(y, m, Math.min(Number(d.slice(8, 10)), last)));
}
const monthFirst = (d: string, n: number) => months(d.slice(0, 8) + '01', n);
const monthLast = (d: string, n: number) => plus(monthFirst(d, n + 1), -1);
const isWholeMonth = (a: string, b: string) => a.slice(8) === '01' && b === monthLast(a, 0);
const daysIn = (a: string, b: string, keep: (d: string) => boolean) => { const out: string[] = []; for (let d = a; d <= b; d = plus(d, 1)) if (keep(d)) out.push(d); return out; };
/** "주 N회" without days: each 7-day stretch from the first day is the Monday–Sunday week holding most of it. */
function majorityWeeks(a: string, b: string): string[] {
  const out: string[] = [];
  for (let s = a; s <= b; s = plus(s, 7)) {
    const e = plus(s, 6) < b ? plus(s, 6) : b, m = monday(plus(s, Math.floor(diff(s, e) / 2)));
    if (out[out.length - 1] !== m) out.push(m);
  }
  return out;
}

export type Unit = 'day' | 'week' | 'month';
export type Expected = { title: string; kind: 'task'; unit: 'day' | 'month' | 'none'; date: string | null; due: string | null }
  | { title: string; kind: 'repeat'; days: string[] };

type Phase = { id: string; unit: Unit; before: boolean; calendar?: boolean; text: string; span: (a: string) => [string, string] };
export const PHASES: Phase[] = [
  { id: '일 전', unit: 'day', before: true, text: '10~5일 전', span: (a) => [plus(a, -10), plus(a, -5)] },
  { id: '일 뒤', unit: 'day', before: false, text: '3~12일 뒤', span: (a) => [plus(a, 3), plus(a, 12)] },
  { id: '이틀 전', unit: 'day', before: true, text: '2~1일 전', span: (a) => [plus(a, -2), plus(a, -1)] },
  { id: '주 전', unit: 'week', before: true, text: '8~6주 전', span: (a) => [plus(a, -56), plus(a, -36)] },
  { id: '주 뒤', unit: 'week', before: false, text: '2~3주 뒤', span: (a) => [plus(a, 8), plus(a, 21)] },
  { id: '주차', unit: 'week', before: false, text: '1~2주차', span: (a) => [a, plus(a, 13)] },
  { id: '개월 뒤', unit: 'month', before: false, text: '2개월 뒤', span: (a) => [months(a, 2), plus(months(a, 3), -1)] },
  { id: '개월 범위 뒤', unit: 'month', before: false, text: '2~4개월 뒤', span: (a) => [months(a, 2), plus(months(a, 5), -1)] },
  { id: '개월 안에', unit: 'month', before: false, text: '1개월 안에', span: (a) => [a, months(a, 1)] },
  { id: '개월 뒤부터 주', unit: 'month', before: false, text: '2개월 뒤부터 2주', span: (a) => [months(a, 2), plus(months(a, 2), 13)] },
  { id: '개월 전부터 주', unit: 'month', before: true, text: '2개월 전부터 3주', span: (a) => [months(a, -2), plus(months(a, -2), 20)] },
  { id: '달 전', unit: 'month', before: true, calendar: true, text: '2개월 전', span: (a) => [monthFirst(a, -2), monthLast(a, -2)] },
  { id: '달 범위 전', unit: 'month', before: true, calendar: true, text: '4~2개월 전', span: (a) => [monthFirst(a, -4), monthLast(a, -2)] },
];

/** What goes in a phase: each value kind, and the unit its length is said in (null: the phase's own). */
type Item = { title: string; lines: string[]; length: Unit | null; kind: string;
  /** The series' days on its span (repeats), or null for the task. */
  days: ((s: string, e: string) => string[]) | null;
  /** Its first day on the rule from a day (the moved series counts its length from its first day). */
  /** A series' own length ('반복: … · N주'): N weeks from the span's first day, or, in a span shorter than a week of a plan
   *  counted back from its date, the N weeks before it (flow-text taskRepeatRange). */
  own?: number; weekly?: boolean; step?: (start: string, d: string) => boolean };
const ownSpan = (w: number, s: string, e: string): [string, string] => diff(s, e) >= 6 ? [s, plus(s, 7 * w - 1)] : [plus(s, -7 * w), plus(s, -1)];
const onDays = (wds: number[]) => (start: string, d: string) => wds.includes(wd(d));
const every = (n: number) => (start: string, d: string) => diff(start, d) % n === 0;
export const ITEMS: Item[] = [
  { title: '장소 확인', lines: ['  장소 확인'], length: null, kind: '할 일', days: null },
  { title: '스트레칭', lines: ['  매일 스트레칭'], length: null, kind: '반복 간격 매일', days: (s, e) => daysIn(s, e, () => true), step: () => true },
  { title: '물 주기', lines: ['  2일마다 물 주기'], length: null, kind: '반복 간격 2일', days: (s, e) => daysIn(s, e, (d) => diff(s, d) % 2 === 0), step: every(2) },
  { title: '근력 운동', lines: ['  매주 월·목 근력 운동'], length: null, kind: '반복 간격 요일', days: (s, e) => daysIn(s, e, (d) => [1, 4].includes(wd(d))), step: onDays([1, 4]) },
  { title: '정리', lines: ['  정리', '    반복: 매주 일'], length: null, kind: '반복 간격 매주 하루', days: (s, e) => daysIn(s, e, (d) => wd(d) === 7), step: onDays([7]) },
  { title: '산책', lines: ['  산책', '    반복: 매주 화·토'], length: null, kind: '반복 간격 매주 여러 요일', days: (s, e) => daysIn(s, e, (d) => [2, 6].includes(wd(d))), step: onDays([2, 6]) },
  { title: '청소', lines: ['  14일마다 청소'], length: null, kind: '반복 간격 N주(14일마다)', days: (s, e) => daysIn(s, e, (d) => diff(s, d) % 14 === 0), step: every(14) },
  { title: '걷기', lines: ['  주 2회 걷기'], length: null, kind: '반복 횟수 주 N회', days: (s, e) => majorityWeeks(s, e), weekly: true },
  { title: '체조', lines: ['  체조', '    반복: 매일 · 4주'], length: 'week', kind: '반복 길이 N주', days: (s, e) => daysIn(...ownSpan(4, s, e), () => true), own: 4, step: () => true },
  { title: '독서', lines: ['  독서', '    반복: 매주 화 · 3주'], length: 'week', kind: '반복 길이 N주 요일', days: (s, e) => daysIn(...ownSpan(3, s, e), (d) => wd(d) === 2), own: 3, step: onDays([2]) },
];

export type PlanCase = { id: string; text: string; last: boolean; expect: (a: string) => Expected[];
  /** '다른 날': today, the picked day, and what is stored when every step already over goes to that day. */
  moved?: (a: string) => { today: string; day: string; expect: Expected[] } };

function phasePlan(p: Phase): PlanCase {
  const text = [p.before ? '행사 준비' : '아기 돌보기', p.before ? '기준 날: 행사 날' : '기준 날: 아이 생일', p.text + ' · 준비', ...ITEMS.flatMap((i) => i.lines)].join('\n');
  const expect = (a: string): Expected[] => {
    const [s, e] = p.span(a);
    return ITEMS.map((i): Expected => {
      if (!i.days) {
        if (p.calendar) return { title: i.title, kind: 'task', unit: 'month', date: s, due: isWholeMonth(s, e) ? null : e };
        return { title: i.title, kind: 'task', unit: 'day', date: s, due: e === s ? null : e };
      }
      const days = i.days(s, e);
      // No day of its rule in its span: no series, one task with no date.
      return days.length ? { title: i.title, kind: 'repeat', days } : { title: i.title, kind: 'task', unit: 'none', date: null, due: null };
    });
  };
  const moved = (a: string) => {
    // A plan counted back from its date lets a step move only up to that date (flow/projection bounds).
    const [s, e] = p.span(a), today = plus(e, 1), day = p.before && plus(today, 2) > a ? a : plus(today, 2);
    const out = ITEMS.map((i): Expected => {
      const here = expect(a).find((x) => x.title === i.title)!;
      if (!i.days) {
        const over = p.calendar ? e < today : s < today;
        return over && here.kind === 'task' ? { ...here, unit: 'day', date: day } : here;
      }
      const days = i.days(s, e);
      if (!days.length) return here;
      // Already over when its first day (its first week, or for a calendar-month phase its month) is.
      const placedEnd = i.weekly ? plus(days[0], 6) : p.calendar ? monthLast(days[0], 0) : days[0];
      if (placedEnd >= today) return here;
      if (i.weekly) return { title: i.title, kind: 'repeat', days: Array.from({ length: days.length }, (_, k) => plus(monday(day), 7 * k)) };
      const until = i.own ? ownSpan(i.own, s, e)[1] : e;
      let end = plus(day, diff(days[0], until));
      if (p.before) { const cap = until > a ? until : a; if (end > cap) end = cap; }
      const all = daysIn(day, plus(day, 400), (d) => i.step!(day, d));
      if (end < all[0]) end = all[0];
      return { title: i.title, kind: 'repeat', days: all.filter((d) => d <= end) };
    });
    return { today, day, expect: out };
  };
  return { id: '단계 ' + p.id + ' (' + p.text + ')', text, last: p.before, expect, moved };
}

type Own = { id: string; unit: Unit; text: string; at: (a: string) => string };
const OWN_BEFORE: Own[] = [
  { id: 'D-20', unit: 'day', text: 'D-20', at: (a) => plus(a, -20) },
  { id: '3주 전', unit: 'week', text: '3주 전', at: (a) => plus(a, -21) },
  { id: '2개월 전', unit: 'month', text: '2개월 전', at: (a) => months(a, -2) },
];
const OWN_AFTER: Own[] = [
  { id: 'D+5', unit: 'day', text: 'D+5', at: (a) => plus(a, 5) },
  { id: '2주 뒤', unit: 'week', text: '2주 뒤', at: (a) => plus(a, 14) },
  { id: '2개월 뒤', unit: 'month', text: '2개월 뒤', at: (a) => months(a, 2) },
];
const DUE_BEFORE: Own[] = [
  { id: 'D-10', unit: 'day', text: 'D-10', at: (a) => plus(a, -10) },
  { id: '1주 전', unit: 'week', text: '1주 전', at: (a) => plus(a, -7) },
  { id: '1개월 전', unit: 'month', text: '1개월 전', at: (a) => months(a, -1) },
];
const DUE_AFTER: Own[] = [
  { id: 'D+70', unit: 'day', text: 'D+70', at: (a) => plus(a, 70) },
  { id: '10주 뒤', unit: 'week', text: '10주 뒤', at: (a) => plus(a, 70) },
  { id: '3개월 뒤', unit: 'month', text: '3개월 뒤', at: (a) => months(a, 3) },
];
function ownPlan(before: boolean): PlanCase {
  const owns = before ? OWN_BEFORE : OWN_AFTER, dues = before ? DUE_BEFORE : DUE_AFTER;
  const tasks: { title: string; own: Own; due: Own | null }[] = [];
  let n = 0;
  for (const own of owns) for (const due of [null, ...dues]) tasks.push({ title: '준비 a' + ++n, own, due });
  const lines = tasks.flatMap((x) => ['  ' + x.own.text + ' ' + x.title, ...(x.due ? ['    마감: ' + x.due.text] : [])]);
  const text = [before ? '행사 준비' : '아기 돌보기', before ? '기준 날: 행사 날' : '기준 날: 아이 생일', '준비', ...lines, ...(before ? ['당일 · 행사', '  행사'] : [])].join('\n');
  return {
    id: '할 일 시점·마감 ' + (before ? '전' : '뒤'), text, last: before,
    expect: (a) => [
      ...tasks.map((x): Expected => ({ title: x.title, kind: 'task', unit: 'day', date: x.own.at(a), due: x.due ? x.due.at(a) : null })),
      ...(before ? [{ title: '행사', kind: 'task', unit: 'day', date: a, due: null } as Expected] : []),
    ],
  };
}

export const PLANS: PlanCase[] = [...PHASES.map(phasePlan), ownPlan(true), ownPlan(false)];
/** Made on one date (first), taken on another (second): month ends, a leap day, a year's end, a Monday the 1st, a Sunday. */
export const FROM = ['2026-11-15', '2027-03-01', '2027-01-31', '2028-02-29', '2026-12-31'] as const;
export const TO = ['2027-01-31', '2026-08-31', '2028-02-29', '2026-12-31', '2027-03-01'] as const;
/** Which value kinds and units the table holds, for the report. */
export function tableShape() {
  const kinds = new Set<string>();
  for (const p of PHASES) for (const i of ITEMS) kinds.add(i.kind + ' · 길이 ' + (i.length ?? p.unit) + ' · 단계 ' + p.unit);
  for (const o of [...OWN_BEFORE, ...OWN_AFTER]) for (const d of [null, ...DUE_BEFORE, ...DUE_AFTER]) kinds.add('할 일 ' + o.unit + ' · 마감 ' + (d?.unit ?? '없음'));
  return kinds;
}
