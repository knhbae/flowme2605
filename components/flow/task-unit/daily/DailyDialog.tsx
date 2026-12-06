import { useRef, type ReactNode } from 'react';
import styles from './Daily.module.css';
import { useSheet } from '../today/sheet-focus';
import { useBackLayer } from '../today/back-layers';

export function DailyDialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): a phone focuses the dialog itself, so 찾기 opens without the keyboard until the field is
  // pressed, and with the keyboard up the dialog sits on it (찾을 말 and 닫기 in sight; Codex int-v14 r3 FIX 1); a PC
  // starts in its field (or first control); Tab stays inside; closing gives focus back.
  useSheet(dialog);
  useBackLayer(dialog, close);
  return <div className={styles.backdrop} onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={styles.dialog}
      onKeyDown={event=>{if(event.key==='Escape' && !event.nativeEvent.isComposing && event.keyCode!==229){event.preventDefault();event.stopPropagation();close();}}}>
      <header><h2>{title}</h2><button type="button" onClick={close}>닫기</button></header>{children}
    </section></div>;
}
