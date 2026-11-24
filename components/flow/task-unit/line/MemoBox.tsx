import { useLayoutEffect, useRef, useState } from 'react';
import { clipTuText, TU_MEMO_LIMIT } from '../../../../lib/flow/task-unit/model/limits';
import type { TuStore, TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import { fitText, observeText } from './auto-height';
import { arrowAcross } from './arrow-slot';
import { usePreview } from '../today/preview-context';
import styles from './TuLine.module.css';

export function MemoBox({id, store, memo, open, close, place, onEditing}: {
  id: string; store: TuStore; memo: string | null; open: boolean; close: () => void;
  place: () => TuPlace; onEditing: (active: boolean) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const preview = usePreview();
  const [limited, setLimited] = useState(false);
  const initialMemo = useRef(memo ?? '');
  const composing = useRef(false);
  const editing = useRef(false);
  const base = useRef(0);
  const settled = useRef('');
  const key = 'memo:' + id;
  const notify = useRef(onEditing);
  notify.current = onEditing;
  const begin = () => {
    if (editing.current || store.readOnly) return;
    editing.current = true;
    base.current = store.getTask(id)?.seq ?? 0;
    settled.current = ref.current?.value ?? '';
    store.beginEdit(key); notify.current(true);
  };
  const end = () => {
    if (!editing.current) return;
    editing.current = false; composing.current = false;
    store.endEdit(key); notify.current(false);
  };
  useLayoutEffect(() => { if (ref.current) return observeText(ref.current); }, []);
  useLayoutEffect(() => end, [store, key]);
  useLayoutEffect(() => { if (open && ref.current) ref.current.focus(); }, [open]);
  useLayoutEffect(() => {
    const field = ref.current;
    if (field && field !== document.activeElement && field.value !== (memo ?? '')) { field.value = memo ?? ''; fitText(field); }
  }, [memo]);
  const save = (el: HTMLTextAreaElement, ime: boolean) => {
    if (store.readOnly || !editing.current) return;
    if (!ime) {
      let text = clipTuText(el.value, TU_MEMO_LIMIT);
      if (text !== el.value) {
        if (!el.value.startsWith(settled.current) && clipTuText(settled.current, TU_MEMO_LIMIT) === settled.current)
          text = settled.current;
        const caret = Math.min(el.selectionStart, text.length);
        el.value = text;
        el.setSelectionRange(caret, caret);
        setLimited(true);
      }
      settled.current = el.value;
    }
    store.noteInput(key,{text:el.value,caret:el.selectionStart,at:Date.now(),base:base.current,place:place()},ime);
    fitText(el);
  };
  return <><textarea ref={ref} className={styles.memo} rows={1} aria-label="메모" defaultValue={initialMemo.current} readOnly={store.readOnly}
    onFocus={begin}
    onCompositionStart={event => { composing.current = true; save(event.currentTarget,true); }}
    onCompositionEnd={event => { composing.current = false; save(event.currentTarget,false); }}
    onInput={event => save(event.currentTarget,composing.current || (event.nativeEvent as InputEvent).isComposing)}
    onBlur={() => { end(); setLimited(false); close(); }}
    onKeyDown={event => {
      if (store.readOnly || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      // 줄 쓰기 v2.1 (preview, 11/24 feedback): ↑·↓ on the memo's first or last row move to the line above or below.
      if (preview && arrowAcross(event)) { event.preventDefault(); return; }
      if (event.key === 'Backspace' && event.currentTarget.value === '') {
        event.preventDefault(); save(event.currentTarget,false); end(); close();
      }
    }} />{limited && <p className={styles.limit} role="status">메모는 20,000자까지 씁니다.</p>}</>;
}
