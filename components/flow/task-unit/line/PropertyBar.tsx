import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import type { TuFolder } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet } from './DateSheet';
import { FolderSheet } from './FolderSheet';
import styles from './PropertyBar.module.css';

export function PropertyBar({day, folderId, folders, onDay, onFolder, createFolder, close}: {
  day: string | null; folderId: string | null; folders: readonly TuFolder[]; onDay: (day: string | null) => void;
  onFolder: (id: string | null) => void; createFolder: (title: string) => void; close: () => void;
}) {
  const [sheet, setSheet] = useState<'day' | 'folder' | null>(null);
  const bar = useRef<HTMLDivElement>(null);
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
    <button type="button" className={styles.close} onClick={close}>닫기</button>
    {sheet === 'day' && <DateSheet value={day} choose={value => { onDay(value); setSheet(null); }} />}
    {sheet === 'folder' && <FolderSheet value={folderId} folders={folders}
      choose={value => { onFolder(value); setSheet(null); }} create={title => { createFolder(title); setSheet(null); }} />}
  </div>;
}
