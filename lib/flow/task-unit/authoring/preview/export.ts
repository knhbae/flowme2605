/**
 * 계획 만들기 v7.5: the four "다른 곳에 쓰기" shapes (캘린더 · 표 · 메모 · 노션) and the files they make (.ics, .csv,
 * memo text, Notion markdown). Pure; reads a PreviewModel, no DOM and no clock (the .ics stamp is passed in).
 *
 * Ported from the v7.5 mockup (flow-authoring-v7.html: renderCalendarPreviewHtml, openCalPeriodDropdown,
 * visibleTableColsForModel, renderTablePreviewHtml, buildMemoText, renderMemoPreviewHtml, buildNotionMarkdown,
 * renderNotionPreviewHtml, icsEscape … buildIcs, csvCell, buildCsv) with the v7.4 table/memo changes. The drawing lives in
 * components/flow/task-unit/authoring/preview/ExternalShapes.tsx.
 */
import { addDays, daysBetween, isoWeekday, shortDate, shortDateWeekday, weekdayName } from '../plan-dates';
import { clockText, mondayOf, periodAgendaText, rangeText, type PreviewItem, type PreviewModel } from './model';

// --- shared ----------------------------------------------------------------------------------------------------------

const UNTITLED = '제목 없는 계획';

function planTitle(model: PreviewModel): string {
  return model.title.trim() || UNTITLED;
}

/** "입학식 날짜: 2027-03-02 (화)" · "매년 달력" · "순서만 있는 계획" (mockup buildPlanMetaSummary). */
export function planMetaSummary(model: PreviewModel): string {
  if (model.kind === 'calendar') return '매년 달력';
  if (model.kind === 'none') return '순서만 있는 계획';
  const label = model.anchorLabel || '기준 날';
  if (!model.anchorDate) return label;
  return label + ': ' + model.anchorDate + ' (' + weekdayName(isoWeekday(model.anchorDate)) + ')';
}

const timeLabel = (it: PreviewItem) => it.time?.label ?? '';
const isTimed = (it: PreviewItem) => !!(it.time && !it.time.allDay && it.time.startMin !== null);

export type DetailLine = { kind: 'field' | 'warn' | 'check'; label: string; text: string };

/** A task's detail lines (준비물, 장소, 메모 …) in one fixed order; 시각 and 반복 are already in the date words. */
export function detailLines(it: PreviewItem): DetailLine[] {
  const out: DetailLine[] = [];
  const field = (label: string, text: string) => { if (text.trim()) out.push({ kind: 'field', label, text }); };
  field('장소', it.place);
  field('준비물', it.prep);
  field('비용', it.cost);
  field('목표', it.goalText ?? '');
  field('걸리는 시간', it.duration);
  field('마감', it.due);
  for (const a of it.alarms) field('알림', a);
  for (const c of it.cautions) out.push({ kind: 'warn', label: '주의', text: c });
  for (const c of it.checks) out.push({ kind: 'check', label: '확인', text: c });
  for (const n of it.notes) field('메모', n);
  return out;
}

/** Every phase's tasks share one date (and the phase has a name and more than one task): that date, else ''. */
function sharedDate(title: string, items: readonly PreviewItem[]): string {
  if (!title || items.length < 2) return '';
  const first = items[0].dateText.trim();
  return first && items.every((it) => it.dateText.trim() === first) ? first : '';
}

/** The date of a point occurrence in an agenda: "3월 2일" for a 매년 plan, else "12/2(수)". */
function pointDateText(date: string, model: PreviewModel): string {
  return model.kind === 'calendar' ? Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8, 10)) + '일' : shortDateWeekday(date);
}

/** "2시간 30분" → 150 (mockup parseDurationToMin). */
export function durationMinutes(value: string): number | null {
  let total = 0, found = false;
  const h = /(\d+)\s*시간/.exec(value);
  if (h) { total += Number(h[1]) * 60; found = true; }
  const m = /(\d+)\s*분/.exec(value);
  if (m) { total += Number(m[1]); found = true; }
  return found && total > 0 ? total : null;
}

function timedSpan(it: PreviewItem): { start: number; end: number } | null {
  if (!isTimed(it)) return null;
  const start = it.time!.startMin!;
  // An end earlier than the start is the next day (23:30~01:00 ends at 01:00 the next morning).
  const endMin = it.time!.endMin;
  const end = endMin !== null && endMin !== start ? (endMin > start ? endMin : endMin + 24 * 60) : start + (durationMinutes(it.duration) ?? 30);
  return { start, end };
}

// --- 캘린더 모양: month ----------------------------------------------------------------------------------------------

export type MonthKey = { y: number; m: number };
export type MonthOption = MonthKey & { key: string; label: string; sub: string; count: number };

const monthKey = (y: number, m: number) => y + '-' + String(m).padStart(2, '0');
const monthOf = (date: string): MonthKey => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)) });
const firstOfMonth = (y: number, m: number) => monthKey(y, m) + '-01';
function lastOfMonth(y: number, m: number): string {
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  return addDays(firstOfMonth(ny, nm), -1);
}
const stepMonth = ({ y, m }: MonthKey, by: number): MonthKey => {
  const n = y * 12 + (m - 1) + by;
  return { y: Math.floor(n / 12), m: (n % 12) + 1 };
};
const monthLabel = ({ y, m }: MonthKey) => y + '년 ' + m + '월';

/** A span on the calendar: a period task, or one week of a 매주 안에 task. */
type Span = { item: PreviewItem; start: string; end: string };
const periodSpans = (model: PreviewModel): Span[] => model.occurrences.filter((o) => o.period).map((o) => ({ item: o.item, start: o.date, end: o.end }));
const pointOccurrences = (model: PreviewModel) => model.occurrences.filter((o) => !o.period);

/** Entries between two days, both ends counted: point occurrences in it plus period tasks that overlap it. */
function countBetween(model: PreviewModel, from: string, to: string): number {
  let n = 0;
  for (const o of pointOccurrences(model)) if (o.date >= from && o.date <= to) n++;
  for (const sp of periodSpans(model)) if (sp.start <= to && sp.end >= from) n++;
  return n;
}

/** The month the calendar opens on: the first entry's month, or today's. */
export function defaultMonth(model: PreviewModel): MonthKey {
  return monthOf(model.occurrences.length ? model.occurrences[0].date : model.today);
}

/**
 * The month picker's list (mockup openCalPeriodDropdown): every month from the first entry to the last (at most 18),
 * each with "일정 N건" or "일정 없음"; with only one month, the months before and after are offered too.
 */
export function calendarMonths(model: PreviewModel, current: MonthKey = defaultMonth(model)): MonthOption[] {
  let min = current, max = current;
  const cmp = (a: MonthKey, b: MonthKey) => (a.y - b.y) * 12 + (a.m - b.m);
  const widen = (d: string) => {
    const k = monthOf(d);
    if (cmp(k, min) < 0) min = k;
    if (cmp(k, max) > 0) max = k;
  };
  for (const o of model.occurrences) { widen(o.date); widen(o.end); }
  const out: MonthOption[] = [];
  for (let k = min, i = 0; i < 18; i++, k = stepMonth(k, 1)) {
    const count = countBetween(model, firstOfMonth(k.y, k.m), lastOfMonth(k.y, k.m));
    out.push({ ...k, key: monthKey(k.y, k.m), label: monthLabel(k), sub: count ? '일정 ' + count + '건' : '일정 없음', count });
    if (cmp(k, max) === 0) break;
  }
  if (out.length <= 1) {
    const prev = stepMonth(current, -1), next = stepMonth(current, 1);
    out.unshift({ ...prev, key: monthKey(prev.y, prev.m), label: monthLabel(prev), sub: '이전 달', count: countBetween(model, firstOfMonth(prev.y, prev.m), lastOfMonth(prev.y, prev.m)) });
    out.push({ ...next, key: monthKey(next.y, next.m), label: monthLabel(next), sub: '다음 달', count: countBetween(model, firstOfMonth(next.y, next.m), lastOfMonth(next.y, next.m)) });
  }
  return out;
}

export type AgendaEntry = { id: string; period: boolean; meta: string; title: string };

export type MonthCell = {
  date: string;
  day: number;
  inMonth: boolean;
  /** Point entries that day: 1–3 draw dots, more draw "N개". */
  points: number;
  /** A period task covers this day: a band at the bottom, open on the sides it continues to. */
  band: { start: boolean; end: boolean } | null;
  has: boolean;
  /** Screen-reader words for the cell: "12월 2일, 일정 2건". */
  label: string;
};

export type MonthGrid = {
  title: string;
  countText: string;
  weekdays: string[];
  cells: MonthCell[];
  agenda: AgendaEntry[];
  moreText: string;
  emptyText: string;
};

const AGENDA_MAX = 12;

function agendaOf(model: PreviewModel, periods: Span[], points: { date: string; item: PreviewItem }[], sort: boolean): Pick<MonthGrid, 'agenda' | 'moreText'> {
  const all: (AgendaEntry & { at: string })[] = [
    ...periods.map((sp) => ({ id: sp.item.id + ':p:' + sp.start, period: true, meta: periodAgendaText(sp.item, model, sp), title: sp.item.title, at: sp.start })),
    ...points.map((o) => ({ id: o.item.id + ':' + o.date, period: false, meta: pointDateText(o.date, model) + ' · ' + (timeLabel(o.item) || '하루 종일'), title: o.item.title, at: o.date })),
  ];
  if (sort) all.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return {
    agenda: all.slice(0, AGENDA_MAX).map(({ at: _at, ...e }) => e),
    moreText: all.length > AGENDA_MAX ? '외 ' + (all.length - AGENDA_MAX) + '건이 더 있어요.' : '',
  };
}

/**
 * One month, Monday first (mockup renderCalendarPreviewHtml, month view). The agenda lists the month's entries, or only
 * the picked day's when `selected` is a day with entries.
 */
export function monthGrid(model: PreviewModel, month: MonthKey = defaultMonth(model), selected: string | null = null): MonthGrid {
  const first = firstOfMonth(month.y, month.m), last = lastOfMonth(month.y, month.m);
  const gridStart = mondayOf(first);
  const total = Math.ceil((daysBetween(gridStart, last) + 1) / 7) * 7;
  const byDay = new Map<string, { date: string; item: PreviewItem }[]>();
  for (const o of pointOccurrences(model)) {
    const list = byDay.get(o.date) ?? [];
    list.push(o);
    byDay.set(o.date, list);
  }
  const periods = periodSpans(model).filter((sp) => sp.start <= last && sp.end >= first);

  const cells: MonthCell[] = [];
  for (let i = 0; i < total; i++) {
    const date = addDays(gridStart, i);
    const col = i % 7;
    const points = (byDay.get(date) ?? []).length;
    const covering = periods.filter((sp) => date >= sp.start && date <= sp.end);
    const band = covering.length
      ? { start: col === 0 || covering.some((sp) => sp.start === date), end: col === 6 || covering.some((sp) => sp.end === date) }
      : null;
    const n = points + covering.length;
    cells.push({
      date, day: Number(date.slice(8, 10)), inMonth: date >= first && date <= last, points, band, has: n > 0,
      label: Number(date.slice(5, 7)) + '월 ' + Number(date.slice(8, 10)) + '일' + (n ? ', 일정 ' + n + '건' : ''),
    });
  }

  const monthPoints = pointOccurrences(model).filter((o) => o.date >= first && o.date <= last);
  let agenda: Pick<MonthGrid, 'agenda' | 'moreText'> | null = null;
  if (selected) {
    const dayPoints = byDay.get(selected) ?? [];
    const dayPeriods = periods.filter((sp) => selected >= sp.start && selected <= sp.end);
    if (dayPoints.length || dayPeriods.length) agenda = agendaOf(model, dayPeriods, dayPoints, false);
  }
  agenda = agenda ?? agendaOf(model, periods, monthPoints, true);

  return {
    title: monthLabel(month),
    countText: '이 달 일정 ' + (monthPoints.length + periods.length) + '건',
    weekdays: ['월', '화', '수', '목', '금', '토', '일'],
    cells,
    ...agenda,
    emptyText: '이 기간에는 일정이 없어요. 위 버튼으로 다른 달을 볼 수 있어요.',
  };
}

export const TENTATIVE_NOTE = '날짜가 없는 계획이에요. 오늘부터 하루씩 임시로 배치했고, 캘린더 파일(.ics)도 이 날짜로 만들어 드려요.';
export const CALENDAR_EMPTY = '표시할 일정이 없어요.';

// --- 캘린더 모양: week timetable --------------------------------------------------------------------------------------

export type WeekOption = { key: string; label: string; sub: string };

const weekRangeLabel = (monday: string) => {
  const sunday = addDays(monday, 6);
  return shortDateWeekday(monday) + '~' + shortDateWeekday(sunday);
};

/** The week the timetable opens on: the first timed entry's week, else the first entry's, else this week. */
export function defaultWeek(model: PreviewModel): string {
  const timed = model.occurrences.find((o) => isTimed(o.item));
  return mondayOf(timed?.date ?? model.occurrences[0]?.date ?? model.today);
}

/** The week picker's list (at most 24 weeks), like the month list. */
export function calendarWeeks(model: PreviewModel, current: string = defaultWeek(model)): WeekOption[] {
  let min = current, max = current;
  for (const o of model.occurrences) {
    if (o.date < min) min = o.date;
    if (o.date > max) max = o.date;
    if (o.end > max) max = o.end;
  }
  const end = mondayOf(max);
  const out: WeekOption[] = [];
  for (let w = mondayOf(min), i = 0; i < 24 && w <= end; i++, w = addDays(w, 7)) {
    const count = countBetween(model, w, addDays(w, 6));
    out.push({ key: w, label: weekRangeLabel(w), sub: count ? '일정 ' + count + '건' : '일정 없음' });
  }
  if (out.length <= 1) {
    const prev = addDays(current, -7), next = addDays(current, 7);
    out.unshift({ key: prev, label: weekRangeLabel(prev), sub: '이전 주' });
    out.push({ key: next, label: weekRangeLabel(next), sub: '다음 주' });
  }
  return out;
}

export type WeekBar = { id: string; title: string; time: string; topRem: number; heightRem: number; showTime: boolean };

export type WeekGrid = {
  title: string;
  countText: string;
  periodLabel: string;
  /** "12/2~12/8 사이 할 일 (12/2~12/8)" pills for the 이번 주 안에 band. */
  periods: string[];
  days: { date: string; label: string; has: boolean }[];
  /** Per day, at most three all-day titles plus "+N건". */
  allDay: string[][] | null;
  hours: { label: string; topRem: number }[];
  trackRem: number;
  bars: WeekBar[][];
  agenda: AgendaEntry[];
  moreText: string;
  emptyText: string;
};

/** One hour of the timetable in rem, so the bars grow with the text size. */
export const HOUR_REM = 2.5;

/** The week timetable (mockup renderCalendarPreviewHtml, week view). */
export function weekGrid(model: PreviewModel, monday: string = defaultWeek(model)): WeekGrid {
  const sunday = addDays(monday, 6);
  const periods = periodSpans(model).filter((sp) => sp.start <= sunday && sp.end >= monday);
  const points = pointOccurrences(model).filter((o) => o.date >= monday && o.date <= sunday);
  const days: WeekGrid['days'] = [];
  const allDay: string[][] = [];
  const timed: { o: (typeof points)[number]; start: number; end: number }[][] = [];
  let minM = 24 * 60, maxM = 0, any = false;
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    const list = points.filter((o) => o.date === date);
    const ad: string[] = [];
    const tm: (typeof timed)[number] = [];
    for (const o of list) {
      const whole = timedSpan(o.item), span = whole && { start: whole.start, end: Math.min(whole.end, 24 * 60) }; // past midnight: cut at 24:00 on this grid
      if (span) {
        any = true;
        minM = Math.min(minM, span.start);
        maxM = Math.max(maxM, span.end);
        tm.push({ o, ...span });
      } else ad.push(o.item.title);
    }
    days.push({ date, label: weekdayName(isoWeekday(date)) + ' ' + shortDate(date), has: list.length > 0 });
    allDay.push(ad.length > 3 ? [...ad.slice(0, 3), '+' + (ad.length - 3) + '건'] : ad);
    timed.push(tm);
  }
  const minH = any ? Math.max(0, Math.floor(minM / 60) - 1) : 9;
  let maxH = any ? Math.min(24, Math.ceil(maxM / 60) + 1) : 13;
  if (maxH - minH < 4) maxH = Math.min(24, minH + 4);
  const hours: WeekGrid['hours'] = [];
  for (let h = minH; h <= maxH; h++) hours.push({ label: String(h).padStart(2, '0') + ':00', topRem: (h - minH) * HOUR_REM });
  const bars = timed.map((list) => list.map(({ o, start, end }) => {
    const heightRem = Math.max(1.5, ((end - start) / 60) * HOUR_REM);
    return {
      id: o.item.id + ':' + o.date, title: o.item.title, time: timeLabel(o.item) || clockText(start),
      topRem: ((start - minH * 60) / 60) * HOUR_REM, heightRem, showTime: heightRem >= 2.375,
    };
  }));
  return {
    title: weekRangeLabel(monday),
    countText: '이 주 일정 ' + (points.length + periods.length) + '건',
    periodLabel: '이번 주 안에',
    periods: periods.map((sp) => sp.item.title + ' (' + rangeText(sp.start, sp.end, model.kind) + ')'),
    days,
    allDay: allDay.some((l) => l.length) ? allDay : null,
    hours,
    trackRem: (maxH - minH) * HOUR_REM,
    bars,
    ...agendaOf(model, periods, points, false),
    emptyText: '이 기간에는 일정이 없어요. 위 버튼으로 다른 주를 볼 수 있어요.',
  };
}

// --- 표 모양 ---------------------------------------------------------------------------------------------------------

export type TableColKey = 'phase' | 'title' | 'date' | 'time' | 'goal' | 'place' | 'prep' | 'cost' | 'memo';

export const TABLE_COLS: readonly { key: TableColKey; label: string }[] = [
  { key: 'phase', label: '단계' }, { key: 'title', label: '할 일' }, { key: 'date', label: '날짜' }, { key: 'time', label: '시각' },
  { key: 'goal', label: '목표' }, { key: 'place', label: '장소' }, { key: 'prep', label: '준비물' }, { key: 'cost', label: '비용' }, { key: 'memo', label: '메모' },
];

/** A task's cell text for a column; `file` uses the table file's ISO dates. */
function cellOf(it: PreviewItem, key: TableColKey, file: boolean): string {
  switch (key) {
    case 'phase': return it.phaseTitle;
    case 'title': return it.title;
    case 'date': return file ? it.dateCsv : it.dateText;
    case 'time': return timeLabel(it);
    case 'goal': return it.goalText ?? '';
    case 'place': return it.place;
    case 'prep': return it.prep;
    case 'cost': return it.cost;
    case 'memo': return it.memo;
  }
}

/** Columns with something in them (할 일 always), for the table file (mockup visibleTableColsForModel). */
export function visibleTableCols(model: PreviewModel): { key: TableColKey; label: string }[] {
  return TABLE_COLS.filter((c) => c.key === 'title' || model.items.some((it) => cellOf(it, c.key, true).trim()));
}

export type TableCell = { key: TableColKey; text: string; wideOnly: boolean; sameAsPhase: boolean; ariaLabel: string | null };
export type TableModel = {
  columns: { key: TableColKey; label: string; wideOnly: boolean }[];
  groups: { title: string; sharedDate: string; rows: { id: string; cells: TableCell[] }[] }[];
  hint: string;
  empty: string | null;
};

/**
 * The table preview (v7.4): a phase is a heading row; a phone shows only 할 일 | 날짜, 640px and wider also the
 * non-empty columns among 시각 · 장소 · 준비물 · 비용 · 메모; a date every task of a phase shares sits once on the phase row.
 */
export function tableModel(model: PreviewModel): TableModel {
  if (!model.items.length) return { columns: [], groups: [], hint: '', empty: '표로 볼 할 일이 없어요.' };
  const columns: TableModel['columns'] = [];
  for (const c of TABLE_COLS) {
    if (c.key === 'phase') continue;
    if (c.key === 'title' || c.key === 'date') columns.push({ key: c.key, label: c.label, wideOnly: false });
    else if (model.items.some((it) => cellOf(it, c.key, false).trim())) columns.push({ key: c.key, label: c.label, wideOnly: true });
  }
  const groups = model.byPhase.map((g) => {
    const title = g.items[0]?.phaseTitle ?? g.title;
    const shared = sharedDate(title, g.items);
    return {
      title, sharedDate: shared,
      rows: g.items.map((it) => ({
        id: it.id,
        cells: columns.map((c): TableCell => {
          const v = cellOf(it, c.key, false);
          if (c.key === 'date' && shared) return { key: c.key, text: '', wideOnly: false, sameAsPhase: true, ariaLabel: v };
          return { key: c.key, text: c.key === 'date' && !v ? '—' : v, wideOnly: c.wideOnly, sameAsPhase: false, ariaLabel: null };
        }),
      })),
    };
  });
  const extra = columns.some((c) => c.wideOnly);
  return { columns, groups, hint: '총 ' + model.items.length + '개 할 일' + (extra ? ' · 넓은 화면이나 표 파일(.csv)에는 모든 열이 나와요.' : '.'), empty: null };
}

const CSV_HEAD_RISK = /^[=+\-@\t\r]/;

/** One CSV cell; a value that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvCell(value: string): string {
  let s = value ?? '';
  if (CSV_HEAD_RISK.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** The table file: UTF-8 BOM, CRLF, a header of the non-empty columns (단계 included), one row per task. */
export function buildCsv(model: PreviewModel): string {
  const cols = visibleTableCols(model);
  const rows = [cols.map((c) => csvCell(c.label)).join(',')];
  for (const it of model.items) rows.push(cols.map((c) => csvCell(cellOf(it, c.key, true))).join(','));
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

// --- 메모 모양 -------------------------------------------------------------------------------------------------------

const memoPrefix = (dateText: string, time: string) => {
  const parts = [dateText, time].filter(Boolean);
  return parts.length ? parts.join(' ') + ' ' : '';
};

/** The memo text that is copied: title and date line, phases, tasks, and every detail line (mockup buildMemoText). */
export function buildMemoText(model: PreviewModel): string {
  const title = planTitle(model);
  const lines = [model.kind === 'date' || model.kind === 'repeat' ? '[' + title + '] (' + planMetaSummary(model) + ')' : '[' + title + ']'];
  for (const g of model.byPhase) {
    lines.push('');
    const phase = g.items[0]?.phaseTitle ?? g.title;
    if (phase) lines.push('■ ' + phase);
    for (const it of g.items) {
      lines.push('☐ ' + memoPrefix(it.dateText, timeLabel(it)) + it.title);
      for (const d of detailLines(it)) lines.push('  · ' + d.label + ': ' + d.text);
    }
  }
  return lines.join('\n');
}

export type MemoLine = { kind: 'head' | 'task' | 'gap' | 'note'; text: string };

/**
 * The memo preview (v7.4): task lines only (the title and date are right above it), a shared date once on the phase
 * line, detail lines folded into the closing note.
 */
export function memoPreview(model: PreviewModel): MemoLine[] {
  const out: MemoLine[] = [];
  let details = 0;
  model.byPhase.forEach((g, gi) => {
    const phase = g.items[0]?.phaseTitle ?? g.title;
    const shared = sharedDate(phase, g.items);
    if (gi > 0) out.push({ kind: 'gap', text: '' });
    if (phase) out.push({ kind: 'head', text: '■ ' + phase + (shared ? ' · ' + shared : '') });
    for (const it of g.items) {
      out.push({ kind: 'task', text: '☐ ' + memoPrefix(shared ? '' : it.dateText, timeLabel(it)) + it.title });
      details += detailLines(it).length;
    }
  });
  if (details) {
    out.push({ kind: 'gap', text: '' });
    out.push({ kind: 'note', text: '복사한 글에는 준비물·메모 ' + details + '줄과 제목·날짜도 들어가요.' });
  }
  return out;
}

// --- 노션 모양 -------------------------------------------------------------------------------------------------------

/** "# 제목", "> 기준 날", "## 단계", "- [ ] 할 일", indented detail lines (mockup buildNotionMarkdown). */
export function buildNotionMarkdown(model: PreviewModel): string {
  const lines = ['# ' + planTitle(model), '> ' + planMetaSummary(model)];
  for (const g of model.byPhase) {
    lines.push('');
    const phase = g.items[0]?.phaseTitle ?? g.title;
    if (phase) lines.push('## ' + phase);
    for (const it of g.items) {
      lines.push('- [ ] ' + memoPrefix(it.dateText, timeLabel(it)) + it.title);
      for (const d of detailLines(it)) lines.push(d.kind === 'check' ? '  - [ ] ' + d.text : '  - ' + d.label + ': ' + d.text);
    }
  }
  return lines.join('\n');
}

export type NotionPreview = {
  title: string;
  meta: string;
  groups: { title: string; items: { id: string; badge: string; title: string; subs: DetailLine[] }[] }[];
  empty: string | null;
};

export function notionPreview(model: PreviewModel): NotionPreview {
  return {
    title: planTitle(model),
    meta: planMetaSummary(model),
    empty: model.items.length ? null : '표시할 할 일이 없어요.',
    groups: model.byPhase.map((g) => ({
      title: g.items[0]?.phaseTitle ?? g.title,
      items: g.items.map((it) => ({
        id: it.id,
        badge: it.dateText ? it.dateText + (timeLabel(it) ? ' · ' + timeLabel(it) : '') : timeLabel(it),
        title: it.title,
        subs: detailLines(it),
      })),
    })),
  };
}

// --- .ics ------------------------------------------------------------------------------------------------------------

export function icsEscape(value: string): string {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

const utf8Len = (cp: number) => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4);

/** RFC 5545 3.1: lines longer than 75 octets continue on the next line after a space; never splits a character. */
export function icsFold(line: string): string {
  const parts: string[] = [];
  let cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const n = utf8Len(ch.codePointAt(0)!);
    if (bytes + n > limit) {
      parts.push(cur);
      cur = '';
      bytes = 0;
      limit = 74;
    }
    cur += ch;
    bytes += n;
  }
  parts.push(cur);
  return parts.join('\r\n ');
}

const icsDate = (iso: string) => iso.replace(/-/g, '');
function icsDateTime(iso: string, min: number): string {
  let date = iso, m = min;
  if (m >= 24 * 60) { date = addDays(iso, Math.floor(m / (24 * 60))); m %= 24 * 60; }
  return icsDate(date) + 'T' + String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0') + '00';
}

/** "2026-11-24T00:08:12.345Z" (or a Date-parsable string, or already "20261124T000812Z") → "20261124T000812Z". */
function icsStamp(stampUtc: string): string {
  if (/^\d{8}T\d{6}Z$/.test(stampUtc)) return stampUtc;
  const d = new Date(stampUtc);
  if (!Number.isFinite(d.getTime())) return '19700101T000000Z';
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** "10분 전" → -PT10M, "하루 전" → -P1D, "정시" → PT0S (mockup parseAlarmTrigger). */
export function alarmTrigger(value: string): string | null {
  const s = value.trim();
  if (!s) return null;
  if (/정시/.test(s)) return 'PT0S';
  if (/하루\s*전/.test(s)) return '-P1D';
  let m: RegExpExecArray | null;
  if ((m = /(\d+)\s*분\s*전/.exec(s))) return '-PT' + Number(m[1]) + 'M';
  if ((m = /(\d+)\s*시간\s*전/.exec(s))) return '-PT' + Number(m[1]) + 'H';
  if ((m = /(\d+)\s*일\s*전/.exec(s))) return '-P' + Number(m[1]) + 'D';
  return '-PT10M';
}

/** A short stable hash (FNV-1a) so two plans with the same task ids do not overwrite each other in a calendar. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

/**
 * The calendar file (RFC 5545, Asia/Seoul): one VEVENT per task on its first day (a repeat carries its RRULE), timed
 * tasks with TZID, all-day ones as DATE, a period task across its days. A plan in order only uses the days laid from
 * today, as the preview says. `stampUtc` is the DTSTAMP (passed in; no clock here).
 */
export function buildIcs(model: PreviewModel, stampUtc: string): string {
  const title = model.title.trim() || 'FlowMe 계획';
  const stamp = icsStamp(stampUtc);
  const planHash = hash(title);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FlowMe//Plan Authoring v7.5//KO', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'X-WR-CALNAME:' + icsEscape(title), 'X-WR-TIMEZONE:Asia/Seoul',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900',
    'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE',
  ];
  const firstDay = new Map<PreviewItem, string>();
  for (const o of model.occurrences) if (!firstDay.has(o.item)) firstDay.set(o.item, o.date);

  for (const it of model.items) {
    const start = it.period?.start ?? it.dates[0] ?? firstDay.get(it);
    if (!start) continue;
    lines.push('BEGIN:VEVENT');
    lines.push('UID:flowme-' + planHash + '-' + it.id.replace(/[^A-Za-z0-9-]/g, '') + '-' + icsDate(start) + '@flowme.local');
    lines.push('DTSTAMP:' + stamp);
    lines.push('SUMMARY:' + icsEscape(it.title));
    const span = timedSpan(it);
    if (span) {
      lines.push('DTSTART;TZID=Asia/Seoul:' + icsDateTime(start, span.start));
      lines.push('DTEND;TZID=Asia/Seoul:' + icsDateTime(start, span.end));
    } else {
      lines.push('DTSTART;VALUE=DATE:' + icsDate(start));
      lines.push('DTEND;VALUE=DATE:' + icsDate(addDays(it.period?.end ?? start, 1)));
    }
    if (it.rrule) lines.push('RRULE:' + it.rrule);
    if (it.phaseTitle) lines.push('CATEGORIES:' + icsEscape(it.phaseTitle));
    if (it.place) lines.push('LOCATION:' + icsEscape(it.place));
    const desc: string[] = [];
    if (it.period && it.dateText) desc.push('기간: ' + it.dateText);
    if (it.goalText) desc.push('목표: ' + it.goalText);
    if (it.prep) desc.push('준비물: ' + it.prep);
    if (it.cost) desc.push('비용: ' + it.cost);
    if (it.duration) desc.push('걸리는 시간: ' + it.duration);
    if (it.due) desc.push('마감: ' + it.due);
    for (const w of it.cautions) desc.push('주의: ' + w);
    for (const c of it.checks) desc.push('☐ ' + c);
    for (const n of it.notes) desc.push(n);
    if (desc.length) lines.push('DESCRIPTION:' + icsEscape(desc.join('\n')));
    for (const a of it.alarms) {
      const trigger = alarmTrigger(a);
      if (!trigger) continue;
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(it.title), 'TRIGGER:' + trigger, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
