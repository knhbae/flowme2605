// 12/4 rule A (mockup subtask-rule-a-v2 s7): what 폴더로 만들기 changes, shown before it runs (commands convertToFolder).
// The rows follow convertToFolder itself: every 하위 할 일 becomes a task in the folder; one with its own date keeps it, one
// that followed the task takes the task's day without its time; the task's deadline becomes the folder's end.
// Loaded with the preview parts (move-v2-drag's kit), never on the first load.
import { ownDated } from '../compute/subtask-own';
import { dateValue } from '../compute/line-input';
import { eulReul, eunNeun, slashDay } from '../compute/today-d4';
import type { RecordNote } from '../model/stage3';
import type { TuDayRecord, TuTask } from '../model/types';
import { children } from './commands';

type Data = {
  getTasks(): readonly TuTask[];
  /** 다음 묶음 E④: with these the sheet also says how many of the task's own record lines stay with it in the trash. */
  getDayRecords?(taskId: string): readonly TuDayRecord[];
  getRecordNotes?(): readonly RecordNote[];
};
export type FolderPreviewRow = { key: 'subs' | 'when' | 'due' | 'memo' | 'records'; label: string; value: string; note?: string };
export type FolderPreview = {
  title: string;
  /** "바뀌는 내용을 확인한 뒤 폴더로 만들어요." — only when there are rows. */
  lead: string | null;
  rows: FolderPreviewRow[];
  button: string;
};
export const FOLDER_PREVIEW_LEAD = '바뀌는 내용을 확인한 뒤 폴더로 만들어요.';
export const FOLDER_PREVIEW_BUTTON = '폴더로 만들기';
const quote = (title: string) => '‘' + title + '’';

/** The sheet for `row`; a task with no 하위 할 일 and no deadline gets the title and the buttons only. */
/** The task's own record lines (one per day with a number or a line), the ones that stay with it in the trash. */
export function ownRecordLines(data: Data, id: string): number {
  const days = new Set<string>();
  for (const r of data.getDayRecords?.(id) ?? []) if (!r.deleted_at) days.add(r.day);
  for (const n of data.getRecordNotes?.() ?? []) if (n.target_type === 'task' && n.target_id === id && !n.deleted_at && Object.keys(n.fields ?? {}).length) days.add(n.day);
  return days.size;
}
export function folderConvertPreview(data: Data, row: Pick<TuTask, 'id' | 'title' | 'do_unit' | 'do_date' | 'due_date'> & { memo?: string | null }, today: string): FolderPreview {
  const name = row.title.trim() || '제목 없음';
  const subs = children(data.getTasks(), row.id);
  const own = subs.filter(s => ownDated(s)), follow = subs.filter(s => !ownDated(s));
  const rows: FolderPreviewRow[] = [];
  if (subs.length) {
    rows.push({ key: 'subs', label: '하위 ' + subs.length + '개', value: '폴더 안 할 일' });
    // A follower takes the task's day, not its time; with no day on the task it stays without one.
    const dated = row.do_unit !== 'none' && !!row.do_date;
    const where = dated ? dateValue({ do_unit: row.do_unit, do_date: row.do_date }, today) + '(위 할 일 날짜, 시각 없이)' : '날짜 없이 그대로';
    const who = follow.length === 1 ? quote(follow[0].title.trim() || '제목 없음') : '날짜 없는 ' + follow.length + '개';
    const followLine = follow.length ? who + eunNeun(who.replace(/[‘’]/g, '')) + ' ' + where : null;
    const keep = own.length ? '따로 정한 ' + own.length + '개는 그대로' : null;
    rows.push({ key: 'when', label: '날짜', value: keep ?? followLine!, ...(keep && followLine ? { note: followLine } : {}) });
  }
  if (row.due_date) rows.push({ key: 'due', label: '마감', value: slashDay(row.due_date) + ' → 폴더 끝나는 날' });
  // E④ (next-batch-v2.1): convertToFolder copies the memo into the folder (folder.put memo) and trashes the task with its records.
  if (row.memo?.trim()) rows.push({ key: 'memo', label: '메모', value: '폴더 메모로 옮겨요' });
  const lines = ownRecordLines(data, row.id);
  if (lines) rows.push({ key: 'records', label: '‘전체’ 기록 ' + lines + '줄', value: name + ' 할 일과 함께 휴지통에 남아요. 되돌리면 그대로 돌아와요' });
  return { title: quote(name) + eulReul(name) + ' 폴더로 만들까요?', lead: rows.length ? FOLDER_PREVIEW_LEAD : null, rows, button: FOLDER_PREVIEW_BUTTON };
}
