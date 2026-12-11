// A read plan → a v1.4 Flow draft (TECH-DESIGN §1 D4', §2-1 '박힌 날짜를 단계에 남기기'): milestones → anchors, 묶음 → sections,
// linked dates → days/months from the step's milestone, calendar days kept as written ('MM-DD' | 'YYYY-MM-DD'), a period's B
// as dueOffset or dueDate. What a FlowStepV14 cannot hold is listed in `issues`, never dropped silently: the line keeps its
// date words in its title (as the reader does for a date that did not land).
import type { FlowAnchorDef, FlowDraftV14, FlowOffset, FlowSectionDef, FlowSource, FlowStepV14, FlowWhen } from '../types';
import { lunarRule, toTuRepeatRule, type RepeatRuleNote, type RepeatRuleRefusal } from './repeat-rule';
import type { ReadDay, ReadGap, ReadPlan, ReadStep } from './types';

export type DraftIssueWhy =
  /** The plan still asks '하나 빼기 / 둘로 나누기' (more than 3 milestones or 500 lines): no draft until that is settled. */
  | 'limits'
  /** A date counted in months and days ('돌 1주 전' = 12개월 −7일): a step's day is days or months from its milestone, not both. */
  | 'months-and-days'
  /** Leans on a milestone of the folder, not one written in the text: a Flow names only its own. */
  | 'folder-milestone'
  /** Its day and its 마감 (or a repeat's end) lean on different milestones: a step has one milestone. The second is left out. */
  | 'two-milestones'
  /** A repeat that ends on a calendar day: a Flow step's repeat ends by an offset or a count. The end is left out. */
  | 'repeat-end-date'
  /** A time on a line with no day of its own (and not a repeat): left out. */
  | 'time-dropped'
  /** Rules v2 R11: a date read from '내일', '다음 주 화요일' (the paste day's): another reader's 다음 주 is not the maker's, so a
   * Flow leaves it out and the line keeps its words. A folder memo paste keeps it (`keepTodayDates`). */
  | 'from-today'
  | RepeatRuleRefusal | RepeatRuleNote;
export type DraftIssue = { lineNo: number; why: DraftIssueWhy };
export type DraftOptions = {
  title: string; summary?: string; authorLabel?: string; source?: FlowSource; planText?: string | null;
  /** Keep the dates of '내일' / '다음 주 화요일' lines (a folder memo paste, for oneself); a Flow leaves them out by default. */
  keepTodayDates?: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const fixedDate = (d: ReadDay) => (d.year !== null ? `${d.year}-` : '') + `${pad(d.month)}-${pad(d.day)}`;
/** A 마감 or a repeat's last day: days, or months and days by the same-day rule (FlowMonthOffset). */
const offsetOf = (g: ReadGap): FlowOffset => (g.months ? { months: g.months, days: g.days } : g.days);
/** A step's own day: days ('day') or the same day `months` months on ('monthday'); never both. */
const whenOf = (g: ReadGap): FlowWhen | null => (!g.months ? { unit: 'day', offset: g.days } : !g.days ? { unit: 'monthday', offset: g.months } : null);
const DAY_UNITS = new Set(['day', 'monthday', 'fixed']);
const aboutMinutes = (m: number) => `약 ${m < 60 ? `${m}분` : m % 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m / 60}시간`}`;

/**
 * Steps with no day of their own leave `when.unit` 'none' for the importer to place (rules it must follow, not checked here):
 * a 'B까지' line (Q5) and a period whose start the text did not give go on the import day with their 마감; a repeat without a
 * start starts on the import day (e2). A year-less calendar day is placed by rule '라' at import, from the draft itself: its
 * 묶음's milestone (else the first), before/after by the nearest step above (else below) tied to that milestone.
 */
export function planToFlowDraftV14(plan: ReadPlan, opts: DraftOptions): { draft: FlowDraftV14 | null; issues: DraftIssue[] } {
  const issues: DraftIssue[] = [];
  if (plan.asks.length) return { draft: null, issues: [{ lineNo: 0, why: 'limits' }] };
  const anchors: FlowAnchorDef[] = plan.milestones.map(m => ({
    key: m.key, label: m.name.slice(0, 100),
    ...(m.chain ? { base: { key: m.chain.parentKey, months: m.chain.gap.months, days: m.chain.gap.days } } : {}),
  }));
  const own = new Set(anchors.map(a => a.key));
  const sections: FlowSectionDef[] = plan.sections.map(s => ({
    key: s.key, label: s.name.slice(0, 100), anchorKey: s.milestoneKey && own.has(s.milestoneKey) ? s.milestoneKey : null,
  }));
  const steps = plan.steps.map(st => stepOf(st, own, why => issues.push({ lineNo: st.lineNo, why }), !!opts.keepTodayDates));
  const draft: FlowDraftV14 = {
    title: opts.title, summary: opts.summary ?? '', authorLabel: opts.authorLabel ?? '', source: opts.source ?? { kind: 'mine', label: '', url: '' },
    anchor: 'first', steps,
    ...(anchors.length ? { anchors } : {}), ...(sections.length ? { sections } : {}),
    ...(opts.planText ? { planText: opts.planText } : {}),
  };
  return { draft, issues };
}

function stepOf(st: ReadStep, own: ReadonlySet<string>, issue: (why: DraftIssueWhy) => void, keepTodayDates = false): FlowStepV14 {
  let anchorKey: string | undefined;
  /** One milestone per step: the first that a day, a 마감 or an end leans on. */
  const claim = (key: string): boolean => {
    if (!own.has(key)) { issue('folder-milestone'); return false; }
    if (anchorKey !== undefined && anchorKey !== key) { issue('two-milestones'); return false; }
    anchorKey = key;
    return true;
  };
  let title = st.title;
  /** A date that cannot be kept stays in the title, as written. */
  const lost = () => { title = st.text || st.title; };
  let when: FlowWhen = { unit: 'none', offset: 0 };
  let repeat: FlowStepV14['repeat'] = null;
  let goal: FlowStepV14['goal'] = null;
  const w = st.when;
  if (w.kind === 'relative') {
    // rules v2 'N주차 X요일': a Flow step holds days only, so the 요일 is put in as days from a Monday 시작 날 (PASTE-RULES 3절)
    const fw = whenOf(w.ref.weekday !== undefined ? { months: w.ref.gap.months, days: w.ref.gap.days + (w.ref.weekday + 6) % 7 } : w.ref.gap);
    if (!fw) { issue('months-and-days'); lost(); } else if (claim(w.ref.milestoneKey)) when = fw; else lost();
  } else if (w.kind === 'fixed' && st.fromToday && !keepTodayDates) { issue('from-today'); lost(); }
  else if (w.kind === 'fixed') when = { unit: 'fixed', offset: 0, date: fixedDate(w.day) };
  else if (w.kind === 'repeat') {
    const m = toTuRepeatRule(w.rule, null);
    if (!m.ok) { issue(m.why); lost(); }
    else {
      m.notes.forEach(issue);
      let untilOffset: FlowOffset | null = null, count: number | null = null;
      if (w.start?.kind === 'relative') {
        const fw = whenOf(w.start.ref.gap);
        if (!fw) issue('months-and-days'); else if (claim(w.start.ref.milestoneKey)) when = fw;
      } else if (w.start?.kind === 'fixed') when = { unit: 'fixed', offset: 0, date: fixedDate(w.start.day) };
      if (w.end && 'count' in w.end) count = w.end.count;
      else if (w.end?.point.kind === 'relative') {
        // a span from the plan text: always {months, days} (flow/types FlowOffset, 12/1 r5)
        if (claim(w.end.point.ref.milestoneKey)) untilOffset = { months: w.end.point.ref.gap.months, days: w.end.point.ref.gap.days };
      } else if (w.end?.point.kind === 'fixed') issue('repeat-end-date');
      repeat = { rule: m.rule, untilOffset, count };
      goal = m.goal;
    }
  } else if (w.kind === 'lunar') {
    const r = lunarRule(w.month, w.day, w.leap);
    if (r) repeat = { rule: r, untilOffset: null, count: null }; else { issue('out-of-range'); lost(); }
  }
  // 'today' (Q5), 'none', 'unreadable': no day of its own
  let dueOffset: FlowOffset | null = null, dueDate: string | undefined;
  if (st.due?.kind === 'relative') { if (claim(st.due.ref.milestoneKey)) dueOffset = offsetOf(st.due.ref.gap); }
  else if (st.due?.kind === 'fixed') dueDate = fixedDate(st.due.day);
  let time = st.time?.hhmm ?? null;
  if (time && !DAY_UNITS.has(when.unit) && !repeat) {
    issue('time-dropped'); time = null;
    // a task with no day cannot keep a time (do_time needs a day): the clock goes back into the title, as written, so the
    // saved task still says it ('05:30 기상', whose clock the reader moved out of the title; 12/11 Codex 2e)
    const raw = st.time!.raw;
    if (!title.includes(raw)) title = `${raw} ${title}`;
  }
  return {
    // rules v2 R7: no column for it, so the step's length is the description's first line ('약 30분', '약 1시간 30분')
    id: st.key, title: title.slice(0, 2000), description: [...(st.minutes ? [aboutMinutes(st.minutes)] : []), ...st.memo].join('\n').slice(0, 20000), completion: '', sourceUrl: '', caution: '',
    // rules v2 (R4·R5): a heading's list / 재료 lines are the step's small checks (as paste-v14 does with '> - ' lines)
    when, time, dueOffset, subchecks: (st.subtasks ?? []).map((title, i) => ({ id: `check-${st.key}-${i + 1}`, title: title.slice(0, 2000) })),
    repeat, ...(goal ? { goal } : {}),
    ...(anchorKey !== undefined ? { anchorKey } : {}), ...(st.sectionKey ? { sectionKey: st.sectionKey } : {}), ...(dueDate ? { dueDate } : {}),
  };
}
