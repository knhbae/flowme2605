import { useLayoutEffect, useRef } from 'react';
import type { TuStore, TuPlace } from '../../../../lib/flow/task-unit/model/store-port';
import { fitText, observeText } from './auto-height';
import styles from './TuLine.module.css';

export function MemoBox({id, store, memo, open, close, place, onEditing}: {
  id: string; store: TuStore; memo: string | null; open: boolean; close: () => void;
  place: () => TuPlace; onEditing: (active: boolean) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const initialMemo = useRef(memo ?? '');
  const composing = useRef(false);
  const editing = useRef(false);
  const base = useRef(0);
  const key = 'memo:' + id;
  const notify = useRef(onEditing);
  notify.current = onEditing;
  const begin = () => {
    if (editing.current || store.readOnly) return;
    editing.current = true;
    base.current = store.getTask(id)?.seq ?? 0;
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
    store.noteInput(key,{text:el.value,caret:el.selectionStart,at:Date.now(),base:base.current,place:place()},ime);
  };
  return <textarea ref={ref} className={styles.memo} rows={1} aria-label="메모" defaultValue={initialMemo.current} readOnly={store.readOnly}
    onFocus={begin}
    onCompositionStart={event => { composing.current = true; save(event.currentTarget,true); }}
    onCompositionEnd={event => { composing.current = false; save(event.currentTarget,false); }}
    onInput={event => { fitText(event.currentTarget); save(event.currentTarget,composing.current || (event.nativeEvent as InputEvent).isComposing); }}
    onBlur={() => { end(); close(); }}
    onKeyDown={event => {
      if (store.readOnly || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Backspace' && event.currentTarget.value === '') {
        event.preventDefault(); save(event.currentTarget,false); end(); close();
      }
    }} />;
}
