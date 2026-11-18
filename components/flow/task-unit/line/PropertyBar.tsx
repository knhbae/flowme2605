import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import type { TuFolder, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet } from './DateSheet';
import { FolderSheet } from './FolderSheet';
import styles from './PropertyBar.module.css';

export type PropertySheet='day'|'folder'|'due';
export function PropertyBar({when, due, folderId, folders, onDay, onDue, onFolder, createFolder, onRepeat, close,initialSheet,maxDay,onAnchor}: {
  when:TuWhen; maxDay?:string|null;onAnchor?:()=>void;due:string|null; folderId: string | null; folders: readonly TuFolder[]; onDay: (when:TuWhen) => void;
  onDue:(day:string|null)=>void;initialSheet?:PropertySheet|null; onRepeat:(button:HTMLButtonElement)=>void;
  onFolder: (id: string | null) => void; createFolder: (title: string) => void; close: () => void;
}) {
  const [sheet, setSheet] = useState<PropertySheet|null>(initialSheet??null);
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
  const keepFocus = (event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
  };
  return <div ref={bar} className={styles.bar} aria-label="줄 속성" role="group"
    onPointerDown={keepFocus} onMouseDown={keepFocus}>
    <button type="button" aria-expanded={sheet === 'folder'} onClick={() => setSheet(sheet === 'folder' ? null : 'folder')}>폴더</button>
    <button type="button" aria-expanded={sheet === 'day'} onClick={() => setSheet(sheet === 'day' ? null : 'day')}>하는 날</button>
    <button type="button" aria-expanded={sheet === 'due'} onClick={()=>setSheet(sheet==='due'?null:'due')}>마감일</button>
    <button type="button" onClick={event=>{setSheet(null);onRepeat(event.currentTarget);}}>반복</button>
    <button type="button" className={styles.close} onClick={close}>닫기</button>
    {sheet === 'day' && <DateSheet value={when.do_date} {...{maxDay,onAnchor}} when={when} chooseWhen={value => { onDay(value); setSheet(null); }} />}
    {sheet === 'due' && <DateSheet due value={due} choose={value=>{onDue(value);setSheet(null);}}/>}
    {sheet === 'folder' && <FolderSheet value={folderId} folders={folders}
      choose={value => { onFolder(value); setSheet(null); }} create={title => { createFolder(title); setSheet(null); }} />}
  </div>;
}
