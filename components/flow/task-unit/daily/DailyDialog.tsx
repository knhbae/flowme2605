import { useEffect, useRef, type ReactNode } from 'react';
import styles from './Daily.module.css';

export function DailyDialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}) {
  const dialog=useRef<HTMLElement>(null),onClose=useRef(close);
  onClose.current=close;
  useEffect(()=>{
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const root=dialog.current;
    if(!root)return;
    const controls=()=>[...root.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),button:not(:disabled),textarea:not(:disabled),a[href]')];
    (root.querySelector<HTMLElement>('[data-daily-initial]')??controls()[0])?.focus();
    function key(event:KeyboardEvent){
      if(event.isComposing || event.keyCode===229)return;
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();onClose.current();return;}
      if(event.key!=='Tab')return;
      const all=controls(),last=event.shiftKey?all[0]:all.at(-1);
      if(last===document.activeElement){event.preventDefault();(event.shiftKey?all.at(-1):all[0])?.focus();}
    }
    root.addEventListener('keydown',key);
    return ()=>{root.removeEventListener('keydown',key);if(previous?.isConnected && document.activeElement===document.body)previous.focus({preventScroll:true});};
  },[]);
  return <div className={styles.backdrop} onClick={event=>{if(event.target===event.currentTarget)close();}}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-label={title} className={styles.dialog}>
      <header><h2>{title}</h2><button type="button" onClick={close}>닫기</button></header>{children}
    </section></div>;
}
