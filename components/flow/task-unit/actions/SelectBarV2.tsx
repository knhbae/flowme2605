'use client';
// 옮기기 v2 (11/27 결정, mockup ② · 2. PC): the bars while lines are chosen on 오늘 — preview accounts only, loaded with the
// preview parts. Phone: "N개 고름 · 모두 고르기 · 취소" on top and 날짜 · 폴더 · 하위로 · 지우기 over the tab bar; wide screens:
// one bar with the hint "Shift 범위 · Ctrl(Cmd) 추가". Each action is one existing command; the shared 5-second notice
// carries 되돌리기 (store.undo of that command). 지우기 asks nothing: the tasks go to 복구함.
// 폴더 고르기 v1 (12/1): '폴더' opens the shared 찾기 창 ("N개를 폴더로 옮기기 · 날짜는 그대로예요"), imported Flow folders left
// out as before; a folder made there takes the chosen lines at once.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { transferTasks } from '../../../../lib/flow/task-unit/actions/commands';
import { freezeDeleteAsk, sameSelection, type DeleteAsk } from '../../../../lib/flow/task-unit/actions/delete-ask';
import {
  DELETE_SUB, deleteChosenOps, doneChosenOps, folderChosenOps, selectBar, selectSnackText,
} from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { FolderFind } from '../line/FolderPicker';
import { snack, type Snack } from '../today/preview-context';
import { chosenDoneSnack } from './parent-done-snack';
import s from './move-v2.module.css';
// 묶음 5 (결정 #7): 하위로 opens the same '다른 할 일 아래로' sheet as the menu (pick → what changes → one button).
import { UnderSheet } from './UnderSheet';
// 묶음 3 Codex r1 FIX 3: 폴더 (and 날짜, through TaskActions) show what changes first, like 하위로.
import { MoveConfirmSheet } from './MoveConfirmSheet';
import { chosenFolderPreview, type UnderPreview } from './under-pick';
import { weekPickPeriod } from './week-pick';

export function SelectBarV2({ store, selected, setSelected, order, cancel, moveDate, weekMove }: {
  store: TuStore; selected: ReadonlySet<string>; setSelected: (next: Set<string>) => void; order: () => string[];
  cancel: () => void; moveDate: (ids: string[]) => void;
  weekMove?: (ids:string[],period:ReturnType<typeof weekPickPeriod>)=>void;
}) {
  const [step, setStep] = useState<'bar' | 'folder' | 'sub'>('bar');
  // 일정 줄 (Codex 3차 FIX 3, 원칙 C): 지우기 with 일정 under the chosen ones asks like one line's 지우기 (how many kept).
  // Codex 5차 FIX 2: the selection at the [지우기] press, frozen; the 지우기 창 reads only this.
  const [eventAsk, setEventAsk] = useState<DeleteAsk | null>(null);
  // Codex 4차 FIX 5 (G-02): the sheet and its keep command load when first asked for.
  const [eventKit, setEventKit] = useState<typeof import('./EventDeleteSheet') | null>(null);
  const [error, setError] = useState('');
  const [displayDay, setDisplayDay] = useState(localToday);
  const [confirm, setConfirm] = useState<{ preview: UnderPreview; go: () => Promise<void> } | null>(null);
  const allFolders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const busy = useRef(false);
  // Re-read the list for delayed confirmations too. Selection is never a source of extra rows.
  const liveIds = () => order().filter(id => {
    const row = store.getTask(id);
    return selected.has(id) && row && !row.deleted_at && !row.delete_batch;
  });
  const ids = liveIds();
  function atTap() {
    const current = liveIds();
    const dropped = selected.size - current.length;
    if (dropped > 0) {
      setSelected(new Set(current));
      snack({text: dropped + '개는 다른 기기에서 바뀌어 뺐어요'});
    }
    return current;
  }
  useEffect(() => {
    if (busy.current) return;
    const current = atTap();
    if (!current.length) { setStep('bar'); setConfirm(null); setEventAsk(null); }
  }, [tasks, selected]);
  const bar = selectBar(store, ids);
  const titles = (list: readonly string[]) => list.map(id => store.getTask(id)?.title ?? '');
  const allOn = (() => { const all = order(); return all.length > 0 && all.every(id => selected.has(id)); })();

  async function commit(make: () => TuOp[] | null, text: string, sub?: string, notice: (ops: TuOp[], base: Snack) => Snack = (_, base) => base) {
    if (busy.current || store.readOnly) return;
    let ops: TuOp[] | null;
    try { ops = make(); } catch (e) { setError(e instanceof RangeError ? e.message : '바꾸지 못했어요.'); return; }
    if (!ops) { setError('그 할 일 아래로는 넣을 수 없어요.'); return; }
    if (!ops.length) { cancel(); return; }
    busy.current = true;
    try {
      await store.commitOps(ops);
      snack(notice(ops, { text, sub, undo: { firstOpId: ops[0].opId } }));
      cancel();
    } catch { setError('저장하지 못했어요. 다시 해 주세요.'); } finally { busy.current = false; }
  }

  // The selection as of the latest draw, for a 창 that finishes loading after the press.
  const liveNow = useRef(liveIds);
  liveNow.current = atTap;
  const allTop = ids.every(id => !store.getTask(id)?.parent_id);
  const n = bar.count;
  const period = weekMove ? weekPickPeriod(displayDay) : null;
  const toggleAll = () => setSelected(allOn ? new Set() : new Set(order()));

  return <div data-tu-action-bar="" data-tu-select-v2={step}>
    <div className={s.top} role="region" aria-label="고르기">
      <b aria-live="polite">{n + '개 고름'}</b>
      {step === 'bar' && <button type="button" data-v2-all="" onClick={toggleAll}>{allOn ? '모두 해제' : '모두 고르기'}</button>}
      <button type="button" data-v2-cancel="" onClick={cancel}>취소</button>
    </div>
    {/* Codex 합친 후보 r2 FIX 2: while 하위로 or the 폴더 preview is open the bar steps aside, so it never covers the
        preview's one button (phone 390: the bar from y 791 sat over the button at 780~828). */}
    {step !== 'sub' && !confirm && <div className={s.bar} role="toolbar" aria-label="고른 할 일" data-week-actions={weekMove ? '' : undefined}>
      <b className={s.count}>{n}개 고름</b>
      {period && weekMove && <>
        <button type="button" className={s.wideAll} onClick={toggleAll}>{allOn ? '모두 해제' : '모두 고르기'}</button>
        <button type="button" data-v2-act="week" disabled={!n || store.readOnly} onClick={() => {
          const day=localToday(), current=weekPickPeriod(day);
          if(current.label!==period.label){
            setDisplayDay(day);setError('날짜가 바뀌었어요. 기간을 확인하고 다시 눌러 주세요.');return;
          }
          const live = atTap();
          if (live.length) { setError(''); weekMove(live, current); }
        }}>{period.label}</button>
      </>}
      <button type="button" data-v2-act="date" disabled={!bar.enabled.date || store.readOnly} title={bar.why ?? undefined}
        onClick={() => moveDate(atTap())}><span aria-hidden="true">📅</span>날짜</button>
      {bar.subsOnly
        // 12/4 rule A (mockup subtask-rule-a-v2 s9): only 하위 할 일 chosen — 날짜 · 끝냄 · 지우기.
        ? <button type="button" data-v2-act="done" disabled={!bar.enabled.done || store.readOnly}
          // 12/4 rule A: a task it ends with 하위 할 일 still open (not chosen) gets one notice with [같이 끝내기].
          onClick={() => { const ids = atTap(); if (ids.length) void commit(() => doneChosenOps(store, ids, localToday()), selectSnackText('done', titles(ids)), undefined,
            (ops, base) => chosenDoneSnack(store, ids, ops, base)); }}><span aria-hidden="true">✓</span>끝냄</button>
        : <>
          <button type="button" data-v2-act="folder" disabled={!bar.enabled.folder || store.readOnly} onClick={() => { setError(''); if (atTap().length) setStep('folder'); }}><span aria-hidden="true">📁</span>폴더</button>
          <button type="button" data-v2-act="sub" disabled={!bar.enabled.sub || store.readOnly}
            onClick={() => { setError(''); if (atTap().length) setStep('sub'); }}><span aria-hidden="true">↳</span>하위로</button>
        </>}
      <button type="button" className={s.del} data-v2-act="delete" disabled={!bar.enabled.delete || store.readOnly}
        onClick={() => { const ids = atTap(); if (!ids.length) return;
          const ask = freezeDeleteAsk(store.getTasks(), ids);
          // Opened only if the selection is still the one pressed on (it may change while the 창 loads).
          if (ask.events) void import('./EventDeleteSheet').then(m => { setEventKit(m); if (sameSelection(ask, liveNow.current())) setEventAsk(ask); }, () => setError('저장하지 못했어요. 다시 해 주세요.')); else void commit(() => deleteChosenOps(store, ids), selectSnackText('delete', titles(ids)), DELETE_SUB); }}><span aria-hidden="true">✕</span>지우기</button>
      <button type="button" className={s.clear} onClick={cancel}>해제</button>
      <span className={s.hint}>Shift 범위 · Ctrl(Cmd) 추가</span>
      {weekMove && error && <p role="alert" className={s.error}>{error}</p>}
    </div>}
    {error && (!weekMove || step === 'sub' || confirm) && <p role="alert" className={s.error}>{error}</p>}
    {eventAsk && eventKit && <eventKit.EventDeleteSheet title={titles(eventAsk.ids)[0] ?? ''} count={eventAsk.ids.length} events={eventAsk.events} escape close={() => setEventAsk(null)}
      keep={() => { const ask = eventAsk; setEventAsk(null); if (!sameSelection(ask, atTap())) return; void commit(() => eventKit.deleteKeepingEvents(store, ask.ids), selectSnackText('delete', titles(ask.ids)) + ' · 일정 ' + ask.events + '개는 남겼어요', DELETE_SUB); }}
      all={() => { const ask = eventAsk; setEventAsk(null); if (!sameSelection(ask, atTap())) return; void commit(() => deleteChosenOps(store, ask.ids), selectSnackText('delete', titles(ask.ids)), DELETE_SUB); }} />}
    {step === 'sub' && <UnderSheet store={store} ids={ids} currentIds={atTap} close={() => setStep('bar')} done={cancel} />}
    {confirm && <MoveConfirmSheet title={n + '개를 폴더로 옮기기'} preview={confirm.preview} go={confirm.go} close={() => setConfirm(null)} />}
    {step === 'folder' && <FolderFind folders={allFolders} tasks={tasks} title={n + '개를 폴더로 옮기기'} sub="날짜는 그대로예요." noSource allowNone={allTop}
      store={store} anchor={typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('[data-v2-act="folder"]')}
      close={() => setStep('bar')}
      pick={(folderId, made) => {
        setStep('bar');
        const ids = atTap();
        if (!ids.length) return;
        const go = async () => {
          const live = new Set(liveNow.current());
          const kept = ids.filter(id => live.has(id));
          if (!kept.length) return;
          const name = folderId === null ? '폴더 없음' : made?.title ?? store.getFolders().find(f => f.id === folderId)?.title ?? '';
          await commit(() => folderId === null ? transferTasks(store, kept, { folderId: null }, 'move')
            : folderChosenOps(store, kept, folderId, localToday()), selectSnackText('folder', titles(kept), name));
        };
        let preview: UnderPreview;
        try { preview = chosenFolderPreview(store, ids, folderId, made?.title); } catch { void go(); return; }
        setConfirm({ preview, go: async () => { setConfirm(null); await go(); } });
      }} />}
  </div>;
}
