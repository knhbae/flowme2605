// 자세히·옮기기 v1 (10, 같은 일 다른 이름): 찾기 finds the memo kinds and labels each result with its kind —
// 메모 (a task's or a repeat's own memo), 하루 메모 (a day's memo), 그날 메모 (a task's memo for one day), 이번만 메모 (one
// occurrence's memo), 기록 (a day's progress line, old ext notes included), 끝낼 때 한 줄 (the line and 수월·적당·힘듦 left
// when a task was finished), and 반복 (an occurrence whose title was changed for that day only). Pure; the sheet is
// SearchSheet (every account since next12). The texts are decomposed once per data change (buildMemoIndex), so a key
// press only scans them.
import { searchMatcher, searchRows, matchSearchText, searchNeedle, searchText, taskDailyTarget, type DailyTarget, type SearchHit, type SearchText } from '../../../../lib/flow/task-unit/compute/search';
import { mergeProgressNotes } from '../../../../lib/flow/task-unit/export/progress-notes';
import { occurrenceKey, type RecordNote, type TuDayMemo, type TuOccurrence, type TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuDayRecord, TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { lastOccurrence, nextOccurrence, repeatUnit, ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { repeatHistory } from '../../../../lib/flow/task-unit/repeat/projection';

export type MemoKind = 'memo' | 'day-memo' | 'record' | 'finish' | 'task-day-memo' | 'occ-memo' | 'renamed';
export const MEMO_KIND_LABEL: Record<MemoKind, string> = { memo: '메모', 'day-memo': '하루 메모', record: '기록', finish: '끝낼 때 한 줄',
  'task-day-memo': '그날 메모', 'occ-memo': '이번만 메모', renamed: '반복' };
export type LabeledHit = SearchHit & { kind?: MemoKind };

const SNIPPET = 80;
/** One line of a memo for a result (line breaks folded, long text cut). */
export function memoSnippet(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > SNIPPET ? one.slice(0, SNIPPET - 1) + '…' : one;
}
const monthDay = (day: string) => Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8, 10)) + '일';
const slash = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8, 10));
const DATED: ReadonlySet<MemoKind> = new Set(['record', 'task-day-memo', 'occ-memo', 'renamed']);
/** '메모 · 업체 견적 받기', '하루 메모 · 12월 1일', '기록 · 책 읽기 · 11/30', '그날 메모 · 책 읽기 · 11/30', '끝낼 때 한 줄 · 업체 견적 받기'. */
export function memoDetail(kind: MemoKind, owner: string, day?: string | null): string {
  if (kind === 'day-memo') return [MEMO_KIND_LABEL[kind], day ? monthDay(day) : owner].filter(Boolean).join(' · ');
  return [MEMO_KIND_LABEL[kind], owner, DATED.has(kind) && day ? slash(day) : ''].filter(Boolean).join(' · ');
}

/** The top task a sub-task's line sits under (its date and folder are the ones shown), or undefined when it is gone. */
function rootOf(task: TuTask, byId: ReadonlyMap<string, TuTask>): TuTask | undefined {
  let root: TuTask | undefined = task;
  const seen = new Set<string>();
  while (root?.parent_id && !root.deleted_at && !seen.has(root.id)) { seen.add(root.id); root = byId.get(root.parent_id); }
  return root && !root.deleted_at && !root.parent_id ? root : undefined;
}

export type MemoSearchData = {
  tasks: readonly TuTask[]; repeats: readonly TuRepeat[]; dayMemos: readonly TuDayMemo[]; notes: readonly RecordNote[];
  occurrences?: readonly TuOccurrence[]; dayRecords?: readonly TuDayRecord[];
};
type Entry = { text: SearchText; hit: LabeledHit };
/** The searchable memo texts with their ready results, built once per data change. */
export type MemoIndex = { readonly tasks: ReadonlyMap<string, TuTask>; readonly repeats: ReadonlyMap<string, TuRepeat>;
  readonly renamed: readonly Entry[]; readonly memos: readonly Entry[] };

export function buildMemoIndex(data: MemoSearchData): MemoIndex {
  const byId = new Map(data.tasks.map(t => [t.id, t]));
  const repeats = new Map(data.repeats.map(r => [r.id, r]));
  const renamed: Entry[] = [], memos: Entry[] = [], occMemos: Entry[] = [];
  const add = (list: Entry[], text: string, hit: LabeledHit) => list.push({ text: searchText(text), hit });
  const liveRepeat = (id: string) => { const r = repeats.get(id); return r && !r.deleted_at ? r : undefined; };
  const taskPlace = (task: TuTask | undefined) => {
    const root = task && !task.deleted_at ? rootOf(task, byId) : undefined;
    return task && root ? { task, root } : null;
  };
  // r1 FIX 2c & next14 #11: a result that belongs to a task (그날 메모 · 기록 · 끝낼 때 한 줄) goes to where the task row
  // lives now — an own-dated subtask's own day/period, else its top task's place (keeping task id & root folder), never to
  // the day the note was written (that day stays in the detail).
  const taskTarget = ({ task, root }: { task: TuTask; root: TuTask }): DailyTarget => taskDailyTarget(task, root);
  // 회차에서만 바꾼 제목: an occurrence keeps the series title in title_snapshot when it is finished, so only a different one counts.
  for (const occ of data.occurrences ?? []) {
    const repeat = liveRepeat(occ.repeat_id);
    if (!repeat || occ.deleted_at || occ.status === 'detached') continue;
    const target: DailyTarget = { kind: 'repeat', id: repeat.id, day: occ.day, unit: repeatUnit(repeat.rule), folderId: repeat.folder_id };
    const done = occ.status === 'done', skipped = occ.status === 'skipped';
    const title = occ.title_snapshot?.trim() ? occ.title_snapshot : '';
    if (title && title !== repeat.title) add(renamed, title, { target, kind: 'renamed', title,
      detail: [memoDetail('renamed', repeat.title, occ.day), done ? '끝낸 일' : skipped ? '안 하기로 한 일' : ''].filter(Boolean).join(' · '),
      finished: done, skipped });
    if (occ.memo?.trim()) add(occMemos, occ.memo, { target, kind: 'occ-memo', title: memoSnippet(occ.memo),
      detail: memoDetail('occ-memo', repeat.title, occ.day), finished: done, skipped });
  }
  for (const memo of data.dayMemos) {
    if (memo.deleted_at || !memo.body) continue;
    const target: DailyTarget | null = memo.day ? { kind: 'task', id: memo.id, day: memo.day, unit: 'day', folderId: memo.folder_id ?? null }
      : memo.folder_id ? { kind: 'folder', id: memo.folder_id, day: null, unit: 'none', folderId: memo.folder_id } : null;
    if (target) add(memos, memo.body, { target, kind: 'day-memo', title: memoSnippet(memo.body), detail: memoDetail('day-memo', '', memo.day), finished: false });
  }
  const liveRecords = (data.dayRecords ?? []).filter(r => !r.deleted_at);
  for (const record of liveRecords) {
    const place = record.memo?.trim() ? taskPlace(byId.get(record.task_id)) : null;
    if (!place || !record.memo) continue;
    add(memos, record.memo, { target: taskTarget(place), kind: 'task-day-memo', title: memoSnippet(record.memo), detail: memoDetail('task-day-memo', place.task.title, record.day),
      finished: place.task.status === 'done', skipped: place.task.status === 'skipped' });
  }
  memos.push(...occMemos);
  // 기록 · 끝낼 때 한 줄: the same merge as 내보내기 (old ext notes, then record_notes on top, deletions removing both).
  // 찾기 then leaves out (r1 FIX 2a) a deleted occurrence's notes, and (2b) a detached occurrence's note that its moved
  // task carries with the same words (detachOps copies it), keeping the task's. 내보내기 is unchanged.
  const merged = [...mergeProgressNotes({ dayRecords: liveRecords, occurrences: data.occurrences, recordNotes: data.notes }).values()];
  const occurrenceAt = new Map((data.occurrences ?? []).map(o => [occurrenceKey(o.repeat_id, o.day), o]));
  const taskNotes = new Set(merged.filter(n => n.target === 'task').map(n => n.id + '\n' + n.text));
  for (const note of merged) {
    if (note.target === 'task') {
      const place = taskPlace(byId.get(note.id));
      if (!place) continue;
      const { task } = place;
      const kind: MemoKind = note.feel || (task.status === 'done' && task.done_on === note.day) ? 'finish' : 'record';
      add(memos, note.text, { target: taskTarget(place), kind,
        title: memoSnippet(note.text), detail: memoDetail(kind, task.title, note.day), finished: task.status === 'done', skipped: task.status === 'skipped' });
    } else {
      const repeat = liveRepeat(note.id), occurrence = occurrenceAt.get(occurrenceKey(note.id, note.day));
      if (!repeat || occurrence?.deleted_at) continue;
      if (occurrence?.status === 'detached' && occurrence.detached_task_id && taskNotes.has(occurrence.detached_task_id + '\n' + note.text)) continue;
      const kind: MemoKind = note.feel ? 'finish' : 'record';
      add(memos, note.text, { target: { kind: 'repeat', id: repeat.id, day: note.day, unit: repeatUnit(repeat.rule), folderId: repeat.folder_id }, kind,
        title: memoSnippet(note.text), detail: memoDetail(kind, repeat.title, note.day), finished: false });
    }
  }
  return { tasks: byId, repeats, renamed, memos };
}

const isIndex = (source: MemoSearchData | MemoIndex): source is MemoIndex => 'renamed' in source;

/**
 * Relabels the plain results whose only match was the memo (메모 · 제목), then adds the changed occurrence titles and the
 * memo kinds. A note is 끝낼 때 한 줄 when it carries 수월·적당·힘듦 or sits on the day its task was finished; otherwise 기록.
 */
export function memoSearch(base: readonly SearchHit[], query: string, source: MemoSearchData | MemoIndex): LabeledHit[] {
  if (!query.trim()) return [...base];
  const index = isIndex(source) ? source : buildMemoIndex(source);
  const match = searchMatcher(query), needle = searchNeedle(query);
  const out: LabeledHit[] = base.map(hit => {
    const row = hit.target.kind === 'task' ? index.tasks.get(hit.target.id) : hit.target.kind === 'repeat' ? index.repeats.get(hit.target.id) : undefined;
    if (!row || match(row.title) || !row.memo || !match(row.memo)) return hit;
    return { ...hit, kind: 'memo', title: memoSnippet(row.memo), detail: memoDetail('memo', row.title) };
  });
  for (const entry of index.renamed) if (matchSearchText(needle, entry.text)) out.push(entry.hit);
  for (const entry of index.memos) if (matchSearchText(needle, entry.text)) out.push(entry.hit);
  return out;
}

/** 찾기 창's whole result list: tasks and folders, repeats by title or memo (their last or next day), then the memo kinds. */
export function sheetSearch(query: string, data: MemoSearchData & { folders: readonly TuFolder[]; occurrences: readonly TuOccurrence[]; today: string },
  index?: MemoIndex | null): LabeledHit[] {
  const rows = searchRows(data.tasks, data.folders, query);
  if (!query.trim()) return rows;
  const matches = searchMatcher(query);
  const history = repeatHistory(data.repeats, data.occurrences, data.today);
  for (const repeat of data.repeats) {
    if (repeat.deleted_at || !(matches(repeat.title) || matches(repeat.memo ?? ''))) continue;
    const schedule = history.schedule(repeat);
    const day = lastOccurrence(schedule, data.today) ?? nextOccurrence(schedule, data.today);
    if (!day) continue;
    rows.push({ target: { kind: 'repeat', id: repeat.id, day, unit: repeatUnit(repeat.rule), folderId: repeat.folder_id },
      title: repeat.title, detail: ruleLabel(repeat.rule), finished: false });
  }
  return memoSearch(rows, query, index ?? buildMemoIndex(data));
}
