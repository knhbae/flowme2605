'use client';
// 이어진 일 · 다음 할 일 (DETAIL-MOVE-v1.md 7행, 사용자 승인). A small sheet right where the task was finished:
//   다음 할 일                                   ✕
//   ← 장보기에서
//   [ 제목                                    ]
//   [오늘] [내일] [날짜 없음]
//   (폴더)                                  [넣기]
// Enter (not while composing) or 넣기 writes the task and its `after` in one command. Esc · ✕ · the scrim close it.
// NextTaskHost listens for openNextTask (next-task-event.ts) and is rendered by D4Snackbar (lazy v4 chunk).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { isTuDate, localToday } from '../../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import { nextTaskChoices, nextTaskDefaultWhen, nextTaskFolder, nextTaskOffered, nextTaskOps, sameNextWhen, type NextWhen }
  from '../../../../../lib/flow/task-unit/actions/next-task';
import { TU_TITLE_LIMIT } from '../../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { snack } from '../preview-context';
import { SheetHead, useSheetClose } from '../SheetShell';
import { OPEN_NEXT_TASK_EVENT, type NextTaskRequest } from './next-task-event';
import a from './After.module.css';

export const NEXT_TASK_SAVE_FAILED = '저장하지 못했습니다. 다시 시도해 주세요.';
const titleOf = (t: { title: string } | undefined) => t?.title.trim() || '할 일';

/** Mounted once (D4Snackbar). The sheet is rendered inside the tap that asked for it, so a phone opens its keyboard. */
export function NextTaskHost({ store }: { store: TuStore }) {
  const [from, setFrom] = useState<{ id: string; n: number; date?: string; pick?: boolean } | null>(null);
  const n = useRef(0), input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: Event) => {
      const detail = (e as CustomEvent<NextTaskRequest>).detail;
      const id = detail?.fromId;
      if (!nextTaskOffered(store, id)) return;
      const req = {
        id: id!,
        n: ++n.current,
        ...(detail?.date && isTuDate(detail.date) ? { date: detail.date } : {}),
        ...(detail?.pick ? { pick: true } : {}),
      };
      try { flushSync(() => setFrom(req)); } catch { setFrom(req); }
      input.current?.focus({ preventScroll: true });
    };
    window.addEventListener(OPEN_NEXT_TASK_EVENT, on);
    return () => window.removeEventListener(OPEN_NEXT_TASK_EVENT, on);
  }, [store]);
  if (!from) return null;
  return (
    <NextTaskSheet
      key={from.n}
      store={store}
      fromId={from.id}
      inputRef={input}
      initialWhen={from.date ? { kind: 'day', date: from.date } : undefined}
      initialPick={from.pick}
      close={() => setFrom(old => (old?.n === from.n ? null : old))}
    />
  );
}

export function NextTaskSheet({
  store,
  fromId,
  close,
  inputRef,
  today = localToday(),
  initialWhen,
  initialPick = false,
}: {
  store: TuStore;
  fromId: string;
  close: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  today?: string;
  initialWhen?: NextWhen;
  initialPick?: boolean;
}) {
  const from = store.getTask(fromId);
  const [when, setWhen] = useState<NextWhen>(() =>
    initialWhen ? initialWhen : from ? nextTaskDefaultWhen(from, today) : { kind: 'day', date: today },
  );
  const [pickOpen, setPickOpen] = useState(initialPick);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLElement>(null), own = useRef<HTMLInputElement>(null), composing = useRef(false);
  const field = inputRef ?? own;
  const shut = useRef(close); shut.current = close;
  // Swipe down on the head closes; Esc is handled below so it closes this sheet alone (not 자세히 under it).
  useSheetClose(close, box, { escape: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // While composing, Esc only ends the composition: nothing under the sheet (자세히, the today screen) acts on it either.
      if (isImeComposing(e, composing.current)) { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      shut.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // The task it follows went away (another device, 되돌리기): nothing to follow.
  useEffect(() => store.subscribe(() => { const t = store.getTask(fromId); if (!t || t.deleted_at) shut.current(); }), [store, fromId]);
  useEffect(() => { if (document.activeElement !== field.current) field.current?.focus({ preventScroll: true }); }, [field]);
  if (!from || from.deleted_at) return null;
  const folderId = nextTaskFolder(store, from);
  const folder = folderId ? store.getFolders().find(f => f.id === folderId)?.title ?? null : null;
  const choices = nextTaskChoices(from, today);

  async function submit() {
    if (busy) return;
    const text = field.current?.value ?? '';
    if (!text.trim()) { field.current?.focus({ preventScroll: true }); return; }
    let ops: TuOp[];
    try { ops = nextTaskOps(store, store.getTask(fromId), text, when, today); }
    catch (e) { setError(e instanceof Error ? e.message : NEXT_TASK_SAVE_FAILED); return; }
    if (!ops.length) return;
    setBusy(true); setError('');
    try { await store.commitOps(ops); }
    catch { setBusy(false); setError(NEXT_TASK_SAVE_FAILED); return; }
    close();
    const put = ops[0];
    const title = put.kind === 'task.put' ? put.row.title : text.trim();
    snack({ text: '‘' + titleOf(from) + '’ 다음 할 일을 넣었어요', sub: '→ ' + title, undo: { firstOpId: put.opId },
      ...(when.kind === 'day' ? { view: when.date } : {}) });
  }

  return <div className={a.overlay} data-v4-scrim="" data-v4-next-task="" onClick={close}>
    <section ref={box} className={a.sheet} role="dialog" aria-modal="true" aria-label="다음 할 일" data-v4-sheet="box"
      onClick={e => e.stopPropagation()}>
      <SheetHead title="다음 할 일" close={close} />
      <p className={a.from} data-v4-next-from="">← {titleOf(from)}에서</p>
      <input ref={field} className={a.title} placeholder="다음에 할 일" aria-label="다음 할 일 제목" maxLength={TU_TITLE_LIMIT}
        enterKeyHint="done" autoComplete="off" data-v4-next-title="" disabled={busy}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          const ime = isImeComposing(e, composing.current);
          if (e.key === 'Enter') { if (!ime) { e.preventDefault(); void submit(); } return; }
          if (e.key === 'Tab' && ime) e.preventDefault();
        }} />
      <div className={a.chips} role="group" aria-label="날짜">
        {choices.map(c => {
          if (c.pick) {
            const matchedFixed = choices.some(x => x.when && sameNextWhen(x.when, when));
            const custom = !matchedFixed && when.kind === 'day';
            const label = custom ? `${Number(when.date.slice(5, 7))}/${Number(when.date.slice(8))} · 날짜 고르기` : c.label;
            return (
              <button
                key={c.key}
                type="button"
                className={a.chip}
                aria-pressed={pickOpen || custom}
                data-v4-next-when={c.key}
                onClick={() => setPickOpen(v => !v)}
              >
                {label}
              </button>
            );
          }
          return (
            <button
              key={c.key}
              type="button"
              className={a.chip}
              aria-pressed={Boolean(c.when && sameNextWhen(c.when, when))}
              data-v4-next-when={c.key}
              onClick={() => {
                if (c.when) setWhen(c.when);
                setPickOpen(false);
              }}
            >
              {c.label}
            </button>
          );
        })}
      </div>
      {pickOpen && (
        <div className={a.datePick} data-v4-next-date-picker="">
          <input
            type="date"
            className={a.dateInput}
            aria-label="다음 할 일 날짜"
            value={when.kind === 'day' ? when.date : today}
            min={today}
            onChange={e => {
              if (isTuDate(e.target.value)) {
                setWhen({ kind: 'day', date: e.target.value });
                setPickOpen(false);
              }
            }}
          />
        </div>
      )}
      <div className={a.foot}>
        <span className={a.folder} data-v4-next-folder="">{folder ?? '폴더 없음'}</span>
        <button type="button" className={a.go} disabled={busy} data-v4-next-save="" onClick={() => void submit()}>넣기</button>
      </div>
      {error && <p className={a.err} role="alert" data-v4-next-error="">{error}</p>}
    </section>
  </div>;
}
