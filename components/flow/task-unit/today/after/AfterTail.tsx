'use client';
// 다음 할 일 v1 (12/5, mockup next-task-link-v1 ①④⑥): the tail under a top-level row that follows another or is followed by
// one ('→ 아이 데리고 오기 · 12:00', '← 아이 학원 데려다주기 다음'), and the same in a timetable block ('→ 12:00 데리고 오기', or
// a small →/← before the title of a block under 30 minutes). Pressing a tail: the other task's row on screen scrolls into view
// and glows for 2 s, else its 자세히 opens. A task just put in by the 다음 할 일 sheet glows the same way with '새로'.
// Lazy (v4-parts): DayBlock reaches AfterTail through v4Part; the done fold and the timetables are in the same chunk.
import { useSyncExternalStore } from 'react';
import { AFTER_TAIL_SHORT_MIN, afterGridText, afterMark, afterTails, afterTailWords }
  from '../../../../../lib/flow/task-unit/compute/after-tail';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { useOptionalTaskActions } from '../../actions/TaskActions';
import a from './After.module.css';

/** How long a row glows (and keeps '새로'). */
export const AFTER_FLASH_MS = 2000;

// ---------- '새로': the tasks just put in, for AFTER_FLASH_MS ----------
const fresh = new Set<string>();
const freshSubs = new Set<() => void>();
const subscribeFresh = (f: () => void) => { freshSubs.add(f); return () => { freshSubs.delete(f); }; };
function setFresh(id: string, on: boolean) {
  if (fresh.has(id) === on) return;
  if (on) fresh.add(id); else fresh.delete(id);
  freshSubs.forEach(f => f());
}

const escapeId = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/["\\]/g, '\\$&'));
/** The task's row now on screen: the list line first, then the done fold row, then a timetable block; never 자세히's own
 * title line or a sheet. Every kind of row is keyed by the bare task id (the done fold's task rows too, as revealDoneRow reads them).
 * A block placed by a time block ('blk|…' key) carries its task's id in data-v4-block-task (next12), so a task that is on
 * screen only as such a block glows there instead of opening 자세히. */
export function shownRowOf(id: string, root: ParentNode = document): HTMLElement | null {
  const k = escapeId(id);
  for (const sel of ['[data-tu-line="' + k + '"]', '[data-v4-done-kind="task"][data-v4-done-item="' + k + '"]', '[data-v4-time-block="' + k + '"]', '[data-v4-tt-block="' + k + '"]',
    '[data-v4-block-task="' + k + '"]']) {
    const el = [...root.querySelectorAll<HTMLElement>(sel)]
      .find(x => x.getClientRects().length > 0 && !x.closest('[data-v4-detail-page], [data-v4-sheet], [role="dialog"]'));
    if (el) return el;
  }
  return null;
}

/** Scrolls `el` into view and lets it glow for AFTER_FLASH_MS. */
export function flashRow(el: HTMLElement, block: ScrollLogicalPosition = 'center') {
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView?.({ block, behavior: still ? 'auto' : 'smooth' });
  el.classList.add(a.flash);
  el.setAttribute('data-v4-after-flash', '');
  setTimeout(() => { el.classList.remove(a.flash); el.removeAttribute('data-v4-after-flash'); }, AFTER_FLASH_MS);
}

/** A tail pressed: the other row on screen, else its 자세히. */
export function goToAfter(id: string, openDetail?: (id: string) => void) {
  const el = typeof document !== 'undefined' ? shownRowOf(id) : null;
  if (el) flashRow(el);
  else openDetail?.(id);
}

/** After the sheet put a task in: '새로' on its tail and, once its row is drawn, a glow (no row on screen: the notice's 보기). */
export function showNewTask(id: string) {
  if (typeof window === 'undefined') return;
  setFresh(id, true);
  setTimeout(() => setFresh(id, false), AFTER_FLASH_MS);
  let tries = 0;
  const look = () => {
    const el = shownRowOf(id);
    if (el) { flashRow(el, 'nearest'); return; }
    if (++tries < 12) setTimeout(look, 50);
  };
  requestAnimationFrame(look);
}

/** The list tail lines under a row (today, other days, the done fold). */
export function AfterTail({ store, id, openDetail }: { store: TuStore; id: string; openDetail?: (id: string) => void }) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const isNew = useSyncExternalStore(subscribeFresh, () => fresh.has(id), () => false);
  const actions = useOptionalTaskActions();
  const tails = afterTails(tasks, store.getTask(id));
  if (!tails.length) return null;
  const open = openDetail ?? actions?.openDetail;
  return <div className={a.tails} data-v4-after-tails={id}>
    {tails.map((t, i) => {
      const w = afterTailWords(t);
      return <div key={t.dir} className={a.tailLine}>
        <button type="button" className={a.tail} data-v4-after-tail={t.dir} data-v4-after-to={t.id} onClick={() => goToAfter(t.id, open)}>
          {w.main}{w.soft && <span className={a.tailSoft}> {w.soft}</span>}
        </button>
        {isNew && i === 0 && <span className={a.mark} data-v4-after-new="">새로</span>}
      </div>;
    })}
  </div>;
}

/**
 * A timetable block's part (phone and PC): place 'mark' gives the small →/← before the title of a short block (under 30
 * minutes, or one with no room for a second line); place 'line' gives the tail line(s) under the title of the others.
 */
export function AfterGridTail({ store, task, minutes, roomy = true, place }: {
  store: TuStore; task: TuTask; minutes: number; roomy?: boolean; place: 'mark' | 'line';
}) {
  const actions = useOptionalTaskActions();
  const tails = afterTails(store.getTasks(), task);
  if (!tails.length) return null;
  const short = minutes < AFTER_TAIL_SHORT_MIN || !roomy;
  if (place === 'mark') return short ? <span className={a.gridMark} data-v4-after-mark="" aria-hidden="true">{afterMark(tails)}</span> : null;
  if (short) return null;
  return <>{tails.map(t => <span key={t.dir} className={a.gridTail} data-v4-after-tail={t.dir} data-v4-after-to={t.id}
    onPointerDown={e => e.stopPropagation()}
    onClick={e => { e.stopPropagation(); goToAfter(t.id, actions?.openDetail); }}>{afterGridText(t)}</span>)}</>;
}
