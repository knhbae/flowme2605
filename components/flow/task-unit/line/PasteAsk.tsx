'use client';
// 붙여 넣기 규칙 (다음 묶음 A③·G④·G④-2, 12/8, mockup subtask-ongoing-mockup/next-batch-v2.html): the question for more than 10
// pasted lines and the notice after they went in. Loaded with LineV21 (preview accounts only).
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { PASTE_MAX, pasteMade, pasteUndoOps, type PasteList } from '../../../../lib/flow/task-unit/actions/paste-lines';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../today/preview-context';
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

/** Waits for the line's own save (its edit just ended), at most 2 s. */
function settled(store: TuStore) {
  const flush = (store as Partial<{ flush(): Promise<void> }>).flush;
  return Promise.race([flush ? flush.call(store).catch(() => {}) : undefined, new Promise(done => setTimeout(done, 2000))]);
}

/** 되돌리기 of a paste: the tasks it made go to 휴지통 as one batch (one deleteBatch), the line's title goes back. */
async function undoPaste(store: TuStore, made: readonly string[], titled: { id: string; before: string; after: string } | null) {
  const ids = [...made, ...(titled ? [titled.id] : [])];
  const at = document.activeElement;
  if (at instanceof HTMLTextAreaElement && ids.includes(at.dataset.tuTitle ?? '')) at.blur();
  await settled(store);
  const ops = pasteUndoOps(id => store.getTask(id), made, titled);
  if (!ops.length) return;
  try {
    await store.commitOps(ops);
    snack({ text: '되돌렸어요', track: ops.map(op => op.id) });
  } catch { snack({ text: '되돌리지 못했어요. 다시 해 주세요.' }); }
}

/** Where the lines went (A③ · G④): '하위 할 일 3개를 넣었어요', '이사 준비에 3개를 넣었어요', '할 일 3개를 넣었어요'. */
export function pasteWords(sub: boolean, folder: string | null): (n: number) => string {
  return n => (sub ? '하위 할 일 ' : folder ? folder + '에 ' : '할 일 ') + n + '개를 넣었어요';
}

/**
 * The notice after the lines went in: '이사 준비에 3개를 넣었어요 · 되돌리기' (`words`: where they went), waiting on 저장 믿음 for
 * the tasks it wrote. `before`: the line's text before the paste (that line keeps its own task).
 */
export function pasteNotice(store: TuStore, id: string, words: (n: number) => string) {
  return (ops: readonly TuOp[], before: string) => {
    const { made, titled } = pasteMade(ops, id, before);
    const n = made.length + (titled ? 1 : 0);
    if (n < 2) return;
    snack({ text: words(n), action: { label: '되돌리기', run: () => { void undoPaste(store, made, titled); } }, track: [...(titled ? [titled.id] : []), ...made] });
  };
}
