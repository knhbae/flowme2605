'use client';
// 다음 묶음 C② · D② · D③ · D④ · F② (next-batch-v2.1, record-one-place-v1 ④): one record window per task. Head (title, status,
// 완료) → the 하위 line → 오늘 어디까지 (step chips, the number, today's line) → 기록 (tap a line to fix it) → 메모 → buttons.
// A 하위 할 일 has no window: its records stay under its own id and show here with its name. No save button: 완료, Esc, the
// scrim or a swipe writes only what changed, and one notice takes all of it back (store.undoGroup). A finished task, or a
// finished 하위, opens on its done day's line (F②: '끝낸 날 한 줄', the line stays on that day).
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { localToday } from '../../../../../lib/flow/task-unit/compute/dates';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import { amountText, canEndHere, hasTimer, periodWord, stepOf } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { continueNote } from '../../../../../lib/flow/task-unit/compute/task-detail';
import { doneText, slashDay } from '../../../../../lib/flow/task-unit/compute/today-d4';
import { checkCommand } from '../../../../../lib/flow/task-unit/actions/commands';
import { newOpId } from '../../../../../lib/flow/task-unit/model/ids';
import { ONGOING_WRITE, ongoingOf, pauseOngoingOp } from '../../../../../lib/flow/task-unit/model/ongoing';
import {
  PROGRESS_NOTES_WRITE, RECORD_KEYS, recordLabel, recordLimit,
} from '../../../../../lib/flow/task-unit/model/record-extra';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import { readGoal } from '../../../../../lib/flow/task-unit/model/task-extra';
import { useOptionalTaskActions } from '../../actions/TaskActions';
import { subscribePageHideFlush } from '../detail-autosave';
import { snack } from '../preview-context';
import { finishParent } from '../sub-finish';
import { clearSheetNotes, Overlay, stageSheetNote, useSheetJournal, useStoreTick } from './RecordShell';
import { runningTimer, sheetTaskView, taskRecordOp } from './record-model';
import {
  appendedText, composeLine, dayWithWeekday, gatherRecords, kidLine, lineOpened, openStep, planWindow, stepsAfterSave, windowNotice, windowStatus, windowSteps,
  windowTarget, windowTrack, type LineOpened, type StepOpened, type WindowEdit, type WindowLine, type WindowPlan,
} from './record-window';
import s from './record.module.css';
import w from './RecordWindow.module.css';

type Target = NonNullable<ReturnType<typeof windowTarget>>;
type Draft = { amount: number; note: string };
type Retro = Omit<NonNullable<WindowEdit['retro']>, 'opened'>;
const SAVE_FAILED = '저장하지 못했어요. 다시 해 주세요.';
const NOTE_LIMIT_TEXT = '저장 상태에서 가장 오래된 메모를 복사하고 정리해 주세요. 입력한 글은 여기에 있어요.';
const feelSpec = RECORD_KEYS.feel;
const FEELS: [string, string][] = feelSpec?.type === 'choice' ? Object.entries(feelSpec.options) : [];
const round = (v: number) => Math.round(v * 10) / 10;

/** The record window for a task (a 하위 할 일 opens the window of the task above with it chosen). */
export function RecordSheetFor({ store, id, close, progressNotesWrite }: {
  store: TuStore; id: string; close: () => void;
  /** Optional test override for PROGRESS_NOTES_WRITE (defaults to PROGRESS_NOTES_WRITE). */
  progressNotesWrite?: boolean;
}) {
  useStoreTick(store);
  const [target] = useState(() => windowTarget(store, id));
  // The window saves on its way out; until it is drawn (or after it is gone) closing is plain.
  const finishRef = useRef<(() => void) | null>(null);
  if (!target || !store.getTask(target.rootId)) return null;
  const shut = () => { const finish = finishRef.current; if (finish) finish(); else close(); };
  return <Overlay close={shut}><RecordWindow store={store} target={target} close={close} finishRef={finishRef}
    writeNotes={progressNotesWrite ?? PROGRESS_NOTES_WRITE} /></Overlay>;
}

export function RecordWindow({ store, target, close, finishRef, writeNotes, today: fixedToday }: {
  store: TuStore; target: Target; close: () => void; finishRef: MutableRefObject<(() => void) | null>; writeNotes: boolean;
  /** Tests: the day the window writes on. */
  today?: string;
}) {
  const actions = useOptionalTaskActions();
  const journal = useSheetJournal(store);
  const [today] = useState(() => fixedToday ?? localToday());
  const rootId = target.rootId, ro = store.readOnly;
  // What each step had when it was first shown: closing sends only the change over it.
  const opened = useRef<Record<string, StepOpened>>({});
  const openOf = (id: string): StepOpened | null => opened.current[id] ?? (() => {
    const o = openStep(store, id, today);
    if (o) opened.current[id] = o;
    return o;
  })();
  const [step, setStep] = useState(() => windowSteps(store, rootId).some(x => x.id === target.step) ? target.step : rootId);
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => {
    if (target.retro) return {};
    const o = openOf(step);
    return o ? { [step]: { amount: o.amount, note: o.fields.note ?? '' } } : {};
  });
  const [memo, setMemo] = useState(() => store.getTask(rootId)?.memo ?? '');
  // fix1 P0-1: each part keeps what it held when its editing started (value and version); closing sends only a part that
  // differs from that, with that version as its base.
  const memoOpened = useRef({ text: memo, base: store.getTask(rootId)?.seq ?? 0 });
  const [past, setPast] = useState<Record<string, { note: string; remove?: boolean }>>({});
  const pastOpened = useRef<Record<string, LineOpened>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const retroOpened = useRef<LineOpened | null | undefined>(undefined);
  const [retro, setRetro] = useState<Retro | null>(() => {
    const t = target.retro ? store.getTask(target.retro) : undefined;
    if (!t?.done_on) return null;
    const opened = retroOpened.current = lineOpened(store, t.id, t.done_on);
    return { id: t.id, day: t.done_on, feel: opened.fields.feel ?? null, note: opened.fields.note ?? '' };
  });
  const [error, setError] = useState('');
  const composing = useRef(false);
  const closing = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const session = useRef<{ targets: { firstOpId: string }[]; kinds: WindowPlan['kinds'] }>({ targets: [], kinds: [] });
  const chips = useRef<HTMLDivElement>(null);
  const edit = (): WindowEdit => ({ steps: drafts, memo: { opened: memoOpened.current.text, text: memo, base: memoOpened.current.base },
    past: Object.fromEntries(Object.entries(past).map(([key, change]) => [key, { ...change, opened: pastOpened.current[key] }])),
    ...(retro ? { retro: { ...retro, opened: retroOpened.current ?? undefined } } : {}) });
  const latest = useRef(edit);
  latest.current = edit;

  const plan = () => ro ? { commands: [], kinds: [] } as WindowPlan
    : planWindow(store, { rootId, today, opened: opened.current, lines: gatherRecords(store, rootId, today), edit: latest.current() });
  const commit = async (p: WindowPlan) => {
    for (const op of p.commands.flat()) if (op.kind === 'note.put' || op.kind === 'note.delete') stageSheetNote(store, op, journal);
    if (store.durable === false) for (const ops of p.commands) await store.commitOps(ops);
    else await store.commitRecordCommands(p.commands);
    clearSheetNotes(store, journal, [...journal]);
    session.current.targets.push(...p.commands.map(ops => ({ firstOpId: ops[0].opId })));
    session.current.kinds.push(...p.kinds);
    // Only what was just sent is a new starting point (a later save sends only what changes after this one); a part this
    // save did not send keeps what it held when the window opened (fix2, reply68: never another device's line read since).
    opened.current = stepsAfterSave(store, opened.current, p, today);
    for (const op of p.commands.flat()) {
      if (op.kind !== 'note.put' && op.kind !== 'note.delete') continue;
      const sent = { id: op.id, day: op.day, fields: op.kind === 'note.put' ? op.values : {}, version: op.opId };
      if (retroOpened.current && retroOpened.current.id === op.id && retroOpened.current.day === op.day) retroOpened.current = sent;
      const key = op.id + ':' + op.day;
      if (pastOpened.current[key]) pastOpened.current[key] = sent;
    }
    const memoSent = latest.current().memo?.text;
    if (memoSent !== undefined && p.kinds.some(k => k.kind === 'memo')) memoOpened.current = { ...memoOpened.current, text: memoSent };
  };
  const notifySaved = () => {
    const { targets, kinds } = session.current;
    if (!targets.length) return;
    snack({ text: windowNotice(store, kinds), undoGroup: [...targets], track: windowTrack(rootId, kinds) });
  };
  /** 완료, Esc, the scrim, a swipe, or a button that leaves: save what changed, close, then the one notice. */
  const finish = (after?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const done = () => { close(); notifySaved(); after?.(); };
    const go = () => {
      const p = plan();
      if (!p.commands.length) { clearSheetNotes(store, journal, [...journal]); done(); return; }
      setError('');
      void commit(p).then(done, e => {
        closing.current = false;
        setError(e instanceof Error && e.message === 'note-draft-limit' ? NOTE_LIMIT_TEXT : SAVE_FAILED);
      });
    };
    // An empty window closes at once (Esc closes once, synchronously); a save on its way finishes first.
    if (saving.current) void saving.current.then(go, go); else go();
  };
  finishRef.current = () => finish();
  // The page going away (or the window taken down without closing) keeps what was typed: notes are staged first.
  const flushNow = () => {
    if (closing.current || composing.current || ro || saving.current) return;
    const p = plan();
    if (!p.commands.length) return;
    saving.current = commit(p).catch(() => {}).finally(() => { saving.current = null; });
  };
  const flushRef = useRef(flushNow);
  flushRef.current = flushNow;
  useEffect(() => subscribePageHideFlush(() => flushRef.current()), []);
  useEffect(() => () => { if (!closing.current) flushRef.current(); finishRef.current = null; }, [finishRef]);
  useLayoutEffect(() => {
    chips.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [step]);

  const root = store.getTask(rootId);
  if (!root) return null;
  const steps = target.retro ? [] : windowSteps(store, rootId);
  const choose = (id: string) => {
    if (!drafts[id]) { const o = openOf(id); if (o) setDrafts(d => ({ ...d, [id]: { amount: o.amount, note: o.fields.note ?? '' } })); }
    setStep(id);
  };
  const o = target.retro ? null : openOf(step);
  const draft = drafts[step];
  const v = o?.view;
  const unit = v ? (v.mode === 'pct' ? '%' : v.goal?.unit ?? '') : '';
  const setDraft = (next: Partial<Draft>) => setDrafts(d => ({ ...d, [step]: { ...(d[step] ?? { amount: o?.amount ?? 0, note: '' }), ...next } }));
  const clampAmount = (n: number) => v?.mode === 'pct' ? Math.min(100, Math.max(0, Math.round(n))) : Math.max(0, round(n));
  const ongoing = root.status === 'open' ? ongoingOf(root) : null;
  const kids = kidLine(store, rootId);
  const lines = gatherRecords(store, rootId, today).filter(l =>
    !(retro && l.id === retro.id && l.day === retro.day) && !(l.day === today && drafts[l.id]));
  const chipIds = new Set(steps.map(x => x.id));
  const retroTask = retro ? store.getTask(retro.id) : undefined;
  const retroAppended = retro ? appendedText(gatherRecords(store, rootId, today).find(l => l.id === retro.id && l.day === retro.day)?.appended ?? null) : null;
  const noteMax = recordLimit('note');
  const guard = (e: React.KeyboardEvent, enter?: () => void) => {
    if (isImeComposing(e, composing.current)) return;
    if (e.key === 'Escape') { e.preventDefault(); finish(); }
    else if (enter && e.key === 'Enter') { e.preventDefault(); enter(); }
  };
  const ime = { onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; } };
  const detail = (id: string) => actions ? () => finish(() => actions.openDetail(id)) : undefined;
  /** An earlier line opens for fixing: what its row holds now is what the fix goes over (fix1 P0-1). */
  const startEdit = (l: WindowLine) => {
    if (!pastOpened.current[l.key]) pastOpened.current[l.key] = { id: l.id, day: l.day, fields: l.fields, version: l.version };
    setEditing(l.key);
  };
  const lineText = (l: WindowLine) => {
    const change = past[l.key];
    if (!change) return l.text;
    if (change.remove) return composeLine(l.done, l.value, {}) || '지울 기록 · 닫으면 지워져요';
    const fields = { ...l.fields, ...(change.note.trim() ? { note: change.note } : {}) };
    if (!change.note.trim()) delete fields.note;
    return composeLine(l.done, l.value, fields);
  };
  const timer = (id: string) => {
    const task = store.getTask(id);
    if (!task || store.readOnly) return;
    const records = store.getDayRecords(id), now = localToday(), running = runningTimer(records, now), day = running?.day ?? now;
    const rec = records.find(r => !r.deleted_at && r.day === day), at = new Date().toISOString();
    const op = taskRecordOp(task, Math.max(task.seq, rec?.seq ?? 0), day, sheetTaskView(task, records, now),
      running ? { kind: 'timer-stop', from: running.startedAt, at } : { kind: 'timer-start', at });
    if (op) void store.commitOps([op]).then(() => snack({ text: running ? '타이머를 멈추고 기록했어요' : '타이머를 시작했어요 · 앱을 닫아도 세요', undo: { firstOpId: op.opId } }),
      () => snack({ text: SAVE_FAILED }));
  };
  const pause = () => {
    const now = store.getTask(rootId);
    if (!now || store.readOnly) return;
    const resume = ongoingOf(now)?.mode === 'paused';
    const ops = checkCommand([pauseOngoingOp(now, { opId: newOpId(), at: Date.now(), today }, resume)]);
    void store.commitOps(ops).then(() => snack({ text: resume ? '다시 하는 중으로 열었어요' : '잠시 멈췄어요', sub: '“' + now.title + '”', undo: { firstOpId: ops[0].opId } }),
      () => snack({ text: SAVE_FAILED }));
  };
  const reopen = (id: string) => {
    const t = store.getTask(id);
    if (!t || store.readOnly) return;
    const work = readGoal(t.own_values) ? import('./RecordSlots').then(m => m.ringTask(store, id)) : store.setDone(id, false, today);
    void work.then(() => snack({ text: doneText(t.title, false), undo: 'last' }), () => snack({ text: SAVE_FAILED }));
  };
  const title = root.title.trim() || '제목 없음';
  // 메뉴 정리 1차 (MENU-PLAN-v2, 12/10): the two record actions that sat in the line ⋯. 다른 날 이어 하기 for the task (a dated
  // one with a record, compute/task-detail continueNote); 여기까지 하고 끝내기 for the chosen step, on the number it holds once
  // this window has saved (its +/− included).
  const continueText = !retro && actions?.continueTask ? continueNote(root, store.getDayRecords(rootId), today) : null;
  const stepTask = retro ? undefined : store.getTask(step);
  const stepView = stepTask ? sheetTaskView(stepTask, store.getDayRecords(step), today) : null;
  const endable = !ro && !!stepTask && stepTask.status === 'open' && !!stepView && stepView.mode !== 'check'
    && canEndHere(stepView, draft?.amount ?? stepView.amount);

  return <section className={s.sheet + ' ' + w.window} role="dialog" aria-modal="true" aria-label={title + ' 기록'} data-record-sheet="" data-record-window="">
    <header className={w.head} data-v4-sheet-head="">
      <div className={w.headText}>
        <h2>{title}</h2>
        <p className={w.status}>{ongoing ? '◐ ' : ''}{windowStatus(root, today)}</p>
      </div>
      <button type="button" className={w.done} data-record-window-done="" onClick={() => finish()}>완료</button>
    </header>
    {kids && (actions
      ? <button type="button" className={w.kids} data-record-kids="" onClick={detail(rootId)}>{kids}<span aria-hidden="true"> ›</span></button>
      : <p className={w.kids} data-record-kids="">{kids}</p>)}

    {retro && <div className={w.block} data-record-retro={retro.id}>
      <p className={w.label}><span>{retroTask && retroTask.id !== rootId ? '✓ ' + (retroTask.title.trim() || '제목 없음') + ' · 끝낸 날 한 줄' : '끝낸 날 한 줄'}</span>
        <small>{slashDay(retro.day) + ' 기록' + (retroAppended ? ' · ' + retroAppended : '')}</small></p>
      {FEELS.length > 0 && <div className={w.feels} role="radiogroup" aria-label="어땠어요?">
        {FEELS.map(([key, label]) => <button type="button" key={key} role="radio" aria-checked={retro.feel === key} data-record-feel={key} disabled={ro}
          onClick={() => setRetro(r => r && { ...r, feel: r.feel === key ? null : key })}>{label}</button>)}
      </div>}
      {writeNotes && <input type="text" className={w.input} value={retro.note} maxLength={noteMax} enterKeyHint="done" disabled={ro}
        placeholder="끝낸 한 줄 남기기 (선택)" aria-label="끝낸 날 한 줄" data-record-retro-note="" {...ime}
        onChange={e => { const note = e.target.value; setRetro(r => r && { ...r, note }); }}
        onKeyDown={e => guard(e, () => finish())} />}
    </div>}

    {!retro && o && v && draft && <div className={w.block} data-record-today="">
      <p className={w.label}><span>오늘 어디까지</span><small>{dayWithWeekday(today)}</small></p>
      {steps.length > 1 && <div className={w.chips} ref={chips} role="radiogroup" aria-label="어느 단계">
        {steps.map(x => <button type="button" key={x.id} role="radio" aria-checked={x.id === step} data-record-step={x.id}
          onClick={() => choose(x.id)}>{x.label}</button>)}
      </div>}
      <div className={s.stepper}>
        <button type="button" aria-label={stepOf(v) + unit + ' 빼기'} disabled={ro} onClick={() => setDraft({ amount: clampAmount(draft.amount - stepOf(v)) })}>−</button>
        <input type="number" inputMode="decimal" min={0} step={stepOf(v)} value={draft.amount} disabled={ro} data-record-value=""
          aria-label={periodWord(v.period) + '한 만큼(' + unit + ')'}
          onChange={e => setDraft({ amount: clampAmount(Number(e.target.value) || 0) })}
          onKeyDown={e => guard(e, () => finish())} />
        <span>{unit}</span>
        <button type="button" aria-label={stepOf(v) + unit + ' 더하기'} disabled={ro} onClick={() => setDraft({ amount: clampAmount(draft.amount + stepOf(v)) })}>+</button>
      </div>
      {writeNotes && <input type="text" className={w.input} value={draft.note} maxLength={noteMax} enterKeyHint="done" disabled={ro}
        placeholder="한 줄 기록 (예: 3장 정리까지)" aria-label={recordLabel('note') + ' (선택)'} data-record-note-input="" {...ime}
        onChange={e => setDraft({ note: e.target.value })}
        onKeyDown={e => guard(e, () => finish())} />}
      <p className={w.unit} data-record-unit="">
        <span>{v.mode === 'pct' ? '단위: %' : periodWord(v.period) + '목표 ' + round(v.goal?.target ?? 0) + unit}</span>
        {actions && <button type="button" className={w.link} onClick={detail(step)}>바꾸기 ›</button>}
      </p>
      {hasTimer(v) && !ro && <button type="button" className={s.acc} data-record-timer="" onClick={() => finish(() => timer(step))}>
        {runningTimer(store.getDayRecords(step), today) ? '■ 멈추고 기록' : '▶ 시작 (앱을 닫아도 셈)'}</button>}
    </div>}

    {lines.length > 0 && <div className={w.block} data-record-lines="">
      <p className={w.label}><span>기록</span><small>눌러서 고쳐요</small></p>
      {lines.map(l => editing === l.key
        ? <div key={l.key} className={w.edit} data-record-line-edit={l.key}>
          <p className={w.editHead}>{dayWithWeekday(l.day) + ' · ' + l.tag + ' 기록 고치기'}</p>
          {l.value && <p className={w.small}>{l.value} · 그날 숫자는 그대로예요</p>}
          {writeNotes && <input type="text" className={w.input} value={past[l.key]?.remove ? '' : past[l.key]?.note ?? (pastOpened.current[l.key]?.fields ?? l.fields).note ?? ''} maxLength={noteMax}
            enterKeyHint="done" disabled={ro} aria-label={l.tag + ' ' + slashDay(l.day) + ' 한 줄'} data-record-line-note="" {...ime}
            onChange={e => { const note = e.target.value; setPast(p => ({ ...p, [l.key]: { note } })); }}
            onKeyDown={e => guard(e, () => setEditing(null))} />}
          <div className={w.editActs}>
            {Object.keys(l.fields).length > 0 && <button type="button" disabled={ro} data-record-line-remove=""
              onClick={() => { setPast(p => ({ ...p, [l.key]: { note: '', remove: true } })); setEditing(null); }}>지우기</button>}
            <button type="button" data-record-line-cancel="" onClick={() => { setPast(p => { const n = { ...p }; delete n[l.key]; return n; }); setEditing(null); }}>고친 것 취소</button>
          </div>
        </div>
        : <button type="button" key={l.key} className={w.line} data-record-line={l.key} disabled={ro}
          onClick={() => !retro && l.day === today && chipIds.has(l.id) ? choose(l.id) : startEdit(l)}>
          <span className={w.lineDay}>{slashDay(l.day)}</span>
          <span className={w.lineTag}>{l.tag}</span>
          <span className={w.lineText}>{lineText(l)}{l.appended && <small className={w.small}>{' · ' + appendedText(l.appended)}</small>}</span>
          <span aria-hidden="true">›</span>
        </button>)}
    </div>}

    <div className={w.block}>
      <p className={w.label}><span>메모</span><small>자동 저장</small></p>
      <textarea className={w.memo} value={memo} rows={2} readOnly={ro} aria-label="메모" data-record-memo="" {...ime}
        onChange={e => setMemo(e.target.value)} onKeyDown={e => guard(e)} />
    </div>

    {error && <p role="alert" className={w.error}>{error}</p>}
    <footer className={w.foot}>
      {retro && retroTask
        ? <button type="button" disabled={ro} data-record-reopen="" onClick={() => finish(() => reopen(retro.id))}>{(retroTask.title.trim() || '제목 없음') + ' 다시 열기'}</button>
        : root.status === 'open' && <>
          <button type="button" className={s.pri} disabled={ro} data-record-finish="" onClick={() => finish(() => void finishParent(store, rootId, today))}>끝내기</button>
          {ongoing && ONGOING_WRITE && <button type="button" disabled={ro} data-record-pause="" onClick={() => finish(pause)}>{ongoing.mode === 'paused' ? '다시 시작' : '잠시 멈추기'}</button>}
        </>}
      {actions && <button type="button" data-record-detail="" onClick={detail(rootId)}>자세히 ›</button>}
    </footer>
    {(endable || continueText) && <div className={w.more} data-record-more="">
      {endable && stepView && <button type="button" data-record-part-menu="" onClick={() => finish(() => { void import('./RecordSlots').then(m => m.endHere(store, step)); })}>
        <span>여기까지 하고 끝내기</span><small>{amountText({ ...stepView, amount: draft?.amount ?? stepView.amount })}</small></button>}
      {continueText && <button type="button" data-v4-continue="" disabled={ro} onClick={() => finish(() => actions?.continueTask?.(rootId))}>
        <span>다른 날 이어 하기</span><small>{continueText}</small></button>}
    </div>}
  </section>;
}
