'use client';
// 부탁 링크 주 입구 (ASK-LINK v1.1 2절 1, Codex 2차 FIX 3): a line that reads like an ask, pasted into an empty 할 일 칸, asks
// "붙여 넣은 글을 할 일로 만들까요?". [할 일로 만들기] opens the same ② screen as the 부탁 시트 (AskSheet, the one draft reading
// readIncoming); [그대로 붙여 넣기] pastes it as before. Leaving the ② screen without a link puts the words in the line, so
// nothing pasted is lost. LineV21 loads this on its first use (G-02: not in the first screen's code).
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readIncoming } from '../../../../lib/flow/task-unit/flow/incoming';
import { askDayLabel } from '../../../../lib/flow/task-unit/flow/ask';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { FlowAccess } from '../flows/FlowContext';
import { SheetHead, SheetSection } from '../today/SheetShell';
import { AskSheet } from './AskSheet';
import styles from '../today/TuToday.module.css';
import p from '../line/PasteAsk.module.css';

export const ASK_PASTE_TITLE = '붙여 넣은 글을 할 일로 만들까요?';
/** What the one reading (readIncoming) made of the words: the title, "12/12 (토)까지", the memo — shown before anything goes in. */
export function askPasteWords(text: string, today: string): string[] {
  const draft = readIncoming({ text, from: 'paste' }, today).task;
  return [draft.title, draft.due ? askDayLabel(draft.due) + '까지' : '', draft.memo].filter(Boolean);
}

export function AskPasteOffer({ text, store, flows, today, paste, close }: {
  text: string; store: TuStore; flows: FlowAccess; today: string; paste: () => void; close: () => void;
}) {
  const words = useMemo(() => askPasteWords(text, today), [text, today]);
  const [sheet, setSheet] = useState(false);
  const made = useRef(false);
  const start = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (!sheet) start.current?.focus({ preventScroll: true }); }, [sheet]);
  if (sheet) {
    return <AskSheet store={store} flows={flows} today={today} initialText={text} onMade={() => { made.current = true; }}
      onClose={() => (made.current ? close() : paste())} />;
  }
  return createPortal(<div className={styles.overlay} data-v4-scrim="" onClick={paste}>
    <SheetSection close={paste} className={styles.sheet + ' ' + p.sheet} role="dialog" aria-modal="true" aria-label={ASK_PASTE_TITLE}
      data-ask-paste-offer="" onClick={e => e.stopPropagation()}>
      <SheetHead title={ASK_PASTE_TITLE} close={paste} />
      <ul className={p.list}>{words.map((w, i) => <li key={i}>{w}</li>)}</ul>
      <div className={p.btns}>
        <button type="button" data-ask-paste-as-is="" onClick={paste}>그대로 붙여 넣기</button>
        <button type="button" ref={start} className={p.pri} data-sheet-start="" data-ask-paste-make="" onClick={() => setSheet(true)}>할 일로 만들기</button>
      </div>
    </SheetSection>
  </div>, document.body);
}
