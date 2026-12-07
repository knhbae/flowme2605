'use client';
// 붙여 넣기 규칙 (다음 묶음 A③·G④·G④-2, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html): the question for more than 10
// pasted lines. LineV21 loads it on its first use (G-02: not in the first screen's code); the notice after the lines went in
// is paste-notice.ts.
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { PASTE_MAX, type PasteList } from '../../../../lib/flow/task-unit/actions/paste-lines';
import { SheetHead, SheetSection } from '../today/SheetShell';
import styles from '../today/TuToday.module.css';
import p from './PasteAsk.module.css';

/**
 * G④-2: '할 일 14개를 넣을까요?' · '빈 줄 3개는 뺐어요', the first three lines and '… 11개 더', [한 줄로 넣기] [14개 넣기].
 * Past 50 lines it also says the rest stay out. The first button takes focus (the line's edit ends with what was typed).
 */
export function PasteAsk({ list, close, many, one }: { list: PasteList; close: () => void; many: () => void; one: () => void }) {
  const n = list.items.length, title = '할 일 ' + n + '개를 넣을까요?';
  const notes = [list.blank ? '빈 줄 ' + list.blank + '개는 뺐어요' : '',
    list.cut ? '한 번에 ' + PASTE_MAX + '개까지 넣어요. 나머지 ' + list.cut + '줄은 빼요' : ''].filter(Boolean).join(' · ');
  const start = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { start.current?.focus({ preventScroll: true }); }, []);
  return createPortal(<div className={styles.overlay} data-v4-scrim="" onClick={close}>
    <SheetSection close={close} className={styles.sheet + ' ' + p.sheet} role="dialog" aria-modal="true" aria-label={title} data-v4-paste-ask=""
      onClick={e => e.stopPropagation()}>
      <SheetHead title={title} close={close} />
      {notes && <p className={p.note} data-v4-paste-note="">{notes}</p>}
      <ul className={p.list}>{list.items.slice(0, 3).map((t, i) => <li key={i}>{t}</li>)}
        {n > 3 && <li className={p.more}>… {n - 3}개 더</li>}</ul>
      <div className={p.btns}>
        <button type="button" data-v4-paste-one="" onClick={one}>한 줄로 넣기</button>
        <button type="button" ref={start} className={p.pri} data-sheet-start="" data-v4-paste-many="" onClick={many}>{n}개 넣기</button>
      </div>
    </SheetSection>
  </div>, document.body);
}
