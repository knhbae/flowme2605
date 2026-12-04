'use client';
import { Suspense, lazy, useEffect, useRef, type ReactNode } from 'react';
import type { TuOccurrence, TuRepeat, TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import styles from './Repeat.module.css';

export const weekdays = ['월', '화', '수', '목', '금', '토', '일'];

const LazyRepeatRuleSheet = lazy(() =>
  import('./RepeatRuleSheet').then(mod => ({ default: mod.RepeatRuleSheet })),
);

export function RepeatDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const onClose = useRef(close);
  onClose.current = close;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={box}
      className={styles.dialog}
      aria-label={title}
      onCancel={e => {
        e.preventDefault();
        onClose.current();
      }}
    >
      <header>
        <h3>{title}</h3>
        <button type="button" aria-label="닫기" onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function RuleEditor({
  draft,
  minDay,
  save,
  close,
  pane,
  lastDoneOn,
  showExtras,
  forwardEdit,
  sourceSeries,
}: {
  draft: TuRepeatDraft;
  minDay: string;
  save: (row: TuRepeatDraft) => Promise<void>;
  close: () => void;
  pane?: boolean;
  lastDoneOn?: string | null;
  showExtras?: boolean;
  forwardEdit?: boolean;
  sourceSeries?: { repeat: TuRepeat; occurrences: readonly TuOccurrence[] };
}) {
  return (
    <Suspense fallback={null}>
      <LazyRepeatRuleSheet
        draft={draft}
        minDay={minDay}
        save={save}
        close={close}
        pane={pane}
        lastDoneOn={lastDoneOn}
        showExtras={showExtras}
        forwardEdit={forwardEdit}
        sourceSeries={sourceSeries}
      />
    </Suspense>
  );
}
