// Pure helpers for today's inline repeats, "폴더 없음" grouping, and today's done fold (preview accounts only).
// Kept separate from today-v4.ts so first-load bundles that only read preview flags never pull these in.
import { isTuDate } from './dates';
import type { TuTaskLine } from './today-window';
import { isEventRow } from '../model/event-read';
import { minutesClock, type TuTimeBlock } from '../model/time-blocks';
import { compareOrder } from '../model/sort-key';
import type { TuFolder, TuTask } from '../model/types';

/** Today's done-row open state ("✓ 끝낸 일 N ▾"): persisted per device for today only, auto-resets on a new day. */
export const TODAY_DONE_OPEN_KEY = 'flowme:v4:today-done-open:v1';

export function readTodayDoneOpen(storage: Pick<Storage, 'getItem'> | undefined, today: string): boolean {
  if (!isTuDate(today)) return false;
  try {
    const raw = storage?.getItem(TODAY_DONE_OPEN_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { day?: unknown; open?: unknown } | null;
    if (!parsed || typeof parsed !== 'object') return false;
    return parsed.day === today && parsed.open === true;
  } catch {
    return false;
  }
}

export function writeTodayDoneOpen(storage: Pick<Storage, 'setItem'> | undefined, today: string, open: boolean): void {
  if (!isTuDate(today)) return;
  try {
    storage?.setItem(TODAY_DONE_OPEN_KEY, JSON.stringify({ day: today, open }));
  } catch {
    /* Private mode or full storage keeps in-memory state only. */
  }
}

export type TodayGroupEntry<TTask, TRepeat> =
  | { kind: 'task'; id: string; time: string | null; item: TTask }
  | { kind: 'repeat'; id: string; time: string | null; item: TRepeat };

const shortHM = (time: string | null | undefined): string | null => {
  const clean = time?.trim();
  return clean && clean.length >= 5 ? clean.slice(0, 5) : null;
};

/**
 * Today's in-folder ordering (TODAY-REPEAT-DONE-v1 §2.1):
 * timed items (normal and repeat together, sorted by HH:MM ascending; task before repeat on tie)
 * -> untimed normal tasks (preserving existing order)
 * -> untimed repeats (preserving existing order).
 */
export function orderTodayGroupItems<TTask, TRepeat>(
  tasks: readonly { id: string; time: string | null | undefined; item: TTask }[],
  repeats: readonly { id: string; time: string | null | undefined; item: TRepeat }[],
): TodayGroupEntry<TTask, TRepeat>[] {
  const timed: (TodayGroupEntry<TTask, TRepeat> & { time: string; order: number })[] = [];
  const untimedTasks: TodayGroupEntry<TTask, TRepeat>[] = [];
  const untimedRepeats: TodayGroupEntry<TTask, TRepeat>[] = [];
  tasks.forEach((entry, idx) => {
    const hm = shortHM(entry.time);
    if (hm) timed.push({ kind: 'task', id: entry.id, time: hm, item: entry.item, order: idx });
    else untimedTasks.push({ kind: 'task', id: entry.id, time: null, item: entry.item });
  });
  repeats.forEach((entry, idx) => {
    const hm = shortHM(entry.time);
    if (hm) timed.push({ kind: 'repeat', id: entry.id, time: hm, item: entry.item, order: idx });
    else untimedRepeats.push({ kind: 'repeat', id: entry.id, time: null, item: entry.item });
  });
  timed.sort((a, b) => a.time.localeCompare(b.time) || (a.kind === b.kind ? a.order - b.order : a.kind === 'task' ? -1 : 1));
  return [
    ...timed.map(({ kind, id, time, item }) => ({ kind, id, time, item }) as TodayGroupEntry<TTask, TRepeat>),
    ...untimedTasks,
    ...untimedRepeats,
  ];
}

/** Show the "폴더 없음" heading only when other folders are present on today alongside folderless items (option A). */
export function shouldShowFolderlessHead(hasOtherFolders: boolean, hasFolderlessItems: boolean): boolean {
  return hasOtherFolders && hasFolderlessItems;
}

/**
 * Partitions today's due day repeats (`unit === 'day'` and `day === today`) into live folder buckets and folderless.
 * Future or past occurrences are excluded so tomorrow's pre-checked repeats never leak into today.
 */
export function partitionTodayRepeatsByFolder<T extends { day: string; unit: string; repeat: { folder_id: string | null } }>(
  repeats: readonly T[],
  today: string,
  liveFolderIds: ReadonlySet<string>,
): { byFolder: Map<string, T[]>; unfiled: T[] } {
  const byFolder = new Map<string, T[]>();
  const unfiled: T[] = [];
  for (const row of repeats) {
    if (row.unit !== 'day' || row.day !== today) continue;
    const fid = row.repeat.folder_id;
    if (fid && liveFolderIds.has(fid)) {
      const list = byFolder.get(fid);
      if (list) list.push(row);
      else byFolder.set(fid, [row]);
    } else {
      unfiled.push(row);
    }
  }
  return { byFolder, unfiled };
}

export type TodayRepeatLike = {
  repeat: { id: string; folder_id: string | null };
  day: string;
  title: string;
  time: string | null;
  status: 'open' | 'done' | 'skipped' | 'detached' | 'missed';
};

export type TodayTaskBundle = {
  kind: 'task';
  key: string;
  task: TuTask;
  lines: TuTaskLine[];
  time: string | null;
};

export type TodayRepeatBundle<R extends TodayRepeatLike> = {
  kind: 'repeat';
  key: string;
  entry: R;
  time: string | null;
};

/** A subtask on its own day, or a task displayed here by an additional time block. */
export type StandaloneDayRow = { task: TuTask; parent: TuTask | null; root: TuTask; slotText?: string };

export type TodayGroupItem<R extends TodayRepeatLike> = TodayTaskBundle | TodayRepeatBundle<R>
  | { kind: 'standalone'; key: string; entry: StandaloneDayRow; time: string | null };

type TodaySection<R extends TodayRepeatLike> = {
  /** All rows for the folder's count and drop target, including those in the timed list. */
  all: TodayGroupItem<R>[];
  /** Only the untimed rows are rendered here. */
  items: TodayGroupItem<R>[];
};
export type TodayFolderSection<R extends TodayRepeatLike> = TodaySection<R> & { folder: TuFolder };

export type TodayDoneEntry<R extends TodayRepeatLike> =
  | { kind: 'task'; key: string; task: TuTask; folderTitle: string | null; time: string | null }
  | { kind: 'repeat'; key: string; entry: R; folderTitle: string | null; time: string | null };

function shortHm(time: string | null | undefined): string | null {
  if (!time) return null;
  const m = /^([01]\d|2[0-3]):([0-5]\d)/.exec(time.trim());
  return m ? `${m[1]}:${m[2]}` : null;
}

function bundleTaskLines(lines: readonly TuTaskLine[]): TodayTaskBundle[] {
  const out: TodayTaskBundle[] = [];
  for (const line of lines) {
    if (!line.depth) {
      out.push({
        kind: 'task',
        key: line.task.id,
        task: line.task,
        lines: [line],
        time: shortHm(line.task.do_time),
      });
    } else if (out.length) {
      out[out.length - 1].lines.push(line);
    }
  }
  return out;
}

/**
 * Visit folders in their existing order, then unfiled. Stable sorting keeps that order on
 * equal starts within a kind. Only a root's time moves its tree, never a child's time.
 */
export function planTodayGroups<R extends TodayRepeatLike>(params: {
  unfiledLines: readonly TuTaskLine[];
  folderGroups: readonly { folder: TuFolder; lines: readonly TuTaskLine[] }[];
  openRepeats: readonly R[];
  folders: readonly TuFolder[];
  writeFolder?: string | null;
  standalone?: readonly StandaloneDayRow[];
  today?: string;
  blocks?: readonly TuTimeBlock[];
}) {
  const live = new Map(params.folders.filter(f => !f.deleted_at).map(f => [f.id, f]));
  const named = new Map<string, TodayFolderSection<R>>();
  const unfiled: TodaySection<R> = { all: [], items: [] };
  function section(folder: TuFolder | undefined) {
    if (!folder) return unfiled;
    let group = named.get(folder.id);
    if (!group) {
      group = { folder, all: [], items: [] };
      named.set(folder.id, group);
    }
    return group;
  }
  const bucket = (id: string | null) => section(id ? live.get(id) : undefined);

  // Match the first start shown in the list, including period tasks placed on today.
  const starts = new Map<string, string>();
  for (const b of params.blocks ?? []) {
    if (b.deleted_at || b.target_type !== 'task' || b.day !== params.today) continue;
    const hm = minutesClock(b.start_min);
    if (hm < (starts.get(b.target_id) ?? '24:00')) starts.set(b.target_id, hm);
  }
  function addTasks(lines: readonly TuTaskLine[], folder?: TuFolder) {
    for (const item of bundleTaskLines(lines)) section(folder).all.push(item);
  }
  for (const g of params.folderGroups) addTasks(g.lines, g.folder);
  addTasks(params.unfiledLines);
  for (const entry of params.standalone ?? []) {
    const { task, root, slotText } = entry;
    bucket(root.folder_id ?? task.folder_id).all.push({
      kind: 'standalone', key: task.id, entry, time: shortHm(slotText ?? task.do_time),
    });
  }
  for (const entry of params.openRepeats) {
    bucket(entry.repeat.folder_id).all.push({
      kind: 'repeat', key: 'rep|' + entry.repeat.id + '|' + entry.day, entry, time: shortHm(entry.time),
    });
  }
  if (params.writeFolder) bucket(params.writeFolder);

  const namedFolders = [...named.values()].sort((a, b) => compareOrder(a.folder, b.folder));
  const timed: { folder: TuFolder | null; item: TodayGroupItem<R>; start: string; rank: number }[] = [];
  function split(group: TodaySection<R>, folder: TuFolder | null) {
    for (const item of group.all) {
      const task = item.kind === 'task' ? item.task : item.kind === 'standalone' ? item.entry.task : null;
      const block = task && starts.get(task.id);
      if (block && (!item.time || block < item.time)) item.time = block;
      if (!item.time) group.items.push(item);
      else timed.push({ folder, item, start: item.time, rank: !task ? 2 : isEventRow(task) ? 0 : 1 });
    }
  }
  for (const group of namedFolders) split(group, group.folder);
  split(unfiled, null);
  timed.sort((a, b) => a.start.localeCompare(b.start) || a.rank - b.rank);
  return { timed, namedFolders, unfiled, showUnfiledHead: namedFolders.length > 0 && unfiled.all.length > 0 };
}

/**
 * Plans today's flat done items list (normal root tasks + repeat occurrences):
 * Timed items (chronological, tasks before repeats on tie) -> untimed normal tasks -> untimed repeats.
 */
export function planTodayDoneItems<R extends TodayRepeatLike>(params: {
  doneUnfiled: readonly TuTaskLine[];
  doneFolders: readonly { folder: TuFolder; lines: readonly TuTaskLine[] }[];
  doneRepeats: readonly R[];
  folders: readonly TuFolder[];
}): TodayDoneEntry<R>[] {
  const sortedFolders = params.folders.filter(f => !f.deleted_at).slice().sort(compareOrder);
  const folderRank = new Map(sortedFolders.map((f, i) => [f.id, i]));
  const folderName = new Map(sortedFolders.map(f => [f.id, f.title]));
  const unfiledRank = sortedFolders.length + 1;

  const indexed: Array<{
    entry: TodayDoneEntry<R>;
    rank: number;
    hm: string;
    fRank: number;
    idx: number;
  }> = [];
  let idx = 0;

  for (const g of params.doneFolders) {
    const fRank = folderRank.get(g.folder.id) ?? unfiledRank;
    for (const line of g.lines) {
      // 일정 줄 (event-fix P1-2): an 일정 is never 끝낸 일, even one an older app or a stale device stored as done.
      if (line.depth || isEventRow(line.task)) continue;
      const time = shortHm(line.task.do_time);
      indexed.push({
        entry: { kind: 'task', key: line.task.id, task: line.task, folderTitle: g.folder.title, time },
        rank: time ? 0 : 1,
        hm: time ?? '',
        fRank,
        idx: idx++,
      });
    }
  }
  for (const line of params.doneUnfiled) {
    if (line.depth || isEventRow(line.task)) continue;
    const time = shortHm(line.task.do_time);
    indexed.push({
      entry: { kind: 'task', key: line.task.id, task: line.task, folderTitle: null, time },
      rank: time ? 0 : 1,
      hm: time ?? '',
      fRank: unfiledRank,
      idx: idx++,
    });
  }
  for (const r of params.doneRepeats) {
    const fid = r.repeat.folder_id;
    const title = fid ? (folderName.get(fid) ?? null) : null;
    const fRank = fid && folderRank.has(fid) ? folderRank.get(fid)! : unfiledRank;
    const time = shortHm(r.time);
    indexed.push({
      entry: { kind: 'repeat', key: 'rep|' + r.repeat.id + '|' + r.day, entry: r, folderTitle: title, time },
      rank: time ? 0 : 2,
      hm: time ?? '',
      fRank,
      idx: idx++,
    });
  }

  indexed.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === 0) {
      const cmp = a.hm.localeCompare(b.hm);
      if (cmp !== 0) return cmp;
      if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'task' ? -1 : 1;
      return a.idx - b.idx;
    }
    if (a.fRank !== b.fRank) return a.fRank - b.fRank;
    return a.idx - b.idx;
  });

  return indexed.map(x => x.entry);
}
