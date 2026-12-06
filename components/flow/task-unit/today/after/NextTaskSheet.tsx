'use client';
// 이어진 일 · 다음 할 일 (DETAIL-MOVE-v1.md 7행, 사용자 승인). 다음 할 일 v1 (12/5, mockup next-task-link-v1 ③④): every
// entry (줄 ⋯ 메뉴, 자세히, 끝냄 막대, 끝낸 일 접기, 끝냈어요 알림) opens this one sheet at once, with no chip step:
//   08:00 아이 학원 데려다주기                    ✕
//   다음에 할 일
//   [ 제목                                    ]
//   날짜 [같은 날][내일][3일 뒤][7일 뒤][고르기][날짜 없음]
//   시각 [시각 없음][시각 고르기 | 12:00]          (only with a date)
//   폴더 [폴더 없음 · 바꾸기]
//   [넣기]
// Enter (not while composing) or 넣기 writes the task (and its do_time) and its `after` in one command; the notice says
// which task was linked, with 되돌리기, and the new row glows for 2 s with '새로'. Esc · ✕ · the scrim close it.
// NextTaskHost listens for openNextTask (next-task-event.ts) and is rendered by D4Snackbar (lazy v4 chunk).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { isTuDate, localToday } from '../../../../../lib/flow/task-unit/compute/dates';
import { eulReul } from '../../../../../lib/flow/task-unit/compute/today-d4';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import { nextSheetChoices, nextSheetChosen, nextSheetDefaultWhen, nextTaskFolder, nextTaskOffered, nextTaskOps, nextTaskTime, type NextWhen }
  from '../../../../../lib/flow/task-unit/actions/next-task';
import { TU_TITLE_LIMIT } from '../../../../../lib/flow/task-unit/model/limits';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { AFTER_WRITE } from '../../../../../lib/flow/task-unit/model/task-after';
import { FolderFind } from '../../line/FolderPicker';
import { snack } from '../preview-context';
import { SheetHead, useSheetClose } from '../SheetShell';
import { showNewTask } from './AfterTail';
import { OPEN_NEXT_TASK_EVENT, type NextTaskRequest } from './next-task-event';
import a from './After.module.css';

export const NEXT_TASK_SAVE_FAILED = '저장하지 못했습니다. 다시 시도해 주세요.';
const titleOf = (t: { title: string } | undefined) => t?.title.trim() || '할 일';
const monthDay = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));

/** Keep the chosen day and time visible when confirming the linked task. */
export function nextTaskNotice(title: string, when: NextWhen, today: string): string {
  const time = when.kind === 'day' ? nextTaskTime(when.time) : null;
  const day = when.kind === 'day' && when.date !== today ? monthDay(when.date) : null;
  const schedule = [day, time].filter(Boolean).join(' ');
  const notice = `'${title}'${eulReul(title)} 이어서 넣었어요`;
  return schedule ? notice + ' · ' + schedule : notice;
}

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
    initialWhen ? initialWhen : from ? nextSheetDefaultWhen(from, today) : { kind: 'day', date: today },
  );
  const [time, setTime] = useState<string | null>(null);
  const [pickOpen, setPickOpen] = useState(initialPick);
  const [timeOpen, setTimeOpen] = useState(false);
  /** undefined: the previous task's folder (nextTaskFolder); a pick from 바꾸기 otherwise. */
  const [folderId, setFolderId] = useState<string | null | undefined>(undefined);
  const [folderOpen, setFolderOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const box = useRef<HTMLElement>(null), own = useRef<HTMLInputElement>(null), composing = useRef(false);
  const field = inputRef ?? own;
  const shut = useRef(close); shut.current = close;
  const folderShown = useRef(false); folderShown.current = folderOpen;
  // Swipe down on the head closes; Esc is handled below so it closes this sheet alone (not 자세히 under it).
  useSheetClose(close, box, { escape: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // While composing, Esc only ends the composition: nothing under the sheet (자세히, the today screen) acts on it either.
      if (isImeComposing(e, composing.current)) { e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      // The folder finder open: Esc closes it alone.
      if (folderShown.current) { setFolderOpen(false); return; }
      shut.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  // The task it follows went away (another device, 되돌리기): nothing to follow.
  useEffect(() => store.subscribe(() => { const t = store.getTask(fromId); if (!t || t.deleted_at) shut.current(); }), [store, fromId]);
  useEffect(() => { if (document.activeElement !== field.current) field.current?.focus({ preventScroll: true }); }, [field]);
  if (!from || from.deleted_at) return null;
  const folderNow = folderId === undefined ? nextTaskFolder(store, from) : folderId;
  const folders = store.getFolders();
  const folderName = folderNow ? folders.find(f => f.id === folderNow && !f.deleted_at)?.title ?? null : null;
  const choices = nextSheetChoices(from, today);
  const chosen = nextSheetChosen(choices, when);
  const fromTime = from.do_time ? from.do_time.slice(0, 5) + ' ' : '';
  const dated = when.kind === 'day';

  async function submit() {
    if (busy) return;
    const text = field.current?.value ?? '';
    if (!text.trim()) { field.current?.focus({ preventScroll: true }); return; }
    const target: NextWhen = when.kind === 'day' ? { ...when, time } : when;
    let ops: TuOp[];
    try { ops = nextTaskOps(store, store.getTask(fromId), text, target, today, AFTER_WRITE, { folderId }); }
    catch (e) { setError(e instanceof Error ? e.message : NEXT_TASK_SAVE_FAILED); return; }
    if (!ops.length) return;
    setBusy(true); setError('');
    try { await store.commitOps(ops); }
    catch { setBusy(false); setError(NEXT_TASK_SAVE_FAILED); return; }
    close();
    const put = ops[0];
    const title = put.kind === 'task.put' ? put.row.title : text.trim();
    snack({ text: nextTaskNotice(title, target, today), duration: 4000, undo: { firstOpId: put.opId },
      ...(target.kind === 'day' && target.date !== today ? { view: target.date } : {}) });
    showNewTask(put.id);
  }

  return <div className={a.overlay} data-v4-scrim="" data-v4-next-task="" onClick={close}>
    <section ref={box} className={a.sheet} role="dialog" aria-modal="true" aria-label="다음 할 일" data-v4-sheet="box"
      onClick={e => e.stopPropagation()}>
      <SheetHead close={close} title={<span className={a.head}>
        <small className={a.headFrom} data-v4-next-from="">{fromTime}{titleOf(from)}</small>다음에 할 일</span>} />
      <input ref={field} className={a.title} placeholder="다음에 할 일" aria-label="다음 할 일 제목" maxLength={TU_TITLE_LIMIT}
        enterKeyHint="done" autoComplete="off" data-v4-next-title="" data-back-original="" disabled={busy}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
        onKeyDown={e => {
          const ime = isImeComposing(e, composing.current);
          if (e.key === 'Enter') { if (!ime) { e.preventDefault(); void submit(); } return; }
          if (e.key === 'Tab' && ime) e.preventDefault();
        }} />
      <div className={a.row}>
        <span className={a.rowLabel} id={'next-date-' + fromId}>날짜</span>
        <div className={a.chips} role="group" aria-labelledby={'next-date-' + fromId}>
          {choices.map(c => {
            // Exactly one chip pressed: the chosen one (nextSheetChosen); 고르기 shows the picked date and, open, aria-expanded.
            if (c.pick) {
              const label = chosen === c.key && when.kind === 'day' ? (when.date === today ? '오늘' : monthDay(when.date)) : c.label;
              return <button key={c.key} type="button" className={a.chip} aria-pressed={chosen === c.key} aria-expanded={pickOpen}
                data-v4-next-when={c.key} onClick={() => setPickOpen(v => !v)}>{label}</button>;
            }
            return <button key={c.key} type="button" className={a.chip} aria-pressed={chosen === c.key}
              data-v4-next-when={c.key} onClick={() => { if (c.when) setWhen(c.when); setPickOpen(false); }}>{c.label}</button>;
          })}
        </div>
      </div>
      {pickOpen && (
        <div className={a.datePick} data-v4-next-date-picker="">
          <input type="date" className={a.dateInput} aria-label="다음 할 일 날짜" value={when.kind === 'day' ? when.date : today} min={today}
            onChange={e => { if (isTuDate(e.target.value)) { setWhen({ kind: 'day', date: e.target.value }); setPickOpen(false); } }} />
        </div>
      )}
      {dated && <div className={a.row} data-v4-next-time-row="">
        <span className={a.rowLabel} id={'next-time-' + fromId}>시각</span>
        <div className={a.chips} role="group" aria-labelledby={'next-time-' + fromId}>
          <button type="button" className={a.chip} aria-pressed={!time} data-v4-next-time="none"
            onClick={() => { setTime(null); setTimeOpen(false); }}>시각 없음</button>
          <button type="button" className={a.chip} aria-pressed={!!time || timeOpen} aria-expanded={timeOpen} data-v4-next-time="pick"
            onClick={() => setTimeOpen(v => !v)}>{time ?? '시각 고르기'}</button>
        </div>
      </div>}
      {dated && timeOpen && (
        <div className={a.datePick} data-v4-next-time-picker="">
          <input type="time" className={a.timeInput} aria-label="다음 할 일 시각" step={300} value={time ?? ''}
            onChange={e => { const t = nextTaskTime(e.target.value); if (t) setTime(t); }} />
        </div>
      )}
      <div className={a.row}>
        <span className={a.rowLabel}>폴더</span>
        <button type="button" className={a.chip} aria-expanded={folderOpen} data-v4-next-folder="" onClick={() => setFolderOpen(v => !v)}>
          {(folderName ?? '폴더 없음') + ' · 바꾸기'}</button>
      </div>
      {folderOpen && <FolderFind mode="inline" folders={folders} tasks={store.getTasks()} value={folderNow} title="폴더"
        pick={id => { setFolderId(id); setFolderOpen(false); }} close={() => setFolderOpen(false)} />}
      <button type="button" className={a.go + ' ' + a.goWide} disabled={busy} data-v4-next-save="" onClick={() => void submit()}>넣기</button>
      {error && <p className={a.err} role="alert" data-v4-next-error="">{error}</p>}
    </section>
  </div>;
}
