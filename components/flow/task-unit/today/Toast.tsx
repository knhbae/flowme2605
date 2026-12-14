import { useEffect, useState } from 'react';
import styles from './TuToday.module.css';
export const TOAST_MS = 6000;
export const TOAST_ACTION_MS = 10000;
export function toastDurationMs(hasAction: boolean) {
  return hasAction ? TOAST_ACTION_MS : TOAST_MS;
}
/** hold: the change is still on its way (저장 믿음 12/1); the timer starts once it has an answer. undo: none for a refused change.
 * extra: one more button (저장 상태, 후기 쓰기). Pauses while pointer hovers or focus is inside, and restarts on leave. */
export function Toast({message, undo, dismiss, hold = false, extra}: {message: string; undo?: () => void; dismiss: () => void; hold?: boolean;
  extra?: {label: string; run: () => void}}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const hasAction = Boolean(undo || extra);
  const paused = hold || hovered || focused;
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(dismiss, toastDurationMs(hasAction));
    return () => clearTimeout(timer);
  }, [message, dismiss, paused, hasAction]);
  return <div className={styles.toast} role="status" data-tu-toast=""
    onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}
    onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false); }}>
    {message}{extra && <> <button type="button" onClick={extra.run}>{extra.label}</button></>}
    {undo && <> <button type="button" onClick={undo}>되돌리기</button></>}</div>;
}
