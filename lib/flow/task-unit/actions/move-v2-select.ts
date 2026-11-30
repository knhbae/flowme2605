// 옮기기 v2 (11/27 결정, mockup ② ③ ④): the [고르기] bar on 오늘 and a folder dropped on a folder. Each action is one
// command built from existing ones, so the 5-second 되돌리기 (store.undo({firstOpId})) takes back exactly that command:
// - 날짜: transferTasks (the move sheet, as before); 폴더: organize v1 moveToFolderOps; 하위로: organize v1 nestUnderOps;
// - 지우기: batchTasks 'delete' — no question; the tasks go to 복구함 (11/27: 묻지 않고 5초 되돌리기);
// - a folder on a folder: a plain merge confirmation (organize v1 mergeFoldersOps).
//   Step 2 (not built): '안으로 넣기' (11/27 decision) needs a folder.parent operation and a server change — no op moves
//   a folder under another — so until then the drop only offers 합치기.
// Loaded with the preview parts only.
import { addDays, localToday } from '../compute/dates';
import { eulReul, euroRo, monthDay } from '../compute/today-d4';
import type { TuOp } from '../model/ops';
import type { TuStore } from '../model/store-port';
import { batchTasks, checkCommand, type Destination } from './commands';
import { MERGE_BLOCK_TEXT, liveFolder, mergeBlock, mergeFoldersOps, moveToFolderOps, nestUnderOps, canNestUnder, type OrganizeData } from './organize';

export const REPEAT_DRAG_NOTE = '↻ 반복은 날짜별 목록에서 옮겨요';
export const REPEAT_DRAG_TAG = '끌기 잠금';
/** "내일", "오늘", else "11월 28일". */
function dayName(date: string, today: string): string {
  return date === today ? '오늘' : date === addDays(today, 1) ? '내일' : monthDay(date);
}
/** What the place under the finger says while a line is dragged over it (mockup ①: 여기에 놓기 · 업무로 옮기기 · 내일로 옮기기). */
export function dropLabel(target: Destination, data: Pick<TuStore, 'getFolders'>, today: string): string {
  if (target.rowId) return '여기에 놓기';
  if (target.when?.do_unit === 'day' && target.when.do_date) {
    const name = dayName(target.when.do_date, today);
    return name + euroRo(name) + ' 옮기기';
  }
  if (!target.when && target.folderId !== undefined) {
    const title = target.folderId ? data.getFolders().find(f => f.id === target.folderId && !f.deleted_at)?.title ?? '' : '폴더 없음';
    return title ? title + euroRo(title) + ' 옮기기' : '여기로 옮기기';
  }
  return '여기로 옮기기';
}

const live = (data: OrganizeData, id: string) => { const row = data.getTask(id); return row && !row.deleted_at ? row : undefined; };

export type SelectAction = 'date' | 'folder' | 'sub' | 'delete';
export type SelectBarState = { count: number; enabled: Record<SelectAction, boolean>; why: string | null };
/**
 * The bottom bar for the chosen lines (mockup ②: 날짜 · 폴더 · 하위로 · 지우기). 날짜 moves top-level tasks only (a 하위 할 일
 * follows its task's date), so it waits until a lone 하위 할 일 is left out; the others take any task.
 */
export function selectBar(data: OrganizeData, ids: readonly string[]): SelectBarState {
  const rows = ids.map(id => live(data, id)).filter(r => !!r);
  const chosen = new Set(rows.map(r => r.id));
  const any = rows.length > 0;
  const loneSub = rows.some(r => r.parent_id && !chosen.has(r.parent_id));
  return {
    count: rows.length,
    enabled: { date: any && !loneSub, folder: any, sub: any, delete: any },
    why: any && loneSub ? '하위 할 일은 위 할 일의 날짜를 따라요' : null,
  };
}

const quoted = (title: string) => '“' + (title.trim() || '제목 없음') + '”';
/** The 5-second notice after an action (mockup ②④: "2개를 지웠어요 · 되돌리기"); one task is named. */
export function selectSnackText(action: Exclude<SelectAction, 'date'>, titles: readonly string[], place = ''): string {
  const n = titles.length;
  const what = n === 1 ? quoted(titles[0]) + eulReul(titles[0].trim() || '제목 없음') : n + '개를';
  if (action === 'delete') return what + ' 지웠어요';
  if (action === 'sub') return what + ' ' + (place ? quoted(place) + ' ' : '') + '하위 할 일로 넣었어요';
  return what + ' ' + place + euroRo(place) + ' 옮겼어요';
}
export const DELETE_SUB = '복구함에서도 되살릴 수 있어요';

/** 지우기: every chosen task to 복구함 (the same delete as one line's 지우기), one command. */
export function deleteChosenOps(data: OrganizeData, ids: readonly string[]): TuOp[] {
  const rows = ids.filter(id => live(data, id));
  return rows.length ? batchTasks(data, rows, 'delete') : [];
}
/** 폴더: organize v1's 다른 폴더로 (dates kept; a lone 하위 할 일 comes out of its task into the folder). */
export function folderChosenOps(data: OrganizeData, ids: readonly string[], folderId: string, today = localToday()): TuOp[] {
  return moveToFolderOps(data, ids.filter(id => live(data, id)), folderId, today);
}
/** 하위로: the task tapped next takes the chosen ones under it (organize v1). Null when that task cannot take them. */
export function subChosenOps(data: OrganizeData, ids: readonly string[], targetId: string, today = localToday()): TuOp[] | null {
  const rows = ids.filter(id => live(data, id));
  return canNestUnder(data, rows, targetId) ? nestUnderOps(data, rows, targetId, today) : null;
}

// --- a folder dropped on a folder (mockup ③; step 1 = 합치기 only, step 2 adds '안으로 넣기' with a folder.parent op) ---
export type FolderDrop = { merge: { ok: boolean; why: string | null }; names: [string, string] };
/** What the sheet offers when `source` is dropped on `target`. */
export function folderDropChoice(data: OrganizeData, source: string, target: string, published: ReadonlySet<string>): FolderDrop | null {
  const from = liveFolder(data, source), to = liveFolder(data, target);
  if (!from || !to || source === target) return null;
  const block = mergeBlock(data, source, published, 'source') ?? mergeBlock(data, target, published, 'target');
  return { merge: { ok: !block, why: block ? MERGE_BLOCK_TEXT[block] : null }, names: [to.title, from.title] };
}
/** 합치기: the dropped folder's tasks go into the folder it was dropped on; the dropped folder goes to 복구함. */
export function folderDropMergeOps(data: OrganizeData, source: string, target: string, keepName: string, published: ReadonlySet<string>): TuOp[] {
  return checkCommand(mergeFoldersOps(data, [source], target, keepName, published));
}
export function folderMergeText(source: string, keep: string): string {
  return quoted(source) + eulReul(source) + ' ' + keep + euroRo(keep) + ' 합쳤어요';
}
