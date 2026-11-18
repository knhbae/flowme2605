'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { buildTodayWindow, extendWindow, todayWindow } from '../../../../lib/flow/task-unit/compute/today-window';
import { activeHeldOps, type TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict } from '../../../../lib/flow/task-unit/model/types';
import { dayLabel } from '../line/DateSheet';
import type { LineGroup } from '../line/TuLineList';
import { ConflictPick } from './ConflictPick';
import { DayBlock } from './DayBlock';
import { LineMenu, type MenuAction } from './LineMenu';
import { MoveSheet } from './MoveSheet';
import { SaveBadge } from './SaveBadge';
import { preserveAnchor, scrollToDay } from './scroll-anchor';
import { Toast } from './Toast';
import styles from './TuToday.module.css';

type Pin = {id:string; group:LineGroup; sort_key?:string};
export function TuToday({store}: {store:TuStore}) {
  const tasks = useSyncExternalStore(store.subscribe,store.getTasks,store.getTasks);
  const folders = useSyncExternalStore(store.subscribe,store.getFolders,store.getFolders);
  const conflicts = useSyncExternalStore(store.subscribe,store.getConflicts,store.getConflicts);
  const held = useSyncExternalStore(store.subscribeStatus,store.getHeld,store.getHeld);
  const [today, setToday] = useState(localToday);
  const [range, setRange] = useState(() => todayWindow(today));
  const [other, setOther] = useState(false);
  const [pin, setPin] = useState<Pin|null>(null);
  const [menuId, setMenuId] = useState<string|null>(null);
  const [moveId, setMoveId] = useState<string|null>(null);
  const [childOf, setChildOf] = useState<string|null>(null);
  const [memoId, setMemoId] = useState<string|null>(null);
  const [conflictId,setConflictId] = useState<string|null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [toast, setToast] = useState('');
  const app = useRef<HTMLElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const initialized = useRef(false);
  const dismiss = useCallback(() => setToast(''), []);
  const accountUndo = () => { if (!store.readOnly) void store.undo(); dismiss(); };
  const data = useMemo(() => {
    const display = pin ? tasks.map(row => row.id === pin.id ? {...row, ...pin.group, sort_key:pin.sort_key ?? row.sort_key} : row) : tasks;
    return buildTodayWindow(display,folders,range);
  }, [tasks,folders,range,pin]);
  const heldIds = useMemo(() => new Set(held.flatMap(command =>
    command.previousEpoch ? [] : activeHeldOps(command).map(op => op.id))), [held]);
  const issueMap = useMemo(() => {
    const map = new Map<string,TuConflict[]>();
    for (const c of conflicts) map.set(c.entity_id,[...(map.get(c.entity_id) ?? []),c]);
    return map;
  }, [conflicts]);
  const menuTask = menuId && store.getTask(menuId);
  const moving = moveId && store.getTask(moveId);
  const conflict = conflicts.find(c => c.id === conflictId);
  const sheetOpen = !!(menuTask || moving || conflict || saveOpen);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const dialog = app.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    dialog.setAttribute('aria-modal','true');
    const controls = () => [...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input, textarea, a[href]')];
    controls()[0]?.focus({preventScroll:true});
    const contain = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const all = controls();
      const end = event.shiftKey ? all[0] : all.at(-1);
      if (end && document.activeElement === end) {
        event.preventDefault(); (event.shiftKey ? all.at(-1) : all[0])?.focus();
      }
    };
    dialog.addEventListener('keydown',contain);
    return () => dialog.removeEventListener('keydown',contain);
  }, [sheetOpen, menuId, moveId, conflictId, saveOpen]);
  function editing(id:string|null, group:LineGroup) {
    if (!id) { setPin(null); return; }
    const row = store.getTask(id);
    setPin({id, group, sort_key:row?.sort_key});
    if (group.parent_id !== childOf) setChildOf(null);
    dismiss();
  }
  function openMenu(id:string) {
    setChildOf(null); setMemoId(null); setMoveId(null); setMenuId(id); dismiss();
  }
  function chooseMenu(action:MenuAction) {
    if (!menuId) return;
    const id = menuId;
    setMenuId(null);
    if (action === 'move') setMoveId(id);
    if (action === 'child') setChildOf(id);
    if (action === 'memo') setMemoId(id);
    if (action === 'delete') {
      void store.deleteTasks([id]); setToast('지웠습니다.');
    }
  }
  function move(day:string|null) {
    if (!moving) return;
    void store.moveTask(moving.id,{do_unit:day ? 'day' : 'none',do_date:day,do_time:day ? moving.do_time : null},moving.sort_key,today);
    setMoveId(null);
    setToast(day ? dayLabel(day) + '로 옮겼습니다.' : '날짜 없음으로 옮겼습니다.');
  }
  useLayoutEffect(() => {
    if (!view.current || initialized.current) return;
    scrollToDay(view.current,today); initialized.current = true;
  }, [today]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timer);
      const current = new Date();
      setToday(localToday(current));
      const midnight = new Date(current);
      midnight.setHours(24,0,0,0);
      timer = setTimeout(update, Math.max(1,midnight.getTime() - current.getTime()));
    };
    const visible = () => { if (document.visibilityState === 'visible') update(); };
    update(); document.addEventListener('visibilitychange', visible);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange',visible); };
  }, []);
  useEffect(() => {
    setRange(old => today < old.from || today > old.to ? todayWindow(today) : old);
  }, [today]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuId(null); setMoveId(null); setConflictId(null); setSaveOpen(false);
      }
      if (event.defaultPrevented || event.isComposing || event.key.toLowerCase() !== 'z' ||
        !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const el = event.target;
      if (el instanceof HTMLElement && (el.closest('input,textarea,[contenteditable="true"],[role="dialog"]'))) return;
      event.preventDefault(); if (!store.readOnly) void store.undo(); dismiss();
    };
    window.addEventListener('keydown',key); return () => window.removeEventListener('keydown',key);
  }, [store,dismiss]);
  function extend() {
    const el = view.current;
    if (!el || !initialized.current || other) return;
    if (el.scrollTop < 48) {
      preserveAnchor(el,() => flushSync(() => setRange(old => extendWindow(old,'before'))));
    } else if (el.scrollHeight - el.clientHeight - el.scrollTop < 48) setRange(old => extendWindow(old,'after'));
  }
  const dayProps = {store,today,menu:openMenu,childOf,memoId,onMemoClose:(id:string) => setMemoId(old => old === id ? null : old),
    editing,heldIds,conflicts:issueMap,showHeld:() => setSaveOpen(true),choose:setConflictId};
  return <main ref={app} className={styles.app}>
    <header className={styles.top}>
      <button type="button" className={styles.todayLink} onClick={() => {
        flushSync(() => setOther(false)); if (view.current) scrollToDay(view.current,today);
      }}>오늘</button>
      <button type="button" aria-expanded={other} onClick={() => { setOther(!other); dismiss(); }}>그 밖</button>
      <button type="button" aria-label="되돌리기" disabled={store.readOnly} onClick={accountUndo}>↶</button>
      <SaveBadge store={store} open={saveOpen} setOpen={setSaveOpen} />
    </header>
    {store.readOnly && <p>이 탭에서는 읽을 수만 있습니다.</p>}
    <div ref={view} className={styles.viewport} data-tu-scroll="days" onScroll={extend}>
      {other ? <DayBlock key="undated" {...dayProps} block={data.undated}/> :
        data.days.map(block => <DayBlock key={block.date!} {...dayProps} block={block}/>)}
    </div>
    {menuTask && <LineMenu task={menuTask} choose={chooseMenu} close={() => setMenuId(null)} />}
    {moving && <MoveSheet value={moving.do_date} choose={move} close={() => setMoveId(null)} />}
    {conflict && <ConflictPick store={store} conflict={conflict} close={() => setConflictId(null)} />}
    {toast && <Toast message={toast} undo={accountUndo} dismiss={dismiss} />}
  </main>;
}
