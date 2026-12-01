// 자세히·옮기기 v1 (10, 같은 일 다른 이름): 찾기 finds the four memo kinds and labels each result with its kind —
// 메모 (a task's or a repeat's own memo), 하루 메모 (a day's memo), 기록 (a day's progress line), 끝낼 때 한 줄 (the line and
// 수월·적당·힘듦 left when a task was finished). Pure; the sheet is SearchSheet (preview accounts only).
import { searchMatcher, type DailyTarget, type SearchHit } from '../../../../lib/flow/task-unit/compute/search';
import { recordNoteLine } from '../../../../lib/flow/task-unit/model/record-extra';
import type { RecordNote, TuDayMemo, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { repeatUnit } from '../../../../lib/flow/task-unit/repeat/engine';

export type MemoKind = 'memo' | 'day-memo' | 'record' | 'finish';
export const MEMO_KIND_LABEL: Record<MemoKind, string> = { memo: '메모', 'day-memo': '하루 메모', record: '기록', finish: '끝낼 때 한 줄' };
export type LabeledHit = SearchHit & { kind?: MemoKind };

const SNIPPET = 80;
/** One line of a memo for a result (line breaks folded, long text cut). */
export function memoSnippet(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > SNIPPET ? one.slice(0, SNIPPET - 1) + '…' : one;
}
const monthDay = (day: string) => Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8, 10)) + '일';
const slash = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8, 10));
/** '메모 · 업체 견적 받기', '하루 메모 · 12월 1일', '기록 · 책 읽기 · 11/30', '끝낼 때 한 줄 · 업체 견적 받기'. */
export function memoDetail(kind: MemoKind, owner: string, day?: string | null): string {
  if (kind === 'day-memo') return [MEMO_KIND_LABEL[kind], day ? monthDay(day) : owner].filter(Boolean).join(' · ');
  return [MEMO_KIND_LABEL[kind], owner, kind === 'record' && day ? slash(day) : ''].filter(Boolean).join(' · ');
}

/** The top task a sub-task's line sits under (its date and folder are the ones shown), or undefined when it is gone. */
function rootOf(task: TuTask, byId: ReadonlyMap<string, TuTask>): TuTask | undefined {
  let root: TuTask | undefined = task;
  const seen = new Set<string>();
  while (root?.parent_id && !root.deleted_at && !seen.has(root.id)) { seen.add(root.id); root = byId.get(root.parent_id); }
  return root && !root.deleted_at && !root.parent_id ? root : undefined;
}

/**
 * Relabels the plain results whose only match was the memo (메모 · 제목), then adds 하루 메모, 기록 and 끝낼 때 한 줄. A note is
 * 끝낼 때 한 줄 when it carries 수월·적당·힘듦 or sits on the day its task was finished; otherwise it is 기록.
 */
export function memoSearch(base: readonly SearchHit[], query: string, data: {
  tasks: readonly TuTask[]; repeats: readonly TuRepeat[]; dayMemos: readonly TuDayMemo[]; notes: readonly RecordNote[];
}): LabeledHit[] {
  if (!query.trim()) return [...base];
  const match = searchMatcher(query);
  const byId = new Map(data.tasks.map(t => [t.id, t]));
  const repeats = new Map(data.repeats.map(r => [r.id, r]));
  const out: LabeledHit[] = base.map(hit => {
    const row = hit.target.kind === 'task' ? byId.get(hit.target.id) : hit.target.kind === 'repeat' ? repeats.get(hit.target.id) : undefined;
    if (!row || match(row.title) || !row.memo || !match(row.memo)) return hit;
    return { ...hit, kind: 'memo', title: memoSnippet(row.memo), detail: memoDetail('memo', row.title) };
  });
  for (const memo of data.dayMemos) {
    if (memo.deleted_at || !memo.body || !match(memo.body)) continue;
    const target: DailyTarget | null = memo.day ? { kind: 'task', id: memo.id, day: memo.day, unit: 'day', folderId: memo.folder_id ?? null }
      : memo.folder_id ? { kind: 'folder', id: memo.folder_id, day: null, unit: 'none', folderId: memo.folder_id } : null;
    if (target) out.push({ target, kind: 'day-memo', title: memoSnippet(memo.body), detail: memoDetail('day-memo', '', memo.day), finished: false });
  }
  for (const note of data.notes) {
    if (note.deleted_at) continue;
    const line = recordNoteLine(note.fields);
    if (!line || !match(line)) continue;
    if (note.target_type === 'task') {
      const task = byId.get(note.target_id), root = task && !task.deleted_at ? rootOf(task, byId) : undefined;
      if (!task || !root) continue;
      const kind: MemoKind = note.fields.feel || (task.status === 'done' && task.done_on === note.day) ? 'finish' : 'record';
      out.push({ target: { kind: 'task', id: task.id, day: root.do_date, unit: root.do_unit, folderId: root.folder_id }, kind,
        title: memoSnippet(line), detail: memoDetail(kind, task.title, note.day), finished: task.status === 'done', skipped: task.status === 'skipped' });
    } else {
      const repeat = repeats.get(note.target_id);
      if (!repeat || repeat.deleted_at) continue;
      const kind: MemoKind = note.fields.feel ? 'finish' : 'record';
      out.push({ target: { kind: 'repeat', id: repeat.id, day: note.day, unit: repeatUnit(repeat.rule), folderId: repeat.folder_id }, kind,
        title: memoSnippet(line), detail: memoDetail(kind, repeat.title, note.day), finished: false });
    }
  }
  return out;
}
