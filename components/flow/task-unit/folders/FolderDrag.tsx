'use client';
// 옮기기 v2 ③ (11/27 결정: 폴더를 다른 폴더에 놓으면 '안으로 넣기'와 '합치기'): a folder card on the folder tab is lifted by
// a still 0.45 s press (phone, short buzz) or a mouse drag, and dropped on another card. The sheet offers '합치기' (organize
// v1's merge, one command, 5-second 되돌리기) and shows '안으로 넣기', which waits for a folder.parent operation and a
// server change. The cards' order comes from the journey list (pinned · deadline · activity), so no order line here.
// Preview accounts only (inside the folder list, loaded with the preview parts).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { mergeCounts } from '../../../../lib/flow/task-unit/actions/organize';
import { LIFT_VIBRATE_MS, LONG_PRESS_MS, PRESS_SLOP_PX } from '../../../../lib/flow/task-unit/actions/move-v2';
import { folderDropChoice, folderDropMergeOps, folderMergeText } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { eulReul } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';
import sheetStyles from '../today/TuToday.module.css';
import s from './organize.module.css';

const CARD = '[data-v4-folder-card]';
type Drop = { source: string; target: string };

/** Listens on the folder list for a card dragged onto another card; returns the drop waiting for its sheet. */
export function useFolderDrag(list: RefObject<HTMLElement | null>, store: TuStore): [Drop | null, () => void] {
  const [drop, setDrop] = useState<Drop | null>(null);
  useEffect(() => {
    const root = list.current;
    if (!root || store.readOnly) return;
    let press: { id: string; card: HTMLElement; x: number; y: number; mouse: boolean; lifted: boolean } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined, mark: HTMLElement | null = null, ghost: HTMLElement | null = null, swallowUntil = 0;
    const unmark = () => { if (mark) { delete mark.dataset.tuDrop; delete mark.dataset.tuDropLabel; } mark = null; };
    const stop = () => {
      clearTimeout(timer); unmark(); ghost?.remove(); ghost = null;
      if (press) delete press.card.dataset.tuLifted;
      press = null;
    };
    const lift = () => {
      if (!press) return;
      press.lifted = true; press.card.dataset.tuLifted = 'true';
      if (!press.mouse) try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration */ }
      window.getSelection()?.removeAllRanges();
      const box = press.card.getBoundingClientRect();
      ghost = document.createElement('div'); ghost.dataset.tuGhost = '';
      const name = document.createElement('span'); name.textContent = '⋮⋮ ' + (store.getFolders().find(f => f.id === press!.id)?.title ?? '');
      const tag = document.createElement('small'); tag.textContent = '끄는 중';
      ghost.append(name, tag);
      Object.assign(ghost.style, { left: box.left + 12 + 'px', width: Math.max(160, box.width - 24) + 'px', top: press.y - 22 + 'px' });
      root.append(ghost);
    };
    const cardAt = (x: number, y: number) => {
      const card = document.elementFromPoint(x, y)?.closest<HTMLElement>(CARD) ?? null;
      return card && root.contains(card) && card !== press?.card ? card : null;
    };
    const begin = (target: EventTarget | null, x: number, y: number, mouse: boolean) => {
      stop();
      const card = target instanceof Element ? target.closest<HTMLElement>(CARD) : null, id = card?.dataset.v4FolderCard;
      if (!card || !id) return;
      press = { id, card, x, y, mouse, lifted: false };
      if (!mouse) timer = setTimeout(lift, LONG_PRESS_MS);
    };
    const track = (x: number, y: number, e: Event) => {
      if (!press) return;
      const far = Math.hypot(x - press.x, y - press.y) >= PRESS_SLOP_PX;
      if (!press.lifted) {
        if (press.mouse && far) lift();
        else if (far) { stop(); return; }
        else return;
      }
      if (e.cancelable) e.preventDefault();
      if (ghost) ghost.style.top = y - 22 + 'px';
      const next = cardAt(x, y);
      if (next !== mark) { unmark(); if (next) { next.dataset.tuDrop = 'true'; next.dataset.tuDropLabel = '여기에 놓기'; } mark = next; }
    };
    const finish = (x: number, y: number, e?: Event) => {
      if (!press) return;
      const p = press;
      if (p.lifted) {
        const target = cardAt(x, y)?.dataset.v4FolderCard;
        if (target) setDrop({ source: p.id, target });
        swallowUntil = Date.now() + 400;
        if (!p.mouse && e?.cancelable) e.preventDefault();
      }
      stop();
    };
    const touchStart = (e: TouchEvent) => { if (e.touches.length !== 1) { stop(); return; } begin(e.target, e.touches[0].clientX, e.touches[0].clientY, false); };
    const touchMove = (e: TouchEvent) => { if (e.touches.length === 1) track(e.touches[0].clientX, e.touches[0].clientY, e); };
    const touchEnd = (e: TouchEvent) => { const t = e.changedTouches[0]; if (t) finish(t.clientX, t.clientY, e); };
    const down = (e: PointerEvent) => { if (e.pointerType === 'mouse' && e.button === 0) begin(e.target, e.clientX, e.clientY, true); };
    const move = (e: PointerEvent) => { if (press?.mouse) track(e.clientX, e.clientY, e); };
    const up = (e: PointerEvent) => { if (press?.mouse) finish(e.clientX, e.clientY); };
    // The card's own click (open the folder) does not follow a drag.
    const click = (e: MouseEvent) => { if (Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); swallowUntil = 0; } };
    const context = (e: Event) => { if (press && !press.mouse) e.preventDefault(); };
    root.addEventListener('touchstart', touchStart, { passive: true }); root.addEventListener('touchmove', touchMove, { passive: false });
    root.addEventListener('touchend', touchEnd); root.addEventListener('touchcancel', stop);
    root.addEventListener('pointerdown', down); root.addEventListener('contextmenu', context); root.addEventListener('click', click, true);
    root.addEventListener('dragstart', context);
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('blur', stop);
    return () => {
      stop();
      root.removeEventListener('touchstart', touchStart); root.removeEventListener('touchmove', touchMove);
      root.removeEventListener('touchend', touchEnd); root.removeEventListener('touchcancel', stop);
      root.removeEventListener('pointerdown', down); root.removeEventListener('contextmenu', context); root.removeEventListener('click', click, true);
      root.removeEventListener('dragstart', context);
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('blur', stop);
    };
  }, [list, store]);
  return [drop, () => setDrop(null)];
}

/** The sheet after a drop: '안으로 넣기' (not yet) and '합치기' with the name to keep. */
export function FolderDropSheet({ store, drop, published, close }: { store: TuStore; drop: Drop; published: ReadonlySet<string>; close: () => void }) {
  const choice = folderDropChoice(store, drop.source, drop.target, published);
  const [keep, setKeep] = useState(choice?.names[0] ?? '');
  const [error, setError] = useState('');
  const busy = useRef(false);
  if (!choice) return null;
  const [targetName, sourceName] = choice.names, c = mergeCounts(store, [drop.source]);
  async function merge() {
    if (busy.current || !choice?.merge.ok) return;
    busy.current = true;
    try {
      const ops = folderDropMergeOps(store, drop.source, drop.target, keep, published);
      if (ops.length) { await store.commitOps(ops); snack({ text: folderMergeText(sourceName, keep), undo: { firstOpId: ops[0].opId } }); }
      close();
    } catch (e) { setError(e instanceof RangeError ? e.message : '합치지 못했어요.'); } finally { busy.current = false; }
  }
  return <div className={sheetStyles.overlay} onClick={close}>
    <section className={sheetStyles.sheet + ' ' + s.sheet} role="dialog" aria-modal="true" aria-label="폴더 놓기" data-v2-folder-drop="" onClick={e => e.stopPropagation()}>
      <h2>‘{sourceName}’{eulReul(sourceName)} ‘{targetName}’에</h2>
      <button type="button" disabled data-v2-nest="">안으로 넣기</button>
      <p className={s.why}>{choice.nest.why}</p>
      <p className={s.lbl}>합치기 · 남길 이름</p>
      <div className={s.seg} role="group" aria-label="남길 이름">{[targetName, sourceName].map(n => <button type="button" key={n} aria-pressed={keep === n}
        onClick={() => setKeep(n)}>{n}</button>)}</div>
      <p>‘{sourceName}’의 할 일 <b>{c.tasks}개</b>{c.done ? '(끝낸 일 ' + c.done + '개 포함)' : ''}가 <b>{keep}</b> 폴더로 옮겨 가요. ‘{sourceName}’ 폴더는 복구함으로 가요.</p>
      {choice.merge.why && <p className={s.why}>{choice.merge.why}</p>}
      {error && <p role="alert" className={s.why}>{error}</p>}
      <div className={s.acts}><button type="button" onClick={close}>취소</button>
        <button type="button" className={s.pri} disabled={!choice.merge.ok} data-v2-merge="" onClick={() => void merge()}>합치기</button></div>
    </section></div>;
}
