import { manualFolderOrder } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { folderJourneyList, type FolderJourneyInput } from '../../../../lib/flow/task-unit/compute/folder-journey';
import { folderAnchor } from '../../../../lib/flow/task-unit/compute/folder-screen';
import { folderSummary } from '../../../../lib/flow/task-unit/compute/workspace';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';

// The rail always uses each hub's initial order, even when its local sort menu has changed.
export function folderCards(folders: readonly TuFolder[], tasks: readonly TuTask[], day: string, imports?: readonly FlowImport[], sort = '순서') {
  const byId = new Map<string, TuTask[]>();
  for (const row of tasks) if (row.folder_id && !row.deleted_at && !row.parent_id) {
    const items = byId.get(row.folder_id);
    if (items) items.push(row); else byId.set(row.folder_id, [row]);
  }
  const runs = new Map(imports?.filter(run => !run.undone).map(run => [run.folderId, run]));
  const cards = folders.filter(item => !item.deleted_at).map(item => {
    const { date, name } = folderAnchor(item, runs.get(item.id));
    const summary = folderSummary(date === item.end_date ? item : { ...item, end_date: date }, byId.get(item.id) ?? [], day);
    return { item, endName: name, summary };
  }).sort((a, b) => Number(b.item.pinned) - Number(a.item.pinned) ||
    (sort === '이름' ? a.item.title.localeCompare(b.item.title, 'ko') :
      sort === '최근 고침' ? b.item.updated_at.localeCompare(a.item.updated_at) : compareOrder(a.item, b.item)));
  const ended = (row: typeof cards[number]) => row.summary.finished || !!row.summary.ended;
  return { active: cards.filter(row => !ended(row)), ended: cards.filter(ended) };
}

export function journeyCards(input: FolderJourneyInput, imports?: readonly FlowImport[], sort = '순서') {
  const runs = new Map(imports?.filter(run => !run.undone).map(run => [run.folderId, run]));
  const journey = folderJourneyList({
    ...input, importedFolderIds: new Set(runs.keys()),
    importAnchors: new Map([...runs].map(([id, run]) => [id, run.anchor])),
  });
  const active = sort === '이름' ? [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.folder.title.localeCompare(b.folder.title, 'ko')) :
    sort === '최근 고침' ? [...journey.active].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.folder.updated_at.localeCompare(a.folder.updated_at)) :
    manualFolderOrder(journey.active);
  return { journey, runs, mine: active.filter(card => !card.imported), following: active.filter(card => card.imported) };
}
