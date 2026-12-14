'use client';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TU_TITLE_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import { cleanInput, titleOp } from '../line/split-merge';
import { moveIndent, planDrop, resolveDrop, type DropPosition } from './plus-position';
import css from './PlusInsert.module.css';

const hintKey = 'flowme:plus-insert-v2-hint';
const inside = (r: DOMRect, x: number, y: number) => x >= r.left && x < r.right && y >= r.top && y < r.bottom;
type Site = { position: DropPosition; node: HTMLElement; before: boolean; row?: HTMLElement; child?: boolean };

function hitSite(list: HTMLElement, x: number, y: number, today: string): Site | null {
  const hit = document.elementFromPoint(x, y);
  if (!hit || !list.contains(hit) || hit.closest('[data-v4-row="periods"],[data-v4-today-done],[data-v4-ongoing-group]')) return null;
  const targets = '[data-tu-line],h2[data-tu-date],[data-tu-folder-target],[data-v4-group-head],[data-wa-start],[data-v4-nav-stop="today-spacer"],[data-v4-empty]';
  let node = hit.closest<HTMLElement>(targets);
  if (!node && !hit.closest('button,input,textarea,[data-v4-repeat-row],[data-v4-section-head]')) {
    // The narrow whitespace after a row belongs to that row, including the edge
    // between two groups. Never cross an unrelated section to find a date.
    const day = hit.closest('section[data-tu-day]');
    if (day) for (const row of day.querySelectorAll<HTMLElement>(targets)) {
      const r = row.getBoundingClientRect();
      if (r.height && y >= r.bottom && y - r.bottom <= 12 && !row.closest('[data-v4-row="periods"]')) node = row;
    }
  }
  if (!node) return null;
  const day = node.closest<HTMLElement>('[data-tu-day]')?.dataset.tuDay ??
    (node.dataset.v4NavStop === 'today-spacer' ? today : null);
  if (!day || day < today) return null;
  if (!node.hasAttribute('data-tu-line')) {
    const at = node.dataset.v4NavStop === 'today-spacer' ? 'last' : 'first';
    return {node, before:at === 'last', position:{day, folderId:node.dataset.tuFolderTarget || null, parentId:null, at}};
  }
  const group = node.closest<HTMLElement>('[data-tu-place]');
  if (!group || group.dataset.tuUnit !== 'day' || group.dataset.tuDate !== day ||
      node.querySelector('[data-tu-blank="true"]')) return null;
  const box = node.getBoundingClientRect();
  const before = y < box.top + box.height / 2;
  const position: DropPosition = {day, folderId:group.dataset.tuFolderId || null, parentId:group.dataset.tuParentId || null,
    rowId:node.dataset.tuLine, at:before ? 'before' : 'after'};
  return {node, row:node, before, position};
}

// A sibling follows the whole subtree, including any notes and children under the row.
function endOfRow(row: HTMLElement, gap: HTMLElement) {
  let end = row;
  for (let n = row.nextElementSibling; n; n = n.nextElementSibling) {
    if (n === gap) continue;
    if (!(n instanceof HTMLElement) || n.matches('[data-tu-line],[data-v4-repeat-row],section,[data-v4-folder-flat]')) break;
    end = n;
  }
  return end;
}

type Entry = { host: HTMLElement; site: Site };
function EntryLine({entry, store, close}: {entry: Entry; store: TuStore; close: () => void}) {
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false), saving = useRef(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const el = input.current!;
    const reveal = () => el.parentElement?.scrollIntoView({block:'nearest'});
    el.focus({preventScroll:true});
    reveal();
    window.visualViewport?.addEventListener('resize', reveal);
    return () => {
      window.visualViewport?.removeEventListener('resize', reveal);
      // Deferring removal also permits React's development effect replay.
      queueMicrotask(() => { if (!el.isConnected || !entry.host.contains(el)) entry.host.remove(); });
    };
  }, [entry]);
  async function save() {
    if (composing.current || saving.current) return;
    const title = cleanInput(input.current!.value).trim();
    if (!title) { close(); return; }
    const {site, host} = entry;
    try {
      const plan = host.isConnected && site.node.isConnected && planDrop(store, site.position);
      if (!plan) { setError('목록이 바뀌었어요. 자리를 다시 골라 주세요.'); return; }
      const {id, place} = plan.draft;
      const put = titleOp(id, undefined, title, place, 0)!;
      saving.current = true;
      input.current!.readOnly = true;
      await store.commitOps([...plan.ops, put]);
      close();
    } catch {
      saving.current = false;
      if (input.current) input.current.readOnly = false;
      setError('저장하지 못했어요. 다시 시도해 주세요.');
    }
  }
  return <div data-plus-entry="" onBlur={e => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !input.current?.value.trim() && !composing.current) close();
  }}>
    <div className={css.entry}>
      <i aria-hidden="true"/>
      <input ref={input} placeholder="새 할 일" aria-label="새 할 일" enterKeyHint="done" autoComplete="off" maxLength={TU_TITLE_LIMIT}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          if (composing.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') { e.preventDefault(); void save(); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!saving.current) close(); }
        }}/>
      <button type="button" onClick={() => { if (!saving.current) close(); }}>취소</button>
      <button type="button" onClick={() => void save()}>추가</button>
    </div>
    {error && <span role="alert">{error}</span>}
  </div>;
}

function startPress(store: TuStore, button: HTMLButtonElement, list: HTMLElement, today: string, e: PointerEvent<HTMLButtonElement>) {
  const {pointerId, clientX:x0, clientY:y0} = e;
  button.setPointerCapture(pointerId);
  const gap = document.createElement('div'), ghost = document.createElement('div');
  gap.dataset.plusGap = '';
  ghost.className = css.ghost;
  ghost.textContent = '새 할 일';
  ghost.setAttribute('aria-hidden','true');
  let x = x0, y = y0, frame = 0, dragging = false;
  let sibling: Site | null = null, site: Site | null = null, hot: HTMLElement | null = null;
  let anchor: ReturnType<typeof moveIndent> = null;

  function position() {
    const r = list.getBoundingClientRect();
    const valid = inside(r, x, y) && !inside(button.getBoundingClientRect(), x, y);
    const g = gap.getBoundingClientRect();
    // The preview may have pushed its own row out from under the pointer.
    if (!valid || !gap.isConnected || y < g.top || y >= g.bottom)
      sibling = valid ? hitSite(list, x, y, today) : null;
    const root = sibling?.row && !sibling.position.parentId && y <= sibling.row.getBoundingClientRect().bottom ? sibling.row : null;
    anchor = moveIndent(anchor, root?.dataset.tuLine ?? null, x, performance.now());
    site = sibling;
    const parent = anchor && store.getTask(anchor.id);
    if (sibling && root && anchor && anchor.peak !== null && parent && !parent.parent_id &&
        parent.do_unit === 'day' && parent.do_date === sibling.position.day) {
      site = {node:root, before:false, child:true, position:{...sibling.position, parentId:anchor.id, at:'last'}};
    }
    const left = Math.min(r.right - ghost.offsetWidth - 6, Math.max(r.left + 6, x - ghost.offsetWidth / 2));
    ghost.style.transform = 'translate(' + left + 'px,' + Math.max(4, y - 72) + 'px)';
    ghost.dataset.cancel = String(!site);
    hot?.classList.remove(css.landing);
    hot = site && !site.row ? site.node : null;
    hot?.classList.add(css.landing);
    if (!site) { gap.remove(); return; }
    const {node, before, child, position:dest} = site;
    const end = !before && node.hasAttribute('data-tu-line') ? endOfRow(node, gap) : node;
    if (before ? node.previousSibling !== gap : end.nextSibling !== gap) {
      if (before) node.before(gap); else end.after(gap);
    }
    gap.className = css.gap + (child ? ' ' + css.child : '');
    const name = child ? '↳ ' + store.getTask(dest.parentId!)?.title :
      dest.folderId && store.getFolders().find(f => f.id === dest.folderId)?.title;
    gap.textContent = '새 할 일 · ' + (name || Number(dest.day.slice(5,7)) + '월 ' + Number(dest.day.slice(8)) + '일');
  }
  function scroll() {
    const r = list.getBoundingClientRect();
    if (inside(r,x,y) && !inside(button.getBoundingClientRect(),x,y)) {
      const delta = Math.max(0, y - r.bottom + 76) - Math.max(0, r.top + 76 - y);
      const old = list.scrollTop;
      if (delta) list.scrollTop += Math.sign(delta) * Math.ceil(12 * (delta / 76) ** 2);
      if (list.scrollTop !== old) position();
    }
    frame = requestAnimationFrame(scroll);
  }
  return {
    pointerId,
    move(event: PointerEvent<HTMLButtonElement>) {
      x = event.clientX; y = event.clientY;
      if (!dragging) {
        if (Math.hypot(x - x0, y - y0) < 12) return;
        dragging = true;
        button.dataset.plusDragging = '';
        list.classList.add(css.drag);
        list.parentElement!.append(ghost);
        frame = requestAnimationFrame(scroll);
      }
      position();
    },
    finish(commit: boolean) {
      cancelAnimationFrame(frame);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
      list.classList.remove(css.drag);
      delete button.dataset.plusDragging;
      hot?.classList.remove(css.landing);
      ghost.remove();
      if (!commit || !site || !site.node.isConnected || !gap.isConnected) {
        gap.remove();
        return commit && !dragging ? 'tap' : null;
      }
      gap.textContent = '';
      gap.className = site.child ? css.child : '';
      delete gap.dataset.plusGap;
      return {site, host:gap};
    }
  };
}

export function usePlusInsert(store: TuStore, today: string, enabled: boolean, tap: () => void) {
  const press = useRef<ReturnType<typeof startPress> | null>(null);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [hint, setHint] = useState(false);
  const cancel = () => { press.current?.finish(false); press.current = null; };
  useEffect(() => {
    if (!enabled) return;
    try { setHint(navigator.maxTouchPoints > 0 && !localStorage.getItem(hintKey)); } catch { setHint(navigator.maxTouchPoints > 0); }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing) cancel(); };
    window.addEventListener('blur',cancel);
    window.addEventListener('keydown',escape);
    return () => {
      window.removeEventListener('blur',cancel);
      window.removeEventListener('keydown',escape);
      cancel();
      setEntry(null);
    };
  }, [enabled,today]);
  if (!enabled) return {};
  const handlers = {
    'data-plus-insert':'',
    onContextMenu:(e:MouseEvent) => e.preventDefault(),
    onPointerDown(e: PointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0 || press.current) return;
      const list = e.currentTarget.closest('[data-tu-workspace]')?.querySelector<HTMLElement>('[data-tu-scroll="days"]:not([hidden]),[data-v4-day-screen]:not([hidden])');
      if (!list) return;
      e.preventDefault();
      if (entry) {
        const el = entry.host.querySelector('input');
        if (el?.value.trim()) { el.focus(); return; }
        flushSync(() => setEntry(null));
      }
      press.current = startPress(store, e.currentTarget, list, today, e);
    },
    onPointerMove(e: PointerEvent<HTMLButtonElement>) { if (e.pointerId === press.current?.pointerId) press.current.move(e); },
    onPointerCancel(e: PointerEvent) { if (e.pointerId === press.current?.pointerId) cancel(); },
    onLostPointerCapture(e: PointerEvent) { if (e.pointerId === press.current?.pointerId) cancel(); },
    onPointerUp(e: PointerEvent<HTMLButtonElement>) {
      if (e.pointerId !== press.current?.pointerId) return;
      press.current.move(e);
      const result = press.current.finish(true);
      press.current = null;
      if (result === 'tap') { tap(); return; }
      if (!result) return;
      if (!resolveDrop(store,result.site.position)) { result.host.remove(); return; }
      flushSync(() => { setEntry(result); setHint(false); });
      try { localStorage.setItem(hintKey, 'seen'); } catch { /* device storage unavailable */ }
    },
    onClickCapture(e: MouseEvent) { if (e.detail) { e.stopPropagation(); e.preventDefault(); } },
  };
  const layers = <>
    {hint && <div className={css.hint} aria-hidden="true">+를 끌어 원하는 자리에 넣어 보세요</div>}
    {entry && createPortal(<EntryLine entry={entry} store={store} close={() => setEntry(null)}/>, entry.host)}
  </>;
  return {handlers,layers};
}
