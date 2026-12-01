// 옮기기 v2 (preview accounts): how a lifted line looks while it moves — the short buzz, the ghost that follows the finger
// ("⋮⋮ 장보기 · 끄는 중" / "3개 옮기는 중"), the list scrolling at its edges — plus the drop words and the repeat-line
// notice. Loaded with the preview parts (v4-parts), never on the first load; gestures.ts runs without it until then.
import { REPEAT_DRAG_NOTE, REPEAT_DRAG_TAG, dropLabel } from '../../../../lib/flow/task-unit/actions/move-v2-select';
import { LIFT_VIBRATE_MS } from '../../../../lib/flow/task-unit/actions/move-v2';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { Destination } from '../../../../lib/flow/task-unit/actions/commands';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { DragView } from './gestures';
import { snack } from '../today/preview-context';
// 묶음 5: the menu's '다른 할 일 아래로' sheet and '폴더 바꾸기' 찾기 창 ride in this kit, so TaskActions (first load) reaches
// them through the shared preview chunk without a v4-parts entry of their own.
import { UnderSheet } from './UnderSheet';
import { MoveConfirmSheet } from './MoveConfirmSheet';
import { chosenDatePreview, chosenFolderPreview } from './under-pick';
import { FolderFind } from '../line/FolderPicker';

function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** The view for one list (scope); count: how many lines the drag takes. */
export function dragView(scope: HTMLElement, store: TuStore, count: (id: string) => number): DragView {
  let ghost: HTMLElement | null = null, scroller: HTMLElement | null = null, frame = 0, again = () => {};
  let y = 0;
  // Near the list's top or bottom edge the list scrolls while the finger rests there (mockup ①: another day below).
  const edge = () => {
    frame = 0; if (!scroller) return;
    const whole = scroller === document.scrollingElement || scroller === document.documentElement;
    const r = whole ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect(), band = 56;
    const step = y < r.top + band ? -Math.ceil((r.top + band - y) / 5) : y > r.bottom - band ? Math.ceil((y - r.bottom + band) / 5) : 0;
    if (!step) return;
    const before = scroller.scrollTop; scroller.scrollTop += step;
    if (scroller.scrollTop !== before) { again(); frame = requestAnimationFrame(edge); }
  };
  return {
    lift(source, id, atY, body, rehit) {
      again = rehit; y = atY;
      if (body) {
        try { navigator.vibrate?.(LIFT_VIBRATE_MS); } catch { /* no vibration on this device */ }
        const active = document.activeElement; if (active instanceof HTMLElement && source.contains(active)) active.blur();
        window.getSelection()?.removeAllRanges();
      }
      scroller = scrollerOf(source);
      const box = source.getBoundingClientRect(), n = count(id);
      ghost = document.createElement('div'); ghost.dataset.tuGhost = '';
      const name = document.createElement('span'); name.textContent = '⋮⋮ ' + (store.getTask(id)?.title.trim() || '제목 없음');
      const tag = document.createElement('small'); tag.textContent = n > 1 ? n + '개 옮기는 중' : '끄는 중';
      ghost.append(name, tag);
      Object.assign(ghost.style, { left: box.left + 12 + 'px', width: Math.max(160, box.width - 24) + 'px', top: atY - 22 + 'px' });
      scope.append(ghost);
    },
    move(nx, ny) {
      y = ny;
      if (ghost) {
        ghost.style.top = ny - 22 + 'px';
        // Over the PC time grid, its own preview shows the block; the ghost steps aside.
        ghost.style.visibility = document.elementFromPoint(nx, ny)?.closest('[data-v4-time-panel]') ? 'hidden' : '';
      }
      if (!frame) frame = requestAnimationFrame(edge);
    },
    stop() { ghost?.remove(); ghost = null; cancelAnimationFrame(frame); frame = 0; scroller = null; again = () => {}; },
  };
}

/** What the list's gestures get once the preview parts are loaded. */
export const moveV2Kit = {
  dragView,
  label: (target: Destination, store: TuStore) => dropLabel(target, store, localToday()),
  locked: (row: HTMLElement) => {
    row.dataset.tuDragLocked = REPEAT_DRAG_TAG;
    setTimeout(() => delete row.dataset.tuDragLocked, 2400);
    snack({ text: REPEAT_DRAG_NOTE });
  },
  UnderSheet,
  FolderFind,
  // 묶음 3 Codex r1 FIX 3: the [고르기] bar's 날짜 · 폴더 show what changes first.
  MoveConfirmSheet,
  chosenDatePreview,
  chosenFolderPreview,
};
export type MoveV2Kit = typeof moveV2Kit;
