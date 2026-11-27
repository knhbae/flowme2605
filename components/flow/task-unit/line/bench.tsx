'use client';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { decide } from '../../../../lib/flow/task-unit/model/conflict';
import { newBatchId, newOpId } from '../../../../lib/flow/task-unit/model/ids';
import { compareOrder, rekey } from '../../../../lib/flow/task-unit/model/sort-key';
import { defaultPreferences } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuJournalEntry, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { titleOp } from './split-merge';
import { TuLineList } from './TuLineList';
import styles from './TuLine.module.css';

const date = '2099-11-18';
const deviceId = 'device-00000000-0000-4000-8000-000000000001';
const stableId = (n: number) => 'task-00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function benchStore(count: number): TuStore {
  const rows = new Map<string, TuTask>();
  const folders = new Map<string, TuFolder>();
  const journal = new Map<string, TuJournalEntry>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  const lineListeners = new Map<string, Set<() => void>>();
  let snapshot: readonly TuTask[] = [];
  let folderSnapshot:readonly TuFolder[]=[];
  const empty:readonly never[]=[];
  let seq = 0;
  function apply(ops: readonly TuOp[]) {
    const touched = new Set<string>();
    let structure = false;
    for (const op of ops) {
      const old = rows.get(op.id);
      const now = Date.now();
      const change = decide(old, op, deviceId, now, null, {seq: ++seq,
        getTask: id => rows.get(id), getFolder: id => folders.get(id)});
      if (change.row) { rows.set(op.id, change.row); touched.add(op.id); }
      if (change.folder) { folders.set(op.id, change.folder); folderSnapshot=[...folders.values()]; }
      if (op.kind !== 'task.set' || op.group !== 'title') structure = true;
    }
    if (structure) snapshot = [...rows.values()].filter(row => !row.deleted_at).sort(compareOrder);
    for (const id of touched) lineListeners.get(id)?.forEach(notify => notify());
    if (structure) listeners.forEach(notify => notify());
  }
  apply(rekey(count).map((sort_key, i) => ({kind: 'task.put', id: stableId(i + 1), opId: newOpId(), at: Date.now(),
    row: {title: '합성 할 일 ' + String(i + 1).padStart(3, '0'), sort_key, do_unit: 'day', do_date: date}})));
  function clearTimer(id: string) { clearTimeout(timers.get(id)); timers.delete(id); }
  function flush(id: string) {
    const entry = journal.get(id);
    if (!entry) return;
    journal.delete(id); clearTimer(id);
    const op = titleOp(id, rows.get(id), entry.text, entry.place, entry.base);
    if (op) apply([op]);
  }
  const set = (id: string) => ({id, opId: newOpId(), at: Date.now(), base: rows.get(id)?.seq ?? 0});
  const store: TuStore = {
    owner:'benchmark', deviceId, readOnly: false, getTask: id => rows.get(id), getTasks: () => snapshot,
    getDayRecords: () => empty, getFolders: () => folderSnapshot, getConflicts: () => empty,
    getRepeats:()=>empty,getOccurrences:()=>empty,getRecordNotes:()=>empty, getDayMemos:()=>empty,getSettings:()=>defaultPreferences,getHasUnsent:()=>journal.size>0,
    getDayMemoDrafts:()=>empty,editDayMemoDraft(){},async saveDayMemoDraft(){},
    async updateSettings(){},async putDayMemo(){},async updateDayMemo(){},async deleteDayMemo(){},async restoreDayMemo(){},async purgeExpired(){},
    getStatus: () => ({state: journal.size ? 'saving' : 'saved', count: journal.size}), getHeld: () => empty,getSyncNotice:()=>null,
    subscribeTask(id, notify) {
      const subscribers = lineListeners.get(id) ?? new Set();
      subscribers.add(notify); lineListeners.set(id, subscribers);
      return () => { subscribers.delete(notify); if (!subscribers.size) lineListeners.delete(id); };
    },
    subscribe(notify) { listeners.add(notify); return () => { listeners.delete(notify); }; },
    subscribeStatus: () => () => {}, beginEdit() {},
    noteInput(id, entry, composing) {
      clearTimer(id); journal.set(id, entry);
      if (!composing) timers.set(id, setTimeout(() => flush(id), 400));
    },
    endEdit: flush,
    async keepLegacyNote(){throw new Error('No draft storage in benchmark');},
    async commitRecordCommands(){throw new Error('Record sheets are unavailable in the line benchmark.');},
    getCommandReceipt:()=>undefined,
    getSavedNote:()=>({expected:null,text:''}),
    async resolveHeldNote(){throw new Error('Record sheets are unavailable in the line benchmark.');},
    async commitOps(ops, consumed) {
      if (consumed && journal.get(consumed.id) === consumed.entry) { clearTimer(consumed.id); journal.delete(consumed.id); }
      apply(ops);
    },
    async setTitle(id, title) { apply([{...set(id), kind: 'task.set', group: 'title', value: {title}}]); },
    async setDone(id, done, today) { apply([{...set(id), kind: 'task.set', group: 'done',
      value: {status: done ? 'done' : 'open', percent: done ? 100 : 0, done_on: done ? today : null}}]); },
    async setFolder(id, folder_id) { apply([{...set(id), kind: 'task.set', group: 'folder', value: {folder_id}}]); },
    async setMemo(id, memo) { apply([{...set(id), kind: 'task.set', group: 'memo', value: {memo}}]); },
    async moveTask(id, to, sort_key, today) { apply([{...set(id), kind: 'task.move', to, sort_key, today}]); },
    async putTask(id, row) { apply([{...set(id), kind: 'task.put', row}]); },
    async setProgress(id,percent,day){apply([{...set(id),kind:'record.put',day,percent}]);},
    async putFolder(id,title,sort_key,properties){apply([{...set(id),kind:'folder.put',row:{title,sort_key,...properties}}]);},
    async updateFolder(id,value){apply([{...set(id),base:folders.get(id)?.seq??0,kind:'folder.set',value}]);},
    async deleteFolder(id,withTasks){apply([{...set(id),base:folders.get(id)?.seq??0,kind:'folder.delete',withTasks,deleteBatch:newBatchId()}]);},
    async restoreFolder(id){apply([{...set(id),kind:'folder.restore'}]);},
    async deleteTasks(ids) { apply(ids.map(id => ({...set(id), kind: 'task.delete', deleteBatch: newBatchId()}))); },
    async restoreTasks(ids) { apply(ids.map(id => ({...set(id), kind: 'task.restore'}))); },
    canUndoCommand:()=>false,async undo() {}, async resolveConflict() {}, async retryHeld() {}, async discardHeld() {}, async retrySync() {},
  };
  return store;
}

export default function TuBench({count}: {count: number}) {
  const size = [300, 600, 1000].includes(count) ? count : 300;
  const store = useMemo(() => benchStore(size), [size]);
  const subscribe = useCallback((notify: () => void) => store.subscribe(notify), [store]);
  const read = useCallback(() => store.getTasks(), [store]);
  const rows = useSyncExternalStore(subscribe, read, read);
  const root = useRef<HTMLElement>(null);
  const [days, setDays] = useState(0);
  const middleId = stableId(Math.ceil(size / 2));
  const stats = useRef<HTMLOutputElement>(null);
  useLayoutEffect(() => {
    const bench = root.current!;
    let samples: number[] = [];
    const pending = new Set<number>();
    const record = (event: Event) => {
      if (!(event.target instanceof HTMLTextAreaElement) || event.target.dataset.tuTitle !== middleId) return;
      const start = event.timeStamp;
      const frame = requestAnimationFrame(() => {
        pending.delete(frame);
        const output = stats.current;
        if (!output) return;
        samples.push(performance.now() - start);
        const sorted = [...samples].sort((a, b) => a - b);
        const middle = (sorted.length - 1) / 2;
        const median = (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
        const max = sorted[sorted.length - 1];
        output.dataset.tuBenchSamples = String(samples.length);
        output.dataset.tuBenchMedian = median.toFixed(1);
        output.dataset.tuBenchMax = max.toFixed(1);
        output.textContent = samples.length + '회 · 중간값 ' + median.toFixed(1) + ' ms · 최댓값 ' + max.toFixed(1) + ' ms';
      });
      pending.add(frame);
    };
    bench.addEventListener('input', record, true);
    return () => { bench.removeEventListener('input', record, true); pending.forEach(cancelAnimationFrame); samples = []; };
  }, [middleId]);
  return <main ref={root} className={styles.bench}><header><h1>{size.toLocaleString('ko-KR')}줄 입력 시간</h1>
    <button type="button" onClick={() => {
      const el = root.current?.querySelector<HTMLTextAreaElement>('[data-tu-title="' + middleId + '"]');
      el?.scrollIntoView({block:'center'}); el?.focus({preventScroll:true});
    }}>가운데 줄에서 쓰기</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => {
      const field = document.activeElement;
      const before = field?.getBoundingClientRect().top;
      flushSync(() => setDays(n => n + 1));
      if (field instanceof HTMLTextAreaElement && before !== undefined) window.scrollBy(0, field.getBoundingClientRect().top - before);
    }}>위에 날짜 추가</button>
    <p><output ref={stats} className={styles.benchStats} data-tu-bench-samples="0">가운데 줄에 글을 쓰면 걸린 시간이 표시됩니다.</output></p>
    </header>
    {Array.from({length: days}, (_, i) => <p key={i}>지난 날짜 {days - i}</p>)}
    <TuLineList store={store} ids={rows.map(row => row.id)} place={{do_date: date, folder_id: null, parent_id: null}} />
  </main>;
}
