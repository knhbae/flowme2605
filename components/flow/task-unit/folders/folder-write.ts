// 폴더에서 할 일 추가 (다음 묶음 ① G, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html G①~④) and the line under a row
// (폴더 고침 r2 P2-1·P2-3): where the folder page's write lines put what is written. Pure, for tests.
import { insertionKeys } from '../../../../lib/flow/task-unit/actions/insertion';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';

/**
 * G① the folder page's top line (task `id`, not saved yet): the open folder, no date, and an order key before every task of
 * the folder, so it shows first in its group ('날짜 없음', or the date picked on its board). Written one after another
 * (Enter, `after` = the task just written) the next goes right after that one, so they read in the order written.
 * No task's key is rewritten: a neighbour with no room before it is passed (keep). `before`: the folder's tasks after it.
 */
export function folderWritePlan(rows: readonly TuTask[], folderId: string, id: string, after: string | null, suffix: string):
  { seed: { id: string; place: TuPlace }; before: string[] } {
  const peers = rows.filter(t => !t.deleted_at && !t.parent_id && t.folder_id === folderId && t.id !== id).sort(compareOrder);
  const lead = after ? peers.find(t => t.id === after) ?? null : null;
  const following = lead ? peers.slice(peers.indexOf(lead) + 1) : peers;
  const kept = insertionKeys(1, lead?.sort_key ?? null, following, suffix, true);
  return {
    seed: { id, place: { folder_id: folderId, parent_id: null, do_unit: 'none', do_date: null, sort_key: kept.keys[0] } },
    before: following.slice(kept.passed).map(t => t.id),
  };
}

/** The line written under a row of the folder page (12/7 '아래에 할 일 추가'). `box`: the lines it shows (written or being written). */
export type BelowLine = { after: string; seed: { id: string; place: TuPlace }; before: string[]; box: string[]; section: string | null };

/**
 * QA r2 P2-3: an Enter whose new line found no room before the next row was saved past it; the line moves there with the
 * lines that went past (`ids`), so the place shown while writing is the place saved. The line it was made from stays a row
 * where it is. Without a new empty line (`seed` null) the old one stays the list's first line.
 */
export function belowPassed(b: BelowLine, m: { after: string; ids: string[]; seed: { id: string; place: TuPlace } | null; before: string[] }): BelowLine {
  return { ...b, after: m.after, seed: m.seed ?? b.seed, before: m.before, box: m.ids };
}

/** The lines of the box in order: the saved ones by their keys, the first line by its place's key until it is saved. */
export function belowIds(b: BelowLine, row: (id: string) => TuTask | undefined): string[] {
  return b.box.flatMap(id => {
    const t = row(id);
    if (t) return t.deleted_at ? [] : [{ id, sort_key: t.sort_key }];
    return id === b.seed.id ? [{ id, sort_key: b.seed.place.sort_key }] : [];
  }).sort(compareOrder).map(line => line.id);
}
