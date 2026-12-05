import { useEffect } from 'react';
import styles from './TuToday.module.css';
/** hold: the change is still on its way (저장 믿음 12/1); the 6 s start once it has an answer. undo: none for a refused change.
 * extra: one more button (저장 상태). */
export function Toast({message, undo, dismiss, hold = false, extra}: {message: string; undo?: () => void; dismiss: () => void; hold?: boolean;
  extra?: {label: string; run: () => void}}) {
  useEffect(() => { if (hold) return; const timer = setTimeout(dismiss, 6000); return () => clearTimeout(timer); }, [message, dismiss, hold]);
  return <div className={styles.toast} role="status" data-tu-toast="">{message}{extra && <> <button type="button" onClick={extra.run}>{extra.label}</button></>}
    {undo && <> <button type="button" onClick={undo}>되돌리기</button></>}</div>;
}
