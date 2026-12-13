// Flow 보내기 F3 (12/4): '이 Flow로 새 폴더 만들기' for the sender's own v1.4 draft (FlowSendSheet [다른 방법]). The database's
// import.create needs the Flow's current published version (tu_flow_publish_v1 locks it), and a draft is not one, so — as
// plan-ops does for the authoring screen — the rows the import would write (flow/take-v14, the same builder
// server/flow-import createImport uses) go in as ordinary store operations: one command, one 되돌리기, offline too, checked
// on the server by tu_apply_v1 like any edit (v1.4 own_values with the dates gate, tu_own_values_valid_v1).
// Differences from a Flow import: no import row (an ordinary folder), no origin on its rows.
// Loaded only from the send sheet (lazy); never from the Today screen or the first load.
import type { TuOp } from '../model/ops';
import type { TuFolder, TuTask } from '../model/types';
import type { TuRepeat, TuRepeatDraft } from '../model/stage3';
import { isTuDate } from '../compute/dates';
import { normalizedFolderTitle } from '../model/folders';
import { newFolderId, newOpId, newRepeatId, newSeriesId, newTaskId } from '../model/ids';
import { nextOccurrence } from '../repeat/engine';
import { SERIES_LIMIT, type TuAnchorSeries } from '../model/anchor-series';
import { activeRuleCount } from '../model/anchor-series-ops';
import { validDraftV14 } from '../server/flow-wire';
import { checkCommand } from '../actions/commands';
import { baseDayWrite } from '../model/event-read';
import { PlanPutError, type PlanPutResult } from './plan-ops';
import { takeOwnValues, takeSeriesDraft as seriesDraftOf, takeV14, TakeV14Error, type TakeV14 } from './take-v14';
import type { FlowDraftV14, TakeChoiceV14 } from './types';

export type PutV14 = { draft: FlowDraftV14; choice: TakeChoiceV14; folderName: string; today: string };
/** affected: the steps taken; milestones: the 이정표 tasks made; placed: the steps that show up (a task, or a repeat with a day). */
export type PutV14Result = PlanPutResult & { milestones: number };
type Current = { folders: readonly TuFolder[]; tasks: readonly TuTask[]; repeats: readonly TuRepeat[];
  /** 날짜 미정 일정 보관: a series counts once with its repeat (규칙 12, Codex r1 FIX 17); one waiting counts alone. */
  series?: readonly Pick<TuAnchorSeries, 'deleted_at' | 'projection_id'>[] };
// The take's rows (repeats, series) are new: none is a live repeat yet, so a waiting series adds one rule (counted below).
type Ids = { folder: () => string; task: () => string; repeat: () => string; op: () => string; series?: () => string };
const defaultIds: Ids = { folder: newFolderId, task: newTaskId, repeat: newRepeatId, op: newOpId, series: newSeriesId };
// Same keys as createImport and plan-ops: folders after the existing ones, rows in take order.
const rank = (n: number) => n.toString(36).padStart(8, '0');

/**
 * The operations for one take of a v1.4 draft, checked as createImport checks an import (folder name, empty, size).
 * opts.series (날짜 미정 일정 보관; the caller passes the store's ANCHOR_SERIES_WRITE): a repeat counted from a named 이정표
 * goes in as a series (series.put), waiting while the 이정표 has no date, as server/flow-import does with the series gate open.
 * opts.baseDay (기준 날 합치기, model/event-read BASEDATE_WRITE with EVENT_ROW_WRITE): each 이정표 also becomes an 일정 줄 —
 * a task.kind set to 'event' right after its own_values, in the same command (the server takes it on an 이정표 since
 * 20261210110000).
 */
export function putV14Ops(current: Current, r: PutV14, at = Date.now(), ids: Ids = defaultIds, opts: { series?: boolean; baseDay?: boolean } = {}): { ops: TuOp[]; stepRows: Map<string, string> } & PutV14Result {
  const name = r.folderName.trim();
  if (!validDraftV14(r.draft) || !isTuDate(r.today) || !name || name.length > 100 || /[\r\n]/.test(name)) throw new PlanPutError('invalid');
  if (current.folders.some(f => !f.deleted_at && !f.parent_id && normalizedFolderTitle(f.title) === normalizedFolderTitle(name))) throw new PlanPutError('folder-name');
  if (current.folders.length >= 1000) throw new PlanPutError('limit');
  let take: TakeV14;
  try {
    take = takeV14(r.draft, r.choice, r.today, { series: true, followDates: false });
    // r3 rule 5 (Codex r2 #11): with series writes off, a repeat its rule cannot place now is refused, not made a dateless task.
    if (!opts.series) {
      if (take.rows.some(row => row.kind === 'series' && !row.projectionRef)) throw new PlanPutError('series-off');
      take = takeV14(r.draft, r.choice, r.today, { series: false, followDates: false });
    }
  }
  catch (e) { if (e instanceof TakeV14Error) throw new PlanPutError(e.reason); throw e; }
  const head = (id: string) => ({ id, opId: ids.op(), at });
  const folderId = ids.folder();
  const ops: TuOp[] = [{ ...head(folderId), kind: 'folder.put', row: { title: name, sort_key: rank(current.folders.length) } }];
  const rowIds = new Map(take.rows.map(row => [row.ref, row.kind === 'repeat' ? ids.repeat() : row.kind === 'series' ? (ids.series ?? newSeriesId)() : ids.task()]));
  // Keep the source step → local row association out of the operations and the public draft.
  const stepRows = new Map<string, string>();
  const idOf = (ref: string) => { const id = rowIds.get(ref); if (!id) throw new PlanPutError('invalid'); return id; };
  let tasks = 0, repeats = 0, placed = 0, waiting = 0;
  for (const row of take.rows) {
    const id = idOf(row.ref);
    if (row.stepId && (row.kind !== 'task' || !row.parentRef)) stepRows.set(row.stepId, id);
    if (row.kind === 'series') {
      ops.push({ ...head(id), kind: 'series.put', base: 0, row: seriesDraftOf(row, folderId, idOf, null) });
      if (!row.projectionRef) { placed++; waiting++; }
      continue;
    }
    if (row.kind === 'repeat') {
      const draft: TuRepeatDraft = { title: row.title, memo: row.memo, folder_id: folderId, time: row.time, checklist: row.checklist, rule: row.rule,
        start_date: row.start_date, ends: row.ends, ...(row.goal ? { goal: { target: row.goal.target, unit: row.goal.unit } } : {}) };
      ops.push({ ...head(id), kind: 'repeat.put', row: draft });
      repeats++;
      if (nextOccurrence({ rule: draft.rule, start_date: draft.start_date, ends: draft.ends, stopped_on: null, deleted_at: null }, draft.start_date) !== null) placed++;
      if (row.doneFirst) ops.push({ ...head(id), kind: 'occ.put', day: row.start_date, base: 0, value: { status: 'done', percent: 100, done_on: row.start_date, title_snapshot: row.title } });
      continue;
    }
    const parent = row.parentRef ? idOf(row.parentRef) : null;
    ops.push({ ...head(id), kind: 'task.put', row: { title: row.title, memo: row.memo, folder_id: parent ? null : folderId, parent_id: parent,
      do_unit: row.do_unit, do_date: row.do_date, do_time: row.do_time, due_date: row.due_date, sort_key: rank(row.sort) } });
    tasks++;
    if (!parent && !row.milestone) placed++;
    let own: Record<string, unknown> | null;
    try { own = takeOwnValues(row, idOf); }
    catch (e) { if (e instanceof TakeV14Error) throw new PlanPutError(e.reason); throw e; }
    if (own) ops.push({ ...head(id), kind: 'task.set', group: 'extra', base: 0, value: { own_values: own as TuTask['own_values'] } } as TuOp);
    if (row.milestone && (opts.baseDay ?? baseDayWrite())) ops.push({ ...head(id), kind: 'task.kind', base: 0, action: 'set', to: 'event' } as TuOp);
    if (row.done) ops.push({ ...head(id), kind: 'task.set', group: 'done', base: 0, value: { status: 'done', percent: 100, done_on: row.done_on ?? r.today } });
  }
  // 규칙 12 (r3 rule 7, Codex r2 #17): the same active-rule count as the series op, the import and the SQL.
  if (current.tasks.length + tasks > 50000 || activeRuleCount(current.repeats, current.series ?? []) + repeats + waiting > SERIES_LIMIT) throw new PlanPutError('limit');
  // One command or none (Codex next1 r1 FIX 1): past TU_COMMAND_OPS operations or the batch size, the store would split the
  // command and its one 되돌리기 would take back only a part. Refused before anything is written; never split.
  try { checkCommand(ops); } catch { throw new PlanPutError('too-big'); }
  return {
    ops, stepRows, folderId, firstOpId: ops[0].opId, affected: take.steps, placed, tasks, repeats, doneSkipped: take.doneSkipped, milestones: take.milestones,
  };
}
