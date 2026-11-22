import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import type { TuFolder, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet } from './DateSheet';
import { addDays, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { usePreview } from '../today/preview-context';
import v4 from '../today/TuTodayV4.module.css';
import { FolderSheet } from './FolderSheet';
import styles from './PropertyBar.module.css';

export type PropertySheet='day'|'folder'|'due';
export function PropertyBar({when, due, folderId, folders, onDay, onDue, onFolder, createFolder, onRepeat, close,initialSheet,maxDay,onAnchor,done}: {
  when:TuWhen; maxDay?:string|null;onAnchor?:()=>void;due:string|null; folderId: string | null; folders: readonly TuFolder[]; onDay: (when:TuWhen) => void;
  onDue:(day:string|null)=>void;initialSheet?:PropertySheet|null; onRepeat:(button:HTMLButtonElement)=>void;
  onFolder: (id: string | null) => void; createFolder: (title: string) => void; close: () => void;
  /** today-v4: 완료 ends writing (the keyboard closes). */
  done?: () => void;
}) {
  const [sheet, setSheet] = useState<PropertySheet|null>(initialSheet??null);
  const preview = usePreview();
  const [extra, setExtra] = useState(initialSheet === 'folder' || initialSheet === 'due');
  const bar = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=bar.current,pane=el?.closest<HTMLElement>('[data-tu-pane]');
    if(!el || !pane)return;
    const position=()=>{const r=pane.getBoundingClientRect();
      el.style.setProperty('--tu-pane-left',r.left+'px');el.style.setProperty('--tu-pane-top',Math.max(0,r.top)+'px');el.style.setProperty('--tu-pane-width',r.width+'px');};
    position();const observer=new ResizeObserver(position);observer.observe(pane);window.addEventListener('resize',position);
    return ()=>{observer.disconnect();window.removeEventListener('resize',position);};
  },[]);
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    let tapped: {button: HTMLButtonElement; x: number; y: number} | null = null;
    const touchStart = (event: TouchEvent) => {
      const target = event.target instanceof Element ? event.target.closest('button') : null;
      if (!target || target.disabled || event.touches.length !== 1) return;
      const point = event.touches[0];
      tapped = {button: target, x:point.clientX, y:point.clientY};
      event.preventDefault();
    };
    const touchEnd = (event: TouchEvent) => {
      const point = event.changedTouches[0];
      const action = tapped;
      tapped = null;
      if (!action || !point) return;
      event.preventDefault();
      if (Math.hypot(point.clientX - action.x, point.clientY - action.y) < 10) action.button.click();
    };
    const cancel = () => { tapped = null; };
    element.addEventListener('touchstart', touchStart, {passive:false});
    element.addEventListener('touchend', touchEnd, {passive:false});
    element.addEventListener('touchcancel', cancel);
    return () => {
      element.removeEventListener('touchstart', touchStart);
      element.removeEventListener('touchend', touchEnd);
      element.removeEventListener('touchcancel', cancel);
    };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const follow = () => {
      const inset = Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height);
      bar.current?.style.setProperty('--tu-keyboard-inset', inset + 'px');
    };
    follow();
    viewport.addEventListener('resize', follow);
    viewport.addEventListener('scroll', follow);
    return () => { viewport.removeEventListener('resize', follow); viewport.removeEventListener('scroll', follow); };
  }, []);
  // today-v4 (review fix 1): the line being written stays visible above the chip bar and the keyboard, with one row
  // of room. Re-checked when the keyboard resizes the visual viewport, when focus moves to another line (Enter), and
  // after the keyboard animation (iOS has no scrollend), never per keystroke.
  useEffect(() => {
    if (!preview) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const reveal = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      const field = document.activeElement;
      if (!(field instanceof HTMLTextAreaElement) || !bar.current) return;
      let view = field.parentElement;
      while (view && !(view.scrollHeight > view.clientHeight && /auto|scroll/.test(getComputedStyle(view).overflowY))) view = view.parentElement;
      if (!view) return;
      const r = field.getBoundingClientRect(), room = 46;
      const bottom = Math.min(bar.current.getBoundingClientRect().top, viewport ? viewport.offsetTop + viewport.height : innerHeight);
      const top = view.getBoundingClientRect().top + 56; // under a pinned day header
      if (r.bottom + room > bottom) view.scrollTop += r.bottom + room - bottom;
      else if (r.top < top) view.scrollTop -= top - r.top;
    }); };
    reveal();
    const timers = [setTimeout(reveal, 350), setTimeout(reveal, 800)];
    viewport?.addEventListener('resize', reveal);
    document.addEventListener('focusin', reveal);
    return () => { cancelAnimationFrame(frame); timers.forEach(clearTimeout); viewport?.removeEventListener('resize', reveal); document.removeEventListener('focusin', reveal); };
  }, [preview]);
  const keepFocus = (event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
  };
  const sheets = <>
    {sheet === 'day' && <DateSheet value={when.do_date} {...{maxDay,onAnchor}} when={when} chooseWhen={value => { onDay(value); setSheet(null); }} />}
    {sheet === 'due' && <DateSheet due value={due} choose={value=>{onDue(value);setSheet(null);}}/>}
    {sheet === 'folder' && <FolderSheet value={folderId} folders={folders}
      choose={value => { onFolder(value); setSheet(null); }} create={title => { createFolder(title); setSheet(null); }} />}</>;
  if (preview) {
    // today-v4 (V8-4): date chips above the keyboard. A chip moves the line through the same path as 하는 날; the tap
    // never takes focus, so the keyboard and an IME composition stay.
    const today = localToday(), tomorrow = addDays(today, 1);
    const on = (day: string) => when.do_unit === 'day' && when.do_date === day;
    const pick = (day: string) => { if (maxDay && day > maxDay) { setSheet('day'); return; } setSheet(null);
      onDay({do_unit: 'day', do_date: day, do_time: when.do_unit === 'day' ? when.do_time : null}); };
    return <div ref={bar} className={styles.bar + ' ' + v4.dbar} aria-label="줄 속성" role="group" data-tu-date-chips=""
      onPointerDown={keepFocus} onMouseDown={keepFocus}>
      {/* The chips scroll sideways inside the bar at large text; 완료 stays pinned at the right. */}
      <div className={v4.dscroll}>
        <button type="button" aria-pressed={on(today)} onClick={() => pick(today)}>오늘</button>
        <button type="button" aria-pressed={on(tomorrow)} onClick={() => pick(tomorrow)}>내일</button>
        <button type="button" aria-expanded={sheet === 'day'} onClick={() => setSheet(sheet === 'day' ? null : 'day')}>날짜 정하기</button>
        <button type="button" aria-expanded={extra} className={v4.dmore} onClick={() => { setExtra(!extra); if (extra && sheet !== 'day') setSheet(null); }}>더 보기</button>
      </div>
      <button type="button" className={v4.dok} onClick={done ?? close}>완료</button>
      {extra && <div className={v4.dextra}>
        <button type="button" aria-expanded={sheet === 'folder'} onClick={() => setSheet(sheet === 'folder' ? null : 'folder')}>폴더</button>
        <button type="button" aria-expanded={sheet === 'due'} onClick={()=>setSheet(sheet==='due'?null:'due')}>마감일</button>
        <button type="button" onClick={event=>{setSheet(null);onRepeat(event.currentTarget);}}>반복</button></div>}
      {sheets}
    </div>;
  }
  return <div ref={bar} className={styles.bar} aria-label="줄 속성" role="group"
    onPointerDown={keepFocus} onMouseDown={keepFocus}>
    <button type="button" aria-expanded={sheet === 'folder'} onClick={() => setSheet(sheet === 'folder' ? null : 'folder')}>폴더</button>
    <button type="button" aria-expanded={sheet === 'day'} onClick={() => setSheet(sheet === 'day' ? null : 'day')}>하는 날</button>
    <button type="button" aria-expanded={sheet === 'due'} onClick={()=>setSheet(sheet==='due'?null:'due')}>마감일</button>
    <button type="button" onClick={event=>{setSheet(null);onRepeat(event.currentTarget);}}>반복</button>
    <button type="button" className={styles.close} onClick={close}>닫기</button>
    {sheets}
  </div>;
}
