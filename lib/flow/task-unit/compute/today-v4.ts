// Pure rules for the test-account-only "today-v4" preview screen.
import { addDays, isTuDate } from './dates';
import { periodStart, type PeriodUnit } from './workspace';
import type { TuTaskLine } from './today-window';
import type { TuJsonObject, TuTask } from '../model/types';

export const UI_PREVIEW_TODAY_V4 = 'today-v4';
/** The preview is on only when the account settings name it exactly. */
export function previewFromSettings(settings: TuJsonObject | null | undefined): boolean {
  return !!settings && settings.ui_preview === UI_PREVIEW_TODAY_V4;
}
const cacheKey = (owner: string) => 'flowme:tu:ui-preview:' + owner;
type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
/** The open response is the source of truth; this copy only serves offline starts and the migration pages. */
export function rememberPreview(storage: KeyStore | undefined, owner: string, on: boolean) {
  try { if (on) storage?.setItem(cacheKey(owner), UI_PREVIEW_TODAY_V4); else storage?.removeItem(cacheKey(owner)); } catch { /* Private mode keeps the default screen. */ }
}
export function rememberedPreview(storage: KeyStore | undefined, owner: string): boolean {
  try { return storage?.getItem(cacheKey(owner)) === UI_PREVIEW_TODAY_V4; } catch { return false; }
}

// ---------- list rows ----------
export type V4Row =
  | { kind: 'month'; key: string; month: string }
  | { kind: 'period'; key: string; unit: PeriodUnit; date: string }
  | { kind: 'day'; key: string; date: string; slim: boolean }
  | { kind: 'empty'; key: string; from: string; to: string; days: string[]; expanded: boolean };
export type V4Plan = {
  /** First day of the list. Earlier days are never shown. */
  start: string; end: string; today: string;
  dayHasContent: (date: string) => boolean;
  periodHasContent: (unit: PeriodUnit, date: string) => boolean;
  /** Days the person expanded from an empty run. */
  expanded: ReadonlySet<string>;
};
const PERIODS: readonly PeriodUnit[] = ['year', 'month', 'week'];
/**
 * One header row per day, from the start day on. Consecutive empty days collapse into one row,
 * a month divider appears where the month changes, and a period bucket comes just before its first day.
 * Buckets for periods that began before the start day follow the start day's block.
 */
export function planV4Rows(plan: V4Plan): V4Row[] {
  const rows: V4Row[] = [];
  let run: string[] = [];
  let month = '';
  const flush = () => {
    if (!run.length) return;
    const days = run;
    run = [];
    const expanded = days.some(d => plan.expanded.has(d));
    rows.push({ kind: 'empty', key: 'empty/' + days[0], from: days[0], to: days[days.length - 1], days, expanded });
    if (expanded) for (const date of days) rows.push({ kind: 'day', key: 'day/' + date, date, slim: true });
  };
  for (let date = plan.start; date <= plan.end; date = addDays(date, 1)) {
    const m = date.slice(0, 7);
    if (month && m !== month) { flush(); rows.push({ kind: 'month', key: 'month/' + m, month: m + '-01' }); }
    month = m;
    for (const unit of PERIODS) {
      if (periodStart(unit, date) === date && plan.periodHasContent(unit, date)) {
        flush(); rows.push({ kind: 'period', key: unit + '/' + date, unit, date });
      }
    }
    if (date === plan.today || date === plan.start || plan.dayHasContent(date)) {
      flush(); rows.push({ kind: 'day', key: 'day/' + date, date, slim: false });
    } else run.push(date);
    if (date === plan.start) {
      for (const unit of ['week', 'month', 'year'] as const) {
        const begin = periodStart(unit, date);
        if (begin < date && plan.periodHasContent(unit, begin)) rows.push({ kind: 'period', key: unit + '/' + begin, unit, date: begin });
      }
    }
  }
  flush();
  return rows;
}
/** "24–27" within a month, or one day number. */
export function emptyRunLabel(from: string, to: string) {
  const a = Number(from.slice(8)), b = Number(to.slice(8));
  return from === to ? String(a) : a + '–' + b;
}
/** "· 23~29일" for a week, "· 12월" for a month. */
export function periodRangeLabel(unit: PeriodUnit, date: string) {
  if (unit === 'week') {
    const end = addDays(date, 6);
    return Number(date.slice(8)) + '~' + (end.slice(0, 7) === date.slice(0, 7) ? Number(end.slice(8)) + '일' : Number(end.slice(5, 7)) + '월 ' + Number(end.slice(8)) + '일');
  }
  if (unit === 'month') return Number(date.slice(5, 7)) + '월';
  return date.slice(0, 4) + '년';
}

// ---------- done folding ----------
export const DONE_FOLD_MIN = 3;
/** Root lines with their descendants, split by the root's status. Order is kept. */
export function splitDoneLines(lines: readonly TuTaskLine[]) {
  const open: TuTaskLine[] = [], done: TuTaskLine[] = [];
  let target = open;
  for (const line of lines) {
    if (!line.depth) target = line.task.status === 'done' ? done : open;
    target.push(line);
  }
  return { open, done };
}
export function doneRootCount(groups: readonly (readonly TuTaskLine[])[]) {
  let n = 0;
  for (const lines of groups) for (const line of lines) if (!line.depth && line.task.status === 'done') n++;
  return n;
}
/** A day folds its done tasks into one row only from three done tasks on. */
export function shouldFoldDone(groups: readonly (readonly TuTaskLine[])[]) {
  return doneRootCount(groups) >= DONE_FOLD_MIN;
}

// ---------- similar titles ----------
const ENDINGS = ['하기로', '하기', '하자', '할것', '해야함', '하는것', '해보기'];
const PARTICLES = ['에서', '으로', '로', '을', '를', '은', '는', '이', '가', '에', '와', '과', '의', '도'];
function plain(text: string) { return text.normalize('NFC').toLowerCase(); }
function stripEnding(word: string) {
  for (const end of ENDINGS) if (word.length > end.length + 1 && word.endsWith(end)) return word.slice(0, -end.length);
  return word;
}
function stripParticle(word: string) {
  for (const p of PARTICLES) if (word.length > p.length + 1 && word.endsWith(p)) return word.slice(0, -p.length);
  return word;
}
const letters = (text: string) => plain(text).replace(/[^\p{L}\p{N}]+/gu, '');
/** Spaces and punctuation removed, then a common ending such as 하기 or 하기로. */
export function titleKey(title: string) { return stripEnding(letters(title)); }
function tokens(title: string) {
  return plain(title).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => stripParticle(stripEnding(w))).filter(w => w.length >= 2);
}
/**
 * Conservative: the same text once spaces and a common ending are removed, or every word (two or more)
 * of the shorter title appears in the longer one and covers at least half of it.
 */
export function isSimilarTitle(a: string, b: string): boolean {
  const ka = titleKey(a), kb = titleKey(b);
  if (ka.length < 2 || kb.length < 2) return false;
  if (ka === kb) return true;
  const [short, long] = ka.length <= kb.length ? [a, kb] : [b, ka];
  const words = tokens(short);
  if (words.length < 2) return false;
  const covered = words.reduce((n, w) => n + w.length, 0);
  return covered * 2 >= long.length && words.every(w => long.includes(w));
}
type SimilarRow = Pick<TuTask, 'id' | 'title' | 'folder_id' | 'parent_id' | 'status' | 'deleted_at' | 'do_date' | 'do_unit'>;
/** Another open task in the same folder with a near-identical title. Display only. */
export function similarOpenTask(target: SimilarRow, rows: readonly SimilarRow[]): SimilarRow | null {
  if (!target.title.trim()) return null;
  let best: SimilarRow | null = null;
  for (const row of rows) {
    if (row.id === target.id || row.parent_id || row.deleted_at || row.status !== 'open' || row.folder_id !== target.folder_id) continue;
    if (!isSimilarTitle(target.title, row.title)) continue;
    if (!best || (row.do_date ?? '9999') < (best.do_date ?? '9999')) best = row;
  }
  return best;
}

// ---------- 확인할 것 context ----------
type LedgerLike = { doc_id: string; line_index: number; kind: string; dest_id: string | null; raw: string };
type DocumentLike = { id: string; lines: { text: string }[] };
const indent = (text: string) => /^ */.exec(text)![0].length;
const DATE_HEADER = /^\[(\d{4}-\d{2}-\d{2})\]$/;
export function dateFromHeader(raw: string): string | null {
  const m = DATE_HEADER.exec(raw.trim());
  return m && isTuDate(m[1]) ? m[1] : null;
}
/** A checkbox list line such as "- [ ] 장보기". Property, memo and header lines are not tasks. */
export function isTaskLine(raw: string) { return /^\s*[-*+]\s+\[[ xX]\]\s*\S/.test(raw); }
/** The task text of a line: list mark and checkbox removed. */
export function lineTitle(raw: string) {
  return raw.replace(/^\s*(?:[-*+]\s+)?(?:\[[ xX]\]\s*)?/, '').trim();
}
/**
 * The date and folder a legacy line belonged to, from the document's preceding date header and the nearest
 * enclosing folder line, plus two lines above and below.
 */
export function archiveLineContext(doc: DocumentLike | undefined, ledger: readonly LedgerLike[], folders: readonly { id: string; title: string }[],
  lineIndex: number, raw: string, around = 2) {
  const lines = doc?.lines ?? [];
  const rows = new Map(ledger.filter(r => r.doc_id === doc?.id).map(r => [r.line_index, r]));
  let date: string | null = null, folder: string | null = null;
  // A broken date header belongs to no earlier day.
  const ownHeader = /^\s*\[.*\]\s*$/.test(lines[lineIndex]?.text ?? raw);
  const own = indent(lines[lineIndex]?.text ?? raw);
  let level = own;
  for (let i = lineIndex - 1; i >= 0 && doc && !ownHeader; i--) {
    const text = lines[i]?.text ?? '';
    const header = dateFromHeader(text);
    const row = rows.get(i);
    if (header !== null || row?.kind === 'date-header') { date = header; break; }
    if (!text.trim()) continue;
    const depth = indent(text);
    if (depth >= level) continue;
    level = depth;
    if (!folder && (row?.kind === 'folder-line' || row?.kind === 'folder-name-line') && row.dest_id)
      folder = folders.find(f => f.id === row.dest_id)?.title ?? null;
  }
  const valid = doc && lines[lineIndex] !== undefined;
  const before = valid ? lines.slice(Math.max(0, lineIndex - around), lineIndex).map(l => l.text) : [];
  const after = valid ? lines.slice(lineIndex + 1, lineIndex + 1 + around).map(l => l.text) : [];
  return { date, folder, before, after, title: lineTitle(raw) };
}
type ExistingRow = Pick<TuTask, 'id' | 'title' | 'status' | 'deleted_at' | 'do_date' | 'do_unit'>;
const sameText = (a: string, b: string) => plain(a).replace(/\s+/g, ' ').trim() === plain(b).replace(/\s+/g, ' ').trim();
/** A task in the new screen with the same title, on the same day when the line's day is known. */
export function existingTask<T extends ExistingRow>(rows: readonly T[], title: string, date: string | null): T | null {
  if (!title) return null;
  return rows.find(row => !row.deleted_at && sameText(row.title, title) && (!date || row.do_date === date)) ?? null;
}
export type ReviewRecommendation = { kind: 'keep' } | { kind: 'day'; day: string } | null;
/**
 * Keep the old line when the task already exists. Otherwise only a checkbox task line with a known day is put on that day;
 * anything else has no recommendation and waits for the person.
 */
export function recommendReview(exists: boolean, date: string | null, taskLine: boolean): ReviewRecommendation {
  if (exists) return { kind: 'keep' };
  if (date && taskLine) return { kind: 'day', day: date };
  return null;
}
