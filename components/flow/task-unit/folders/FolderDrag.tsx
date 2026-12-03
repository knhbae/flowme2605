'use client';
// 옮기기 v2 ③ (11/27 결정: 폴더를 다른 폴더에 놓으면 '안으로 넣기'와 '합치기'): a folder card on the folder tab is lifted by
// a still 0.45 s press (phone, short buzz) or a mouse drag, and dropped on another card. Step 1: a plain merge confirmation
// ("업무에 합칠까요?", the name to keep, organize v1's merge as one command, 5-second 되돌리기).
// Step 2 (not built): '안으로 넣기' beside 합치기, once a folder.parent operation and its server change exist.
// 11/30 사용자 "추천안으로": the order is the user's. With the list in its own order (보기 › 정렬 '순서'), the top or
// bottom quarter of a card is an order line (one folder.set sort_key, 5-second 되돌리기); the middle half is 합치기.
// 📌 folders keep their automatic order on top, so they take no order line.
// Preview accounts only (inside the folder list, loaded with the preview parts).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { mergeCounts } from '../../../../lib/flow/task-unit/actions/organize';
import { LIFT_VIBRATE_MS, LONG_PRESS_MS, PRESS_SLOP_PX } from '../../../../lib/flow/task-unit/actions/move-v2';
import {
  FOLDER_ORDER_TEXT, folderDropChoice, folderDropMergeOps, folderMergeText, folderReorderOps, folderZone, type FolderZone,
} from '../../../../lib/flow/task-unit/actions/move-v2-select';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';
import sheetStyles from '../today/TuToday.module.css';
import s from './organize.module.css';
import { useSheet } from '../today/sheet-focus';

const CARD = '[data-v4-folder-card]';
/** How far below the finger the dragged folder's ghost rides. */
export const GHOST_BELOW = 18;
type Drop = { source: string; target: string };

/**
 * Listens on the folder list for a card dragged onto another card; returns the drop waiting for its sheet. reorder: the
 * list shows the user's order, so a card's edges move the folder there.
 */
export function useFolderDrag(list: RefObject<HTMLElement | null>, store: TuStore, reorder: boolean): [Drop | null, () => void] {
  const [drop, setDrop] = useState<Drop | null>(null);
  useEffect(() => {
    const root = list.current;
    if (!root || store.readOnly) return;
    let press: { id: string; card: HTMLElement; x: number; y: number; mouse: boolean; lifted: boolean } | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined, mark: HTMLElement | null = null, ghost: HTMLElement | null = null, swallowUntil = 0;
    let zone: FolderZone = 'inside';
    const unmark = () => { if (mark) { delete mark.dataset.tuDrop; delete mark.dataset.tuDropLabel; delete mark.dataset.tuDropEdge; } mark = null; };
    const pinned = (id: string | undefined) => !!store.getFolders().find(f => f.id === id)?.pinned;
    // Where on the card: its edges are an order line only when the list shows the user's order and neither is 📌.
    const zoneAt = (card: HTMLElement, y: number): FolderZone => {
      const r = card.getBoundingClientRect(), z = folderZone(y - r.top, r.height);
      return z !== 'inside' && reorder && !pinned(press?.id) && !pinned(card.dataset.v4FolderCard) ? z : 'inside';
    };
    const reorderNow = (source: string, target: string, where: Exclude<FolderZone, 'inside'>) => {
      let ops;
      try { ops = folderReorderOps(store, source, target, where); } catch (e) { snack({ text: e instanceof RangeError ? e.message : '옮기지 못했어요.' }); return; }
      if (!ops.length) return;
      const first = ops[0].opId;
      store.commitOps(ops).then(() => snack({ text: FOLDER_ORDER_TEXT, undo: { firstOpId: first } }), () => snack({ text: '저장하지 못했어요. 다시 해 주세요.' }));
    };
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
      // The ghost rides below the finger on the card's left, narrow, so the place's words (top right of the card:
      // '여기로 순서 바꾸기', '합치기') stay readable (Codex r2 #2).
      Object.assign(ghost.style, { left: box.left + 12 + 'px', width: Math.min(180, Math.round(box.width * 0.45)) + 'px', top: press.y + GHOST_BELOW + 'px' });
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
      if (ghost) ghost.style.top = y + GHOST_BELOW + 'px';
      const next = cardAt(x, y), z = next ? zoneAt(next, y) : 'inside';
      if (next !== mark || z !== zone) {
        unmark(); zone = z;
        if (next) {
          next.dataset.tuDrop = 'true';
          if (z === 'inside') next.dataset.tuDropLabel = '합치기'; else { next.dataset.tuDropEdge = z; next.dataset.tuDropLabel = '여기로 순서 바꾸기'; }
        }
        mark = next;
      }
    };
    const finish = (x: number, y: number, e?: Event) => {
      if (!press) return;
      const p = press;
      if (p.lifted) {
        const card = cardAt(x, y), target = card?.dataset.v4FolderCard, z = card ? zoneAt(card, y) : 'inside';
        if (target && z !== 'inside') reorderNow(p.id, target, z);
        else if (target) setDrop({ source: p.id, target });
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
    // The card's own click (open the folder) does not follow a drag. Only a card's: a tap in the sheet that just opened
    // (the name to keep) goes through (Codex r1 #3).
    const click = (e: MouseEvent) => {
      if (Date.now() >= swallowUntil || !(e.target instanceof Element) || !e.target.closest(CARD)) return;
      e.preventDefault(); e.stopPropagation(); swallowUntil = 0;
    };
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
  }, [list, store, reorder]);
  return [drop, () => setDrop(null)];
}

/** The merge confirmation after a drop, with the name to keep. */
export function FolderDropSheet({ store, drop, published, close }: { store: TuStore; drop: Drop; published: ReadonlySet<string>; close: () => void }) {
  const choice = folderDropChoice(store, drop.source, drop.target, published);
  const [keep, setKeep] = useState(choice?.names[0] ?? '');
  const [error, setError] = useState('');
  const busy = useRef(false), box = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard.
  useSheet(box);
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
    <section ref={box} className={sheetStyles.sheet + ' ' + s.sheet} role="dialog" aria-modal="true" aria-label="폴더 합치기" data-v2-folder-drop="" onClick={e => e.stopPropagation()}>
      <h2>{targetName}에 합칠까요?</h2>
      <p className={s.lbl}>남길 이름</p>
      <div className={s.seg} role="group" aria-label="남길 이름">{[targetName, sourceName].map(n => <button type="button" key={n} aria-pressed={keep === n}
        onClick={() => setKeep(n)}>{n}</button>)}</div>
      <p>‘{sourceName}’의 할 일 <b>{c.tasks}개</b>{c.done ? '(끝낸 일 ' + c.done + '개 포함)' : ''}가 <b>{keep}</b> 폴더로 옮겨 가요. ‘{sourceName}’ 폴더는 휴지통으로 가요.</p>
      {choice.merge.why && <p className={s.why}>{choice.merge.why}</p>}
      {error && <p role="alert" className={s.why}>{error}</p>}
      <div className={s.acts}><button type="button" onClick={close}>취소</button>
        <button type="button" className={s.pri} disabled={!choice.merge.ok} data-v2-merge="" onClick={() => void merge()}>합치기</button></div>
    </section></div>;
}
