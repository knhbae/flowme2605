import { useEffect } from 'react';
import styles from './TuToday.module.css';
export function Toast({message, undo, dismiss}: {message: string; undo: () => void; dismiss: () => void}) {
  useEffect(() => { const timer = setTimeout(dismiss, 6000); return () => clearTimeout(timer); }, [message, dismiss]);
  return <div className={styles.toast} role="status">{message} <button type="button" onClick={undo}>되돌리기</button></div>;
}
