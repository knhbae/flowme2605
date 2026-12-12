import { planSendOrigin, planSourceBox } from '../../../../lib/flow/task-unit/authoring/plan-source';
import type { FlowImport, OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { folderToFlowV14, type FolderToFlowOptions } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import { taskToFlowV14, type TaskToFlowOptions } from '../../../../lib/flow/task-unit/flow/task-to-flow';
import { linkPending, placeNumbered } from '../../../../lib/flow/task-unit/flow/link-update';
import type { FlowDraftV14 } from '../../../../lib/flow/task-unit/flow/types';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { FlowSendSheetProps } from '../flows/FlowSendSheet';

export type SentSource = { props: FlowSendSheetProps; draft: FlowDraftV14 | null };
type Inputs = {
  store: TuStore; folders: readonly TuFolder[]; tasks: readonly TuTask[]; imports: readonly FlowImport[];
  repeats: ReturnType<TuStore['getRepeats']>; series: FlowSendSheetProps['series'];
};

// The sheet keeps its switches locally. Recover excluded rows from stable ids, never from titles.
// A newly added line is a structural edit. A line already left out stays off, including on re-send.
export function sentSource(flow: OwnedFlow, input: Inputs): SentSource | undefined {
  const { store, folders, tasks, repeats, imports, series } = input;
  const folder = folders.find(f => f.id === flow.folderId && !f.deleted_at);
  const task = !folder && tasks.find(t => t.id === flow.folderId && !t.deleted_at);
  const was = flow.published;
  if (!was || (!folder && !task)) return;
  const ids = new Map(was.steps.map(step => [step.id, step]));
  const lines = { was: was.steps };
  const excluded = (rows: { key: string; stepId: string | null }[]) => {
    if (placeNumbered(was.steps)) return [];
    const created = new Map([...tasks, ...repeats, ...series ?? []].map(row => [row.id, row.created_at]));
    return rows.filter(r => r.stepId && !ids.has(r.stepId) &&
      !(Date.parse(created.get(r.key) ?? '') > Date.parse(was.publishedAt))).map(r => r.key);
  };
  const props: FlowSendSheetProps = { store, tasks, repeats, imports, close() {} };
  try {
    if (task) {
      props.taskId = task.id;
      const data = { task, tasks, imports };
      const base = taskToFlowV14(data, { lineIds: lines });
      const options: TaskToFlowOptions = { rowsOff: excluded(base.rows) };
      if (!('anchors' in was) && base.first) options.basis = 'none';
      props.initialTaskOptions = options;
      return { props, draft: taskToFlowV14(data, { ...options, lineIds: lines }).draft };
    }
    if (!folder) return;
    props.folder = folder;
    const run = imports.find(i => i.folderId === folder.id && !i.undone);
    const sections = (run?.flow as { ext?: { sections?: unknown } })?.ext?.sections;
    if (Array.isArray(sections)) props.sections = sections;
    props.series = series?.filter(x => !x.deleted_at && x.folder_id === folder.id);
    try { props.origin = planSendOrigin(planSourceBox(window.localStorage, store.deviceId).get(folder.id)); }
    catch { props.origin = null; }
    const data = { ...props, folder };
    const base = folderToFlowV14(data, { lineIds: lines, memo: false, extras: false });
    const options: FolderToFlowOptions = { memo: false, extras: false, rowsOff: excluded(base.rows) };
    if (base.shape === 'dates') {
      if (!('anchors' in was)) options.basis = 'none';
      else if (was.anchor === 'last') options.basis = 'last';
    }
    // Don't opt a private memo, place or link back in. Respect individual exclusions of the two
    // public-by-default values too. The identical options go into the actual send sheet.
    options.valuesOff = base.rows.flatMap(row => {
      const original = row.stepId && ids.get(row.stepId);
      if (!original) return [];
      return row.values.filter(v => (v.kind === 'supplies' || v.kind === 'duration') &&
        !original.description.includes(v.kind === 'supplies' ? '준비물: ' : '걸리는 시간: ')).map(v => v.id);
    });
    props.initialOptions = options;
    return { props, draft: folderToFlowV14(data, { ...options, lineIds: lines }).draft };
  } catch {
    // Never substitute a raw folder or an unfiltered payload for a failed comparison.
    return { props, draft: null };
  }
}

// Do not send a structural or schedule edit from this entry, even on an older send sheet.
export function sameAddressBlock(was: FlowDraftV14, next: FlowDraftV14) {
  const pending = linkPending(was, next);
  if (!pending) return '이미 보낸 내용과 같아요.';
  if (pending.stepsChanged || (placeNumbered(was.steps) && was.steps.some((s, i) => s.title !== next.steps[i].title))) {
    return '단계가 달라졌어요. 기존 링크를 유지하려면 글만 고쳐 주세요.';
  }
  const structure = (d: FlowDraftV14) => ({
    ...d, title: '', summary: '', page: null,
    steps: d.steps.map(s => ({ ...s, title: '', description: '', completion: '', caution: '', sourceUrl: '',
      subchecks: s.subchecks.map(c => ({ ...c, title: '' })) })),
  });
  if (was.anchor !== next.anchor || linkPending(structure(was), structure(next))) {
    return '날짜나 단계 구성이 바뀌었어요. 같은 주소에는 글만 보낼 수 있어요.';
  }
  return null;
}
