'use client';
// 정리 v1 (11/24, brief dev-c-organize-v1; mockup organize-v2.html, 총괄 결정 14 · 1번): the folder tab's 정리 mode, preview
// accounts only and loaded only when it opens. Folders start folded; tapping a folder's name opens it. Each row has a
// choose box (no ≡ dragging, no ▸). What is chosen decides the bar at the bottom; a "›" button first asks for the place
// (the rows that can take it get a border) and then confirms. Each change is one command (lib/.../actions/organize.ts);
// 되돌리기 sits right above the bar for 8 seconds and, while in the mode, steps back one change at a time.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { SAVE_STATUS_LABEL, sendNoticeText, startSendWatch, type SendWatch } from '../../../../lib/flow/task-unit/compute/send-watch';
import { openSaveStatus } from '../today/preview-context';
import { useSendPhase } from '../today/use-send-phase';
import { shortDayWithWeekday } from '../../../../lib/flow/task-unit/compute/workspace';
import { eulReul, euroRo, gwaWa } from '../../../../lib/flow/task-unit/compute/today-d4';
import {
  MERGE_BLOCK_TEXT, ORGANIZE_UNDO_KEPT_OTHER, canNestUnder, folderRepeats, folderTasks, liftOps, mergeBlock, mergeCounts, mergeFoldersOps, mergeGroup, moveToFolderOps,
  nestSummary, nestUnderOps, organizeBar, organizeStep, organizeUndoPlan, type OrganizePick, type OrganizeStep,
} from '../../../../lib/flow/task-unit/actions/organize';
import { children } from '../../../../lib/flow/task-unit/actions/commands';
import { UNDER_BLOCK, underBlocked } from '../actions/under-words';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { compareOrder } from '../../../../lib/flow/task-unit/model/sort-key';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuFolder, TuTask } from '../../../../lib/flow/task-unit/model/types';
import sheetStyles from '../today/TuToday.module.css';
import s from './organize.module.css';
import { useSheet } from '../today/sheet-focus';

type Target = { action: 'merge' | 'folder' | 'under'; ids: string[] };
type Sheet =
  | { type: 'merge'; sources: string[]; target: string; keep: string }
  | { type: 'folder'; ids: string[]; folderId: string }
  | { type: 'under'; ids: string[]; targetId: string };
/** 저장 믿음 (12/1, Codex FIX): a change's notice waits for the server (send-watch.ts) like the shared notice does. */
type Toast = { text: string; undo: boolean; key: number; watch?: SendWatch | null };
const UNDO_MS = 8000;

/** The nearest box that scrolls (the folder pane, or the page). */
function scroller(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement)
    if (at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}
const dayText =(d: string | null) => d ? shortDayWithWeekday(d) : '날짜 없음';

export function OrganizeMode({ store, folders, tasks, published, close }: {
  store: TuStore; folders: readonly TuFolder[]; tasks: readonly TuTask[]; published: ReadonlySet<string>; close: () => void;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [picks, setPicks] = useState<OrganizePick[]>([]);
  const [target, setTarget] = useState<Target | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [steps, setSteps] = useState<OrganizeStep[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);
  const [flash, setFlash] = useState<{ id: string; from: number; to: number; key: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null), anchor = useRef<{ id: string; top: number } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const readOnly = store.readOnly;
  const live = useMemo(() => folders.filter(f => !f.deleted_at).sort((a, b) => Number(b.pinned) - Number(a.pinned) || compareOrder(a, b)), [folders]);
  void tasks; // the rows come from the store each render; the prop makes the mode follow every change
  const countOf = (id: string) => folderTasks(store, id).length;
  const picked = (kind: OrganizePick['kind'], id: string) => picks.some(p => p.kind === kind && p.id === id);
  const toggle = (kind: OrganizePick['kind'], id: string) => setPicks(prev => prev.some(p => p.kind === kind && p.id === id)
    ? prev.filter(p => !(p.kind === kind && p.id === id)) : [...prev, { kind, id }]);
  const name = (id: string) => live.find(f => f.id === id)?.title ?? '';
  const title = (id: string) => store.getTask(id)?.title ?? '';

  // '다른 할 일 아래로': opening a folder keeps the chosen row where it is on screen (nothing else unfolds).
  const openFolder = (id: string) => {
    const first = target?.ids[0], row = first && list.current?.querySelector<HTMLElement>('[data-org-row="' + first + '"]');
    anchor.current = row ? { id: first!, top: row.getBoundingClientRect().top } : null;
    setOpen(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };
  useLayoutEffect(() => {
    const a = anchor.current; anchor.current = null;
    const row = a && list.current?.querySelector<HTMLElement>('[data-org-row="' + a.id + '"]');
    const view = list.current && scroller(list.current);
    if (a && row && view) view.scrollTop += row.getBoundingClientRect().top - a.top;
  }, [open]);
  // The bar sits at the bottom of the folder pane, above the tab bar, whatever scrolls (fixed, placed from the pane).
  const dock = useRef<HTMLDivElement>(null), sheetBox = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = dock.current, pane = el?.closest<HTMLElement>('[data-tu-pane]');
    if (!el || !pane) return;
    const place = () => {
      const r = pane.getBoundingClientRect(), nav = document.querySelector('nav[aria-label="탭"]')?.getBoundingClientRect();
      const edge = Math.min(r.bottom, window.innerHeight, nav && nav.height ? nav.top : Infinity);
      el.style.setProperty('--org-bottom', Math.max(0, window.innerHeight - edge) + 'px');
      el.style.setProperty('--org-left', r.left + 'px'); el.style.setProperty('--org-width', r.width + 'px');
    };
    place();
    const watch = new ResizeObserver(place); watch.observe(pane);
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { watch.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, []);

  function say(text: string, undo: boolean, watch?: SendWatch | null) {
    setToast({ text, undo, key: Date.now(), watch });
  }
  const phase = useSendPhase(store, toast?.watch);
  const trouble = phase === 'failed' || phase === 'waiting' || phase === 'unknown';
  // The countdown starts once the server has answered (or the change is known to wait).
  useEffect(() => {
    if (!toast || phase === 'sending') return;
    const t = setTimeout(() => setToast(old => (old?.key === toast.key ? null : old)), UNDO_MS);
    return () => clearTimeout(t);
  }, [toast, phase]);
  // 저장 믿음 (12/1, Codex r2): a step the server turned down leaves 되돌리기 N — undoing it would send new commands for a
  // move that never happened there. Same rule as the store's undo history (undo.ts forgetRejectedUndo).
  const rejectedStep = (step: OrganizeStep) => !!store.isRejected?.(step.ops.map(op => op.opId));
  const held = useSyncExternalStore(store.subscribeStatus, store.getHeld, store.getHeld);
  useEffect(() => {
    setSteps(prev => { const next = prev.filter(step => !rejectedStep(step)); return next.length === prev.length ? prev : next; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held, store]);
  const watchOps = (ops: readonly TuOp[]) => startSendWatch(store, [...new Set(ops.map(o => o.id))], ops[0]?.opId);
  async function act(ops: TuOp[], label: string, highlight?: string) {
    if (!ops.length || readOnly) return;
    const before = highlight ? countOf(highlight) : 0;
    const step = organizeStep(store, ops, label);
    const watch = watchOps(ops);
    setBusy(true);
    try {
      await store.commitOps(ops);
      setSteps(prev => [...prev, step]);
      setPicks([]); setTarget(null); setSheet(null);
      // A folder that is folded shows where the change went: its row lights up and its count changes.
      if (highlight && !open.has(highlight)) {
        clearTimeout(flashTimer.current);
        const key = Date.now();
        setFlash({ id: highlight, from: before, to: countOf(highlight), key });
        flashTimer.current = setTimeout(() => setFlash(f => (f?.key === key ? null : f)), 2600);
      }
      say(label, true, watch);
    } catch (error) {
      say(error instanceof Error ? error.message : '바꾸지 못했어요.', false);
    } finally { setBusy(false); }
  }
  async function undo() {
    const step = steps.at(-1);
    if (!step || readOnly) return;
    if (rejectedStep(step)) { setSteps(prev => prev.filter(other => other !== step)); return; }
    setBusy(true);
    try {
      // The server's latest first: a change another device made since stays as it is.
      await (store as Partial<{ flush(): Promise<void> }>).flush?.call(store).catch(() => {});
      const plan = organizeUndoPlan(store, step, store.deviceId, localToday());
      let serverKeptOther = false;
      const watch = plan.ops.length ? watchOps(plan.ops) : null;
      if (plan.ops.length) {
        const beforeNotice = store.getSyncNotice?.()?.id;
        const opIds = new Set(plan.ops.map(o => o.opId));
        await store.commitOps(plan.ops);
        await (store as Partial<{ flush(): Promise<void> }>).flush?.call(store).catch(() => {});
        const afterNotice = store.getSyncNotice?.();
        if (afterNotice && afterNotice.id !== beforeNotice && afterNotice.kind === 'kept-other' && opIds.has(afterNotice.id)) {
          serverKeptOther = true;
        }
      }
      setSteps(prev => prev.slice(0, -1));
      if (!plan.ops.length || serverKeptOther) {
        say(ORGANIZE_UNDO_KEPT_OTHER, false);
      } else {
        say('되돌렸어요 · ' + step.label, false, watch);
      }
    } catch (error) {
      say(error instanceof Error ? error.message : '되돌리지 못했어요.', false);
    } finally { setBusy(false); }
  }
  const run = (make: () => TuOp[], label: string, highlight?: string) => {
    let ops: TuOp[];
    try { ops = make(); } catch (error) { say(error instanceof Error ? error.message : '바꾸지 못했어요.', false); return; }
    void act(ops, label, highlight);
  };

  // --- the place to go (› buttons) --------------------------------------------------------------------------------
  const eligible = (kind: 'folder' | 'task', id: string): boolean => {
    if (!target) return false;
    if (target.action === 'merge') return kind === 'folder' && !target.ids.includes(id) && !mergeBlock(store, id, published, 'target');
    if (target.action === 'folder') return kind === 'folder' && !target.ids.every(t => store.getTask(t)?.folder_id === id && !store.getTask(t)?.parent_id);
    return kind === 'task' && !underBlocked(store.getTasks(), target.ids) && canNestUnder(store, target.ids, id);
  };
  const choosePlace = (kind: 'folder' | 'task', id: string) => {
    if (!target || !eligible(kind, id)) return;
    if (target.action === 'merge') setSheet({ type: 'merge', sources: target.ids, target: id, keep: name(id) });
    else if (target.action === 'folder') setSheet({ type: 'folder', ids: target.ids, folderId: id });
    else setSheet({ type: 'under', ids: target.ids, targetId: id });
  };

  // --- rows -----------------------------------------------------------------------------------------------------------
  const box = (kind: OrganizePick['kind'], id: string, label: string) =>
    <button type="button" role="checkbox" aria-checked={picked(kind, id)} aria-label={label + ' 고르기'} className={s.box} disabled={!!target || readOnly}
      data-org-pick={kind} onClick={() => toggle(kind, id)}><span aria-hidden="true" /></button>;
  const rowClass = (kind: 'folder' | 'task', id: string, extra = '') =>
    [s.row, extra, picked(kind, id) ? s.on : '', target ? (eligible(kind, id) ? s.place : s.dim) : ''].filter(Boolean).join(' ');
  const taskRow = (t: TuTask, level: number): React.ReactElement[] => {
    const kids = level === 1 ? children(store.getTasks(), t.id) : [];
    const meta = [t.do_date ? dayText(t.do_date) : t.parent_id ? '하위' : '', t.status === 'done' ? '끝냄' : '', kids.length ? '하위 ' + kids.length : ''].filter(Boolean).join(' · ');
    const place = !!target && eligible('task', t.id);
    return [<div key={t.id} className={rowClass('task', t.id, level === 2 ? s.sub : s.task)} data-org-row={t.id} data-org-kind="task"
      onClick={place ? () => choosePlace('task', t.id) : undefined} role={place ? 'button' : undefined} tabIndex={place ? 0 : undefined}
      onKeyDown={place ? e => { if (e.key === 'Enter') choosePlace('task', t.id); } : undefined}>
      {box('task', t.id, t.title)}<span className={s.name}><span className={t.status === 'done' ? s.done : undefined}>{t.title || '제목 없음'}</span>{meta && <small>{meta}</small>}</span>
    </div>, ...kids.flatMap((k): React.ReactElement[] => taskRow(k, 2))];
  };
  const rows = live.map(f => {
    const isOpen = open.has(f.id), count = countOf(f.id), place = !!target && eligible('folder', f.id);
    const lit = flash?.id === f.id;
    const tags = [f.source ? '가져온 Flow' : '', published.has(f.id) ? '공개 중' : ''].filter(Boolean);
    return <div key={f.id} className={s.group} data-org-folder={f.id}>
      <div className={rowClass('folder', f.id, s.folder + (lit ? ' ' + s.lit : ''))} data-org-row={f.id} data-org-kind="folder"
        onClick={place ? () => choosePlace('folder', f.id) : undefined}>
        {box('folder', f.id, f.title)}
        {/* The name folds and unfolds the folder (no ▸); while a place is chosen, a folder that can take it is the place. */}
        <button type="button" className={s.fname} aria-expanded={isOpen} data-org-fold={f.id}
          onClick={e => { if (place) return; e.stopPropagation(); openFolder(f.id); }}>
          <b>{f.title}</b>{tags.map(t => <span key={t} className={s.tag}>{t}</span>)}
          <small>{lit ? '할 일 ' + flash!.from + ' → ' + flash!.to : '할 일 ' + count}{folderRepeats(store, f.id).length ? ' · 반복 ' + folderRepeats(store, f.id).length : ''}</small>
        </button>
      </div>
      {isOpen && <div className={s.inner}>
        {folderTasks(store, f.id).map(t => taskRow(t, 1))}
        {folderRepeats(store, f.id).map(r => <div key={r.id} className={s.row + ' ' + s.task + ' ' + s.repeat}><span className={s.rmark} aria-hidden="true">↻</span>
          <span className={s.name}><span>{r.title}</span><small>반복 · 고를 수 없어요</small></span></div>)}
        {!count && !folderRepeats(store, f.id).length && <p className={s.empty}>할 일이 없어요.</p>}
      </div>}
    </div>;
  });

  // --- bottom bar -------------------------------------------------------------------------------------------------------
  const bar = organizeBar(store, picks, published);
  let barText: React.ReactNode, why: string | null = null, actions: React.ReactNode = null;
  const clear = <button type="button" onClick={() => setPicks([])}>취소</button>;
  if (target) {
    barText = target.action === 'merge' ? '합칠 폴더를 누르세요.' : target.action === 'folder' ? '옮길 폴더를 누르세요.' : '위 할 일을 누르세요. 폴더 이름을 누르면 펼쳐져요.';
    actions = <button type="button" onClick={() => setTarget(null)}>취소</button>;
  } else if (bar.kind === 'empty') barText = '폴더나 할 일을 고르세요.';
  else if (bar.kind === 'mixed') { barText = bar.count + '개 고름'; why = '폴더와 할 일은 따로 골라 주세요.'; actions = <button type="button" onClick={() => setPicks([])}>고르기 풀기</button>; }
  else if (bar.kind === 'folders') {
    why = bar.block ? MERGE_BLOCK_TEXT[bar.block] : null;
    if (bar.ids.length === 1) {
      barText = name(bar.ids[0]) + ' 고름';
      actions = <><button type="button" className={s.pri} disabled={!!bar.block || readOnly} data-org-act="merge"
        onClick={() => setTarget({ action: 'merge', ids: bar.ids })}>합치기 ›</button>{clear}</>;
    } else {
      barText = '폴더 ' + bar.ids.length + '개 고름';
      const group = mergeGroup(store, bar.ids, published);
      actions = <><button type="button" className={s.pri} disabled={!!bar.block || readOnly} data-org-act="merge-all"
        onClick={() => { if (!('block' in group)) setSheet({ type: 'merge', sources: group.sources, target: group.target, keep: name(group.target) }); }}>하나로 합치기</button>{clear}</>;
    }
  } else {
    const one = bar.ids.length === 1;
    barText = one ? title(bar.ids[0]) + ' 고름' : '할 일 ' + bar.ids.length + '개 고름';
    actions = <>
      {bar.sub ? <button type="button" className={s.pri} disabled={readOnly} data-org-act="lift"
        onClick={() => run(() => liftOps(store, bar.ids[0]), title(bar.ids[0]) + eulReul(title(bar.ids[0])) + ' 위로 뺐어요')}>위로 빼기</button>
        : <button type="button" className={s.pri} disabled={readOnly} data-org-act="under" onClick={() => {
          // 결정 #7 here too (Codex detail-move P1 3): a task with 하위 할 일 does not go under another task.
          if (underBlocked(store.getTasks(), bar.ids)) say(UNDER_BLOCK, false); else setTarget({ action: 'under', ids: bar.ids });
        }}>다른 할 일 아래로 ›</button>}
      <button type="button" disabled={readOnly} data-org-act="folder" onClick={() => setTarget({ action: 'folder', ids: bar.ids })}>다른 폴더로 ›</button>{clear}</>;
  }

  // --- confirmations -------------------------------------------------------------------------------------------------------
  let confirm: React.ReactNode = null;
  if (sheet?.type === 'merge') {
    const names = [name(sheet.target), ...sheet.sources.map(name)], c = mergeCounts(store, sheet.sources);
    const going = sheet.sources.map(id => "'" + name(id) + "'").join(', ');
    confirm = <>
      <h2>폴더 합치기</h2>
      <p className={s.lbl}>남길 이름</p>
      <div className={s.seg} role="group" aria-label="남길 이름">{names.map(n => <button type="button" key={n} aria-pressed={sheet.keep === n}
        onClick={() => setSheet({ ...sheet, keep: n })}>{n}</button>)}</div>
      <p data-org-confirm="merge">{going}의 할 일 <b>{c.tasks}개</b>{c.done ? '(끝낸 일 ' + c.done + '개 포함)' : ''}가 <b>{sheet.keep}</b> 폴더로 옮겨 가요. {going} 폴더는 휴지통으로 가요.</p>
      <div className={s.acts}><button type="button" onClick={() => setSheet(null)}>취소</button>
        <button type="button" className={s.pri} disabled={busy} data-org-do="merge"
          onClick={() => run(() => mergeFoldersOps(store, sheet.sources, sheet.target, sheet.keep, published), '합쳤어요 · ' + sheet.keep, sheet.target)}>합치기</button></div>
    </>;
  } else if (sheet?.type === 'folder') {
    const f = name(sheet.folderId), subs = sheet.ids.filter(id => store.getTask(id)?.parent_id).length;
    const what = sheet.ids.length === 1 ? "'" + title(sheet.ids[0]) + "'" : '할 일 ' + sheet.ids.length + '개';
    confirm = <>
      <h2>다른 폴더로</h2>
      <p data-org-confirm="folder">{what}{sheet.ids.length === 1 ? eulReul(title(sheet.ids[0])) : '를'} <b>{f}</b> 폴더로 옮겨요. 날짜는 그대로예요.
        {subs ? ' 하위 할 일은 위 할 일에서 빠져 그 폴더의 할 일이 돼요(위 할 일의 날짜).' : ''}</p>
      <div className={s.acts}><button type="button" onClick={() => setSheet(null)}>취소</button>
        <button type="button" className={s.pri} disabled={busy} data-org-do="folder"
          onClick={() => run(() => moveToFolderOps(store, sheet.ids, sheet.folderId), f + '에 옮겼어요', sheet.folderId)}>옮기기</button></div>
    </>;
  } else if (sheet?.type === 'under' && underBlocked(store.getTasks(), sheet.ids)) {
    confirm = <>
      <h2>다른 할 일 아래로</h2>
      <p role="alert" data-org-confirm="under-block">{UNDER_BLOCK}</p>
      <div className={s.acts}><button type="button" onClick={() => setSheet(null)}>닫기</button></div>
    </>;
  } else if (sheet?.type === 'under') {
    const sum = nestSummary(store, sheet.ids, sheet.targetId), names = sheet.ids.map(title);
    confirm = <>
      <h2>다른 할 일 아래로</h2>
      <p data-org-confirm="under"><b>{names.join(', ')}</b>{eulReul(names.at(-1) ?? '')} <b>{sum.target}</b> 아래 하위 할 일로 넣어요.</p>
      <p>하위 할 일은 한 단계이고 위 할 일을 따라요. {sum.dated.some(d => d !== sum.when) ? '날짜(' + [...new Set(sum.dated.filter(d => d !== sum.when))].map(d => dayText(d)).join(', ') + ')는 없어지고 ' : '날짜는 '}
        {sum.target}{gwaWa(sum.target)} 같은 날({dayText(sum.when)})이 돼요. 폴더도 {sum.folder ?? '폴더 없음'}{euroRo(sum.folder ?? '폴더 없음')} 따라가요.
        {sum.kids ? ' 하위 할 일 ' + sum.kids + '개도 같이 한 단계로 펼쳐 넣어요.' : ''}{sum.ownKept ? ' 날짜를 따로 정한 하위 할 일 ' + sum.ownKept + '개는 그 날짜 그대로예요.' : ''}</p>
      <div className={s.acts}><button type="button" onClick={() => setSheet(null)}>취소</button>
        <button type="button" className={s.pri} disabled={busy} data-org-do="under"
          onClick={() => run(() => nestUnderOps(store, sheet.ids, sheet.targetId), sum.target + ' 아래에 넣었어요', store.getTask(sheet.targetId)?.folder_id ?? undefined)}>넣기</button></div>
    </>;
  }
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard.
  useSheet(sheetBox, !!confirm);

  return <div className={s.mode} data-org-mode="">
    <div className={s.head}>
      <div><b>정리하기</b><small>{target ? '테두리가 있는 줄을 누르세요.' : '고른 뒤 아래에서 할 일을 고르세요. 폴더 이름을 누르면 펼쳐져요.'}</small></div>
      {steps.length > 0 && <button type="button" disabled={busy || readOnly} data-org-undo-head="" onClick={() => void undo()}>되돌리기 {steps.length}</button>}
      <button type="button" className={s.end} data-org-end="" onClick={close}>끝</button>
    </div>
    <div ref={list} className={s.list} data-org-target={target?.action}>{rows}</div>
    <div ref={dock} className={s.dock} data-org-dock="">
      {toast && <div className={s.toast} role="status" aria-live="polite" data-org-toast="" data-org-send={toast.watch ? phase : undefined}>
        <span>{toast.watch ? sendNoticeText(phase, toast.text) : toast.text}</span>
        {trouble && <button type="button" data-org-status="" onClick={openSaveStatus}>{SAVE_STATUS_LABEL}</button>}
        {toast.undo && phase !== 'failed' && steps.length > 0 && <button type="button" disabled={busy} data-org-undo="" onClick={() => void undo()}>되돌리기</button>}</div>}
      <div className={s.bar} role="region" aria-label="고른 것으로 할 일" data-org-bar={target ? 'target' : bar.kind}>
        <p>{barText}{why && <span className={s.why}>{why}</span>}</p>
        {actions && <div className={s.barActs}>{actions}</div>}
      </div>
    </div>
    {confirm && <div className={sheetStyles.overlay} onClick={() => setSheet(null)}>
      <section ref={sheetBox} className={sheetStyles.sheet + ' ' + s.sheet} role="dialog" aria-modal="true" aria-label={sheet?.type === 'merge' ? '폴더 합치기' : sheet?.type === 'folder' ? '다른 폴더로' : '다른 할 일 아래로'}
        onClick={e => e.stopPropagation()}>{confirm}</section></div>}
  </div>;
}
