'use client';
// 옮기기 v2 (11/27 결정, mockup ② · 2. PC): the bars while lines are chosen on 오늘 — preview accounts only, loaded with the
// preview parts. Phone: "N개 고름 · 모두 고르기 · 취소" on top and 날짜 · 폴더 · 하위로 · 지우기 over the tab bar; wide screens:
// one bar with the hint "Shift 범위 · Ctrl(Cmd) 추가". Each action is one existing command; the shared 5-second notice
// carries 되돌리기 (store.undo of that command). 지우기 asks nothing: the tasks go to 복구함.
import { useEffect, useRef, useState } from 'react';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import {
  DELETE_SUB, deleteChosenOps, folderChosenOps, selectBar, selectSnackText, subChosenOps,
} from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import { snack } from '../today/preview-context';
import sheet from '../today/TuToday.module.css';
import s from './move-v2.module.css';

export function SelectBarV2({ store, selected, setSelected, order, cancel, moveDate }: {
  store: TuStore; selected: ReadonlySet<string>; setSelected: (next: Set<string>) => void; order: () => string[];
  cancel: () => void; moveDate: (ids: string[]) => void;
}) {
  const [step, setStep] = useState<'bar' | 'folder' | 'sub'>('bar');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const ids = order().filter(id => selected.has(id));
  for (const id of selected) if (!ids.includes(id)) ids.push(id);
  const bar = selectBar(store, ids);
  const titles = (list: readonly string[]) => list.map(id => store.getTask(id)?.title ?? '');
  const allOn = (() => { const all = order(); return all.length > 0 && all.every(id => selected.has(id)); })();

  async function commit(make: () => TuOp[] | null, text: string, sub?: string) {
    if (busy.current || store.readOnly) return;
    let ops: TuOp[] | null;
    try { ops = make(); } catch (e) { setError(e instanceof RangeError ? e.message : '바꾸지 못했어요.'); return; }
    if (!ops) { setError('그 할 일 아래로는 넣을 수 없어요.'); return; }
    if (!ops.length) { cancel(); return; }
    busy.current = true;
    try {
      await store.commitOps(ops);
      snack({ text, sub, undo: { firstOpId: ops[0].opId } });
      cancel();
    } catch { setError('저장하지 못했어요. 다시 해 주세요.'); } finally { busy.current = false; }
  }

  // 하위로: the next line tapped is the task they go under (the chosen lines themselves are not).
  const live = useRef({ ids, commit, titles });
  live.current = { ids, commit, titles };
  useEffect(() => {
    if (step !== 'sub') return;
    const pick = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || e.target.closest('[data-tu-action-bar],[role="dialog"]')) return;
      const id = e.target.closest<HTMLElement>('[data-tu-line]')?.dataset.tuLine;
      if (!id || !store.getTask(id)) return;
      e.preventDefault(); e.stopPropagation();
      const { ids: chosen, commit: run, titles: names } = live.current;
      if (chosen.includes(id)) return;
      void run(() => subChosenOps(store, chosen, id), selectSnackText('sub', names(chosen), store.getTask(id)?.title ?? ''));
    };
    window.addEventListener('click', pick, true);
    return () => window.removeEventListener('click', pick, true);
  }, [step, store]);

  const folders = store.getFolders().filter(f => !f.deleted_at && !f.source).sort(compareOrder);
  const allTop = ids.every(id => !store.getTask(id)?.parent_id);
  const n = bar.count;

  return <div data-tu-action-bar="" data-tu-select-v2={step}>
    <div className={s.top} role="region" aria-label="고르기">
      <b aria-live="polite">{step === 'sub' ? '위 할 일을 누르세요' : n + '개 고름'}</b>
      {step === 'bar' && <button type="button" data-v2-all="" onClick={() => setSelected(allOn ? new Set() : new Set(order()))}>{allOn ? '모두 해제' : '모두 고르기'}</button>}
      <button type="button" data-v2-cancel="" onClick={() => (step === 'sub' ? setStep('bar') : cancel())}>취소</button>
    </div>
    <div className={s.bar} role="toolbar" aria-label="고른 할 일">
      <b className={s.count}>{n}개 고름</b>
      <button type="button" data-v2-act="date" disabled={!bar.enabled.date || store.readOnly} title={bar.why ?? undefined}
        onClick={() => moveDate(ids)}><span aria-hidden="true">📅</span>날짜</button>
      <button type="button" data-v2-act="folder" disabled={!bar.enabled.folder || store.readOnly} onClick={() => { setError(''); setStep('folder'); }}><span aria-hidden="true">📁</span>폴더</button>
      <button type="button" data-v2-act="sub" disabled={!bar.enabled.sub || store.readOnly} aria-pressed={step === 'sub'}
        onClick={() => { setError(''); setStep(step === 'sub' ? 'bar' : 'sub'); }}><span aria-hidden="true">↳</span>하위로</button>
      <button type="button" className={s.del} data-v2-act="delete" disabled={!bar.enabled.delete || store.readOnly}
        onClick={() => void commit(() => deleteChosenOps(store, ids), selectSnackText('delete', titles(ids)), DELETE_SUB)}><span aria-hidden="true">✕</span>지우기</button>
      <button type="button" className={s.clear} onClick={cancel}>해제</button>
      <span className={s.hint}>Shift 범위 · Ctrl(Cmd) 추가</span>
    </div>
    {error && <p role="alert" className={s.error}>{error}</p>}
    {step === 'folder' && <div className={sheet.overlay + ' ' + s.over} onClick={() => setStep('bar')}>
      <section className={sheet.sheet} role="dialog" aria-modal="true" aria-label="폴더로 옮기기" onClick={e => e.stopPropagation()}>
        <h2>폴더로 옮기기</h2>
        <p className={s.note}>날짜는 그대로예요.</p>
        {folders.map(f => <button type="button" key={f.id} data-v2-folder={f.id}
          onClick={() => void commit(() => folderChosenOps(store, ids, f.id, localToday()), selectSnackText('folder', titles(ids), f.title))}>{f.title}</button>)}
        {allTop && <button type="button" data-v2-folder=""
          onClick={() => void commit(() => transferTasks(store, ids, { folderId: null }, 'move'), selectSnackText('folder', titles(ids), '폴더 없음'))}>폴더 없음</button>}
        <button type="button" onClick={() => setStep('bar')}>닫기</button>
      </section></div>}
  </div>;
}
