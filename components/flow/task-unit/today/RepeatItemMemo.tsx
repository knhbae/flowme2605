'use client';
// 하위 항목 메모 (묶음 5 2단계, 답 8, 20261202100000): one sub-task of a repeat in the repeat detail.
// - '모든 회차' = the series item's memo (tu_repeats_v1.checklist[].memo), edited like the item's title (the detail's
//   repeat draft, saved 이번부터 with the other series fields).
// - '이번만 · 12/5' = this day's memo (occurrence override own_values.item_memos), saved at once with occ.put.
// With neither, one '+ 메모' opens a box; its first save asks once where it goes. Leaving before answering keeps the text
// where a repeat memo always went (모든 회차), the same rule as the repeat's own memo.
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { createDetailAutosave, DETAIL_AUTOSAVE_MS, subscribePageHideFlush, type DetailAutosave } from './detail-autosave';
import s from '../repeat/RepeatEdit.module.css';

export type RepeatItemMemoProps = {
  itemId: string;
  itemTitle: string;
  all: string | undefined;
  once: string | undefined;
  /** '12/5' */
  occDay: string;
  allDisabled: boolean;
  /** The item is not on this day's series yet (just added), or the round is closed. */
  onceDisabled: boolean;
  /** '모든 회차' text changed (the detail keeps it in its repeat draft and autosaves it with the series). */
  allInput: (text: string, composing: boolean) => void;
  allCompositionStart: () => void;
  allCompositionEnd: (text: string) => void;
  /** The first memo's answer was 모든 회차: set it and save the series now. */
  commitAll: (text: string, flushStore: boolean) => void;
  /** '이번만' text to save (empty removes it). */
  saveOnce: (text: string, flushStore: boolean) => void;
  /** r6 원칙 2 (Codex r5 1): writing starts in a box that shows the saved text (no draft yet): the detail keeps the round
   * version on screen now and saves this box with it. */
  onceFocus?: () => void;
};

function useAutosave(save: (text: string, hide: boolean) => void): DetailAutosave<string> {
  const saveRef = useRef(save);
  saveRef.current = save;
  const ref = useRef<DetailAutosave<string> | null>(null);
  if (!ref.current) {
    ref.current = createDetailAutosave<string>({
      delayMs: DETAIL_AUTOSAVE_MS,
      save(text, meta) { saveRef.current(text, meta.reason === 'hide'); },
    });
  }
  return ref.current;
}

const composingOf = (e: { nativeEvent: unknown }) => Boolean((e.nativeEvent as { isComposing?: boolean }).isComposing);

export function RepeatItemMemo(p: RepeatItemMemoProps) {
  const [allShown, setAllShown] = useState(false);
  const [onceShown, setOnceShown] = useState(false);
  const [onceDraft, setOnceDraft] = useState<string | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const firstRef = useRef('');
  const [ask, setAsk] = useState(false);
  const chooseRef = useRef<(to: 'all' | 'once', hide: boolean) => void>(() => {});

  const onceSave = useAutosave((text, hide) => p.saveOnce(text, hide));
  const firstSave = useAutosave((text, hide) => {
    if (!text.trim()) return;
    if (hide) chooseRef.current('all', true);
    else setAsk(true);
  });

  useEffect(() => {
    // Leaving while '어디에 둘까요?' waits (the box is no longer dirty) keeps the text in 모든 회차 (Codex detail-move P1 5).
    const leave = () => {
      onceSave.flush('hide');
      if (!firstSave.flush('hide') && firstRef.current.trim()) chooseRef.current('all', true);
    };
    const off = subscribePageHideFlush(leave);
    return () => { off(); leave(); };
  }, [onceSave, firstSave]);

  const choose = (to: 'all' | 'once', hide: boolean) => {
    const text = firstRef.current;
    firstSave.cancel();
    setAsk(false);
    if (!text.trim()) return;
    firstRef.current = '';
    setFirst(null);
    if (to === 'all' || p.onceDisabled) {
      setAllShown(true);
      p.commitAll(text, hide);
    } else {
      setOnceShown(true);
      setOnceDraft(text);
      p.saveOnce(text, hide);
    }
  };
  chooseRef.current = choose;

  const hasAll = allShown || p.all !== undefined;
  const hasOnce = onceShown || p.once !== undefined || onceDraft !== null;
  const name = p.itemTitle.trim() || '하위 할 일';
  // Enter adds a line in a memo; while composing, Esc and Tab do nothing either (IME rule).
  const keyGuard = (e: KeyboardEvent<HTMLTextAreaElement>, composing: boolean) => {
    if (isImeComposing(e, composing) && (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab' || e.code === 'Enter')) e.preventDefault();
  };

  return (
    <div className={s.itemMemoBox} data-v4-item-memo-box={p.itemId}>
      {hasAll && (
        <>
          {hasOnce && <span className={s.itemMemoLabel}>모든 회차</span>}
          <textarea aria-label={name + ' 메모 (모든 회차)'} placeholder="회차마다 보여요" data-v4-item-memo-all=""
            value={p.all ?? ''} disabled={p.allDisabled}
            onCompositionStart={() => p.allCompositionStart()}
            onCompositionEnd={e => p.allCompositionEnd(e.currentTarget.value)}
            onChange={e => p.allInput(e.target.value, composingOf(e))}
            onKeyDown={e => keyGuard(e, false)} />
        </>
      )}
      {hasOnce && (
        <>
          <span className={s.itemMemoLabel}>이번만 · {p.occDay}</span>
          <textarea aria-label={name + ' 메모 (이번만)'} placeholder={p.occDay + '에만 보여요'} data-v4-item-memo-once=""
            value={onceDraft ?? p.once ?? ''} disabled={p.onceDisabled}
            onFocus={() => { if (onceDraft === null) p.onceFocus?.(); }}
            onCompositionStart={() => onceSave.onCompositionStart()}
            onCompositionEnd={e => { const v = e.currentTarget.value; setOnceDraft(v); onceSave.onCompositionEnd(v); }}
            onChange={e => { const v = e.target.value; setOnceDraft(v); onceSave.onInput(v, composingOf(e)); }}
            onKeyDown={e => keyGuard(e, onceSave.isComposing())}
            onBlur={e => { onceSave.onBlur(e.currentTarget.value); }} />
        </>
      )}
      {!hasAll && !hasOnce && first !== null && (
        <>
          <textarea autoFocus aria-label={name + ' 메모'} placeholder="메모" data-v4-item-memo-first="" value={first}
            disabled={p.allDisabled && p.onceDisabled}
            onFocus={() => { if (onceDraft === null) p.onceFocus?.(); }}
            onCompositionStart={() => firstSave.onCompositionStart()}
            onCompositionEnd={e => { const v = e.currentTarget.value; firstRef.current = v; setFirst(v); firstSave.onCompositionEnd(v); }}
            onChange={e => { const v = e.target.value; firstRef.current = v; setFirst(v); firstSave.onInput(v, composingOf(e)); }}
            onKeyDown={e => keyGuard(e, firstSave.isComposing())}
            onBlur={e => { firstSave.onBlur(e.currentTarget.value); }} />
          {ask && first.trim() && (
            <div className={s.itemMemoAsk} role="group" aria-label="메모를 어디에 둘까요" data-v4-item-memo-ask="">
              <span>어디에 둘까요?</span>
              <button type="button" data-v4-item-memo-to="all" disabled={p.allDisabled} onMouseDown={e => e.preventDefault()}
                onClick={() => choose('all', false)}>모든 회차에</button>
              <button type="button" data-v4-item-memo-to="once" disabled={p.onceDisabled} onMouseDown={e => e.preventDefault()}
                onClick={() => choose('once', false)}>이번만({p.occDay})</button>
            </div>
          )}
        </>
      )}
      {!hasAll && !hasOnce && first === null && !(p.allDisabled && p.onceDisabled) && (
        <button type="button" className={s.itemMemoAdd} data-v4-item-memo-add="" onClick={() => setFirst('')}>+ 메모</button>
      )}
      {hasAll !== hasOnce && (
        <button type="button" className={s.itemMemoAdd} data-v4-item-memo-add={hasAll ? 'once' : 'all'}
          disabled={hasAll ? p.onceDisabled : p.allDisabled}
          onClick={() => (hasAll ? setOnceShown(true) : setAllShown(true))}>
          {hasAll ? '+ 이번만 메모' : '+ 모든 회차 메모'}</button>
      )}
    </div>
  );
}
