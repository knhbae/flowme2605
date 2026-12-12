'use client';
// 기록 종류 v3 (11/24), preview accounts only and loaded lazily: the ring, the record chip, the suggestion chip, the
// record sheet and the goal editor. Presentational: they read a RecordView and report what the person did; the today
// screen applies it through the task/occurrence commands (model and commands are 개발-A's).
import { taskActionLabel } from '../../line/task-action-label';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { amountText, canEndHere, chipTap, chipText, cleanGoal, hasTimer, isEnded, periodNote, periodWord, quickOf, recordRingLabel, ringPercent,
  shapeOf, showsPlus, stepOf, UNIT_CHIPS, UNIT_LIMIT, type Goal, type RecordMode, type RecordPeriod, type RecordResult,
  type RecordView } from '../../../../../lib/flow/task-unit/compute/record-kind';
import { cleanRecordText, PROGRESS_NOTES_WRITE, recordLabel, recordLimit } from '../../../../../lib/flow/task-unit/model/record-extra';
import { subscribePageHideFlush } from '../detail-autosave';
import { decideRecordSheetSave, type RecordSheetSaveMeta, type RecordSheetSaveOutcome } from './record-model';
import { SheetHead } from '../SheetShell';
import s from './record.module.css';

export { decideRecordSheetSave, type RecordSheetSaveMeta, type RecordSheetSaveOutcome };

/** The ring before the title: opens the record entry sheet for progress/goal tasks (44px+ hit target), or toggles a plain check. */
export function RecordRing({ view, title, onTap, disabled }: { view: RecordView; title: string; onTap: () => void; disabled?: boolean }) {
  const shape = shapeOf(view), ended = isEnded(shape), p = ringPercent(view);
  const label = view.mode === 'check' ? taskActionLabel(title, view.done ? '끝냄 취소' : '끝내기') : recordRingLabel(view);
  return <button type="button" className={s.ring} data-record-ring={shape} aria-label={label}
    aria-haspopup={view.mode !== 'check' ? 'dialog' : undefined}
    aria-pressed={view.mode === 'check' ? ended : undefined} disabled={disabled} onClick={onTap}>
    <span className={s.ringMark} data-shape={shape} style={{ '--p': p + '%' } as React.CSSProperties} aria-hidden="true">{ended ? '✓' : ''}</span>
  </button>;
}

const LONG_PRESS_MS = 500;
/**
 * The chip at the end of the line: the amount ("3/8잔", "40%", "120/300쪽 · 여기까지", "▶ 12:05" while a timer runs).
 * A tap adds one for a count goal still running, otherwise opens the record sheet; a long press (0.5 s) always opens
 * it, and the click that follows the long press is dropped.
 */
export function RecordChip({ view, title, onPlus, onSheet, disabled }: { view: RecordView; title: string; onPlus: () => void; onSheet: () => void; disabled?: boolean }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), longFired = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (view.timerStartedAt == null) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [view.timerStartedAt]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const shape = shapeOf(view), plus = showsPlus(view), unit = view.goal?.unit ?? '';
  const label = title + ' ' + periodWord(view.period) + amountText(view) + (plus ? ', 1' + unit + ' 더하기(길게 누르면 기록 창)' : ', 기록 창 열기');
  const start = () => { longFired.current = false; clearTimeout(timer.current); timer.current = setTimeout(() => { longFired.current = true; onSheet(); }, LONG_PRESS_MS); };
  const stop = () => clearTimeout(timer.current);
  return <button type="button" className={s.chip} data-record-chip={shape} aria-label={label} disabled={disabled}
    onPointerDown={start} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={e => e.preventDefault()}
    onClick={() => { if (longFired.current) { longFired.current = false; return; } if (chipTap(view) === 'plus') onPlus(); else onSheet(); }}>
    <span>{chipText(view, now)}</span>{plus && <span className={s.plus}>+1</span>}
  </button>;
}

/** "목표로 · 8잔": offered once, on the line just written; nothing becomes a goal until it is tapped. */
export function SuggestChip({ goal, onAdopt }: { goal: Goal; onAdopt: () => void }) {
  return <button type="button" className={s.chip + ' ' + s.suggest} data-record-suggest="" aria-label={goal.target + goal.unit + '을 목표로 쓰기'} onClick={onAdopt}>
    목표로 · <b>{goal.target + goal.unit}</b></button>;
}

const round = (v: number) => Math.round(v * 10) / 10;

/**
 * The record sheet: the number, − +, quick values, the timer, this period's record, and [여기까지 끝내기 | 저장].
 * 진행률 reaching 100 asks "끝냄으로 할까요?" before ending; lowering a reached goal reopens it.
 */
export function RecordSheet({ view, title, onSave, onTimer, onClose, history, stale = null, initialNote = '', writeNotes = PROGRESS_NOTES_WRITE, onFlushHide, partLabel = '여기까지 끝내기' }: {
  view: RecordView; title: string; onSave: (result: RecordResult, noteText?: string, meta?: RecordSheetSaveMeta) => void | Promise<void>; onTimer?: () => void; onClose: () => void;
  /** One line under the numbers, e.g. "어제 30%". */
  history?: string | null;
  /** 진행률 another device saved while this sheet was open: saving asks first (Codex int-g r2 P2). */
  stale?: number | null;
  /** Existing one-line progress note for today's record / this occurrence. */
  initialNote?: string;
  /** Two-step deploy gate: hides the one-line input and disables note writes while false. */
  writeNotes?: boolean;
  /** Flush a settled dirty note synchronously on pagehide / visibilitychange / beforeunload (never mid-composition). */
  onFlushHide?: (noteText: string) => void;
  /** The 여기까지 button's words: a 하는 중 closes only the day ('오늘은 여기까지'). */
  partLabel?: string;
}) {
  const [draft, setDraft] = useState(view.amount), [asking, setAsking] = useState(false);
  const [overwrite, setOverwrite] = useState<{ part: boolean } | null>(null);
  // The other device's value already answered ("N%로 바꾸기" or "N% 그대로"): asked once.
  const [answered, setAnswered] = useState<number | null>(null);
  const openedAmountRef = useRef(view.amount);
  const [note, setNote] = useState(initialNote);
  const noteRef = useRef(note);
  noteRef.current = note;
  const initialNoteRef = useRef(initialNote);
  const composingRef = useRef(false);
  const savedRef = useRef(false);
  const submitting = useRef(false);
  const submit: typeof onSave = (result, text, meta) => {
    if (submitting.current) return;
    submitting.current = true;
    savedRef.current = true;
    void Promise.resolve(onSave(result, text, meta)).finally(() => {
      submitting.current = false;
      savedRef.current = false;
    });
  };
  const onFlushHideRef = useRef(onFlushHide);
  onFlushHideRef.current = onFlushHide;

  useEffect(() => {
    if (!writeNotes) return;
    const flushIfSettled = () => {
      if (savedRef.current || composingRef.current) return;
      if (cleanRecordText('note', noteRef.current) === cleanRecordText('note', initialNoteRef.current)) return;
      savedRef.current = true;
      onFlushHideRef.current?.(noteRef.current);
    };
    return subscribePageHideFlush(flushIfSettled);
  }, [writeNotes]);

  const newer = stale !== null && stale !== answered;
  const unit = view.mode === 'pct' ? '%' : view.goal?.unit ?? '', step = stepOf(view), ended = isEnded(shapeOf(view));
  const count = unit && quickOf(view)[0].label === '+1' + unit;
  const noteMax = recordLimit('note'), noteFieldLabel = recordLabel('note');
  const save = (part = false, sure = false) => {
    const decision = decideRecordSheetSave({
      view,
      openedAmount: openedAmountRef.current,
      draft,
      part,
      sure,
      newer,
      stale,
      writeNotes,
      noteText: noteRef.current,
    });
    if (decision.action === 'ask-overwrite') { setOverwrite({ part: decision.part }); return; }
    if (sure) setAnswered(stale);
    setOverwrite(null);
    if (decision.action === 'ask-end-100') { setAsking(true); return; }
    submit(decision.result, decision.noteText, { noteOnly: decision.noteOnly });
  };
  // 100%가 됐어요 · 끝냄으로 할까요?: another device's value that came while it waited is asked first, as in 저장 (Codex
  // int-g r3 P2: 끝냄 wrote 100 over the 80 saved meanwhile).
  const confirm = (end: boolean) => {
    if (newer && stale !== 100) { setAsking(false); setDraft(100); setOverwrite({ part: false }); return; }
    if (!end) setAsking(false);
    submit(end ? { amount: 100, done: true, notice: '100% 끝냈어요' } : { amount: 100, done: false }, writeNotes ? noteRef.current : undefined, { noteOnly: false });
  };
  const timerLabel = view.timerStartedAt != null ? (count && view.durationMin ? '■ 멈추고 1' + unit + ' 더하기' : '■ 멈추고 기록')
    : count && view.durationMin ? '▶ ' + view.durationMin + '분 타이머 (걸리는 시간)' : '▶ 시작 (앱을 닫아도 셈)';
  return <section className={s.sheet} role="dialog" aria-modal="true" aria-label={title + ' 기록'} data-record-sheet="">
    <SheetHead title={title + ' 기록'} close={onClose} />
    <p className={s.sub}>{view.mode === 'pct' ? '진행률' : periodWord(view.period) + '목표 ' + round(view.goal?.target ?? 0) + unit}</p>
    <div className={s.stepper}>
      <button type="button" aria-label={step + unit + ' 빼기'} onClick={() => setDraft(v => Math.max(0, round(v - step)))}>−</button>
      <input type="number" inputMode="decimal" min={0} step={step} value={draft} aria-label={periodWord(view.period) + '한 만큼(' + unit + ')'}
        onChange={e => setDraft(Number(e.target.value) || 0)} />
      <span>{unit}</span>
      <button type="button" aria-label={step + unit + ' 더하기'} onClick={() => setDraft(v => round(v + step))}>+</button>
    </div>
    <div className={s.quick}>{quickOf(view).map(q => <button type="button" key={q.label} onClick={() => setDraft(v => round(v + q.add))}>{q.label}</button>)}</div>
    {hasTimer(view) && onTimer && <div className={s.quick}><button type="button" className={s.acc} data-record-timer="" onClick={onTimer}>{timerLabel}</button></div>}
    {writeNotes && <div className={s.notefield} data-record-note-field="">
      <label htmlFor="tu-record-note">{noteFieldLabel} <span>(선택)</span></label>
      <input id="tu-record-note" type="text" value={note} data-back-original={initialNoteRef.current} maxLength={noteMax} enterKeyHint="done"
        placeholder="한 줄 기록 (예: 3장 정리까지)" data-record-note-input=""
        aria-label={noteFieldLabel + ' (선택)'}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={e => { composingRef.current = false; const val = e.currentTarget.value; noteRef.current = val; setNote(val); }}
        onChange={e => { const val = e.target.value; noteRef.current = val; setNote(val); }}
        onKeyDown={e => {
          if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'Enter') { e.preventDefault(); save(); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        }} />
      <small className={s.noteHint} data-record-note-count="">{[...note].length}/{noteMax}자</small>
    </div>}
    <div className={s.hist}>
      <p>{periodWord(view.period)}기록 {amountText(view)}{history ? ' · ' + history : ''}</p>
      <p>{view.mode === 'pct' ? '100%가 되면 끝냄으로 할지 먼저 물어요.' : count && view.durationMin
        ? '타이머는 걸리는 시간을 알려 줄 뿐, 시간은 세지 않아요. 멈추면 1' + unit + '이 더해져요.' : '목표를 채우면 끝냄이 돼요. 넘겨도 계속 기록돼요.'}</p>
    </div>
    {overwrite ? <div className={s.ask} role="alert" data-record-stale=""><p>다른 기기에서 {stale}%로 바뀌었어요. {Math.round(draft)}%로 바꿀까요?</p>
      <button type="button" onClick={() => { setOverwrite(null); setAnswered(stale); setDraft(stale ?? draft); if (stale !== null) openedAmountRef.current = stale; }}>{stale}% 그대로</button>
      <button type="button" className={s.pri} onClick={() => save(overwrite.part, true)}>{Math.round(draft)}%로 바꾸기</button></div>
    : asking ? <div className={s.ask} role="alert"><p>100%가 됐어요. 끝냄으로 할까요?</p>
      <button type="button" onClick={() => confirm(false)}>아니요</button>
      <button type="button" className={s.pri} onClick={() => confirm(true)}>끝냄</button></div>
      : <footer>
        {!ended && canEndHere(view, draft) ? <button type="button" data-record-part="" onClick={() => save(true)}>{partLabel}</button>
          : <button type="button" onClick={onClose}>취소</button>}
        <button type="button" className={s.pri} data-record-save="" onClick={() => save()}>저장</button></footer>}
  </section>;
}

/** The edit sheet's record part: [체크 | 진행률 | 목표], the goal (number and a unit typed in, up to 10), the note, 기록 바꾸기. */
export function GoalEditor({ mode, goal, period, repeatLabel, onChange, onRecord, disabled, liveGoal = false, children }: {
  mode: RecordMode; goal: Goal | null; period: RecordPeriod; repeatLabel?: string | null;
  onChange: (mode: RecordMode, goal: Goal | null) => void; onRecord?: () => void; disabled?: boolean;
  /** When true (repeat draft form), report target/unit edits as they are typed so submitting without blur keeps them. */
  liveGoal?: boolean;
  /** The line "오늘 기록 3/8잔" above 기록 바꾸기. */
  children?: ReactNode;
}) {
  const [target, setTarget] = useState(String(goal?.target ?? '')), [unit, setUnit] = useState(goal?.unit ?? '');
  const commit = (t = target, u = unit) => { const g = cleanGoal(Number(t), u); if (g) onChange('goal', g); };
  const updateDraft = (nextT: string, nextU: string) => {
    setTarget(nextT);
    setUnit(nextU);
    if (liveGoal) onChange('goal', cleanGoal(Number(nextT), nextU));
  };
  return <div className={s.goal} data-record-goal="">
    <div className={s.seg} role="group" aria-label="기록 방식">
      {([['check', '체크'], ['pct', '진행률'], ['goal', '목표']] as const).map(([m, label]) => <button type="button" key={m} aria-pressed={mode === m} disabled={disabled}
        onClick={() => onChange(m, m === 'goal' ? cleanGoal(Number(target), unit) : m === 'pct' ? { target: 100, unit: '%' } : null)}>{label}</button>)}
    </div>
    {mode === 'goal' && <>
      <div className={s.goalRow}>
        <input type="number" inputMode="decimal" min={0.5} step={0.5} value={target} aria-label="목표 숫자" disabled={disabled}
          onChange={e => updateDraft(e.target.value, unit)} onBlur={() => commit()} />
        <input type="text" value={unit} maxLength={UNIT_LIMIT} aria-label="단위(직접 입력)" placeholder="단위" disabled={disabled}
          onChange={e => updateDraft(target, e.target.value)} onBlur={() => commit()} />
      </div>
      <div className={s.unitChips} role="group" aria-label="자주 쓰는 단위">{UNIT_CHIPS.map(u => <button type="button" key={u} aria-pressed={unit === u} disabled={disabled}
        onClick={() => { setUnit(u); commit(target, u); }}>{u}</button>)}</div>
      <p className={s.note} data-record-note="">{periodNote(period, unit, repeatLabel)}</p>
    </>}
    {mode !== 'check' && (children || onRecord) && <div className={s.recordRow}>{children}{onRecord && <button type="button" className={s.acc} data-record-open="" disabled={disabled} onClick={onRecord}>기록 바꾸기</button>}</div>}
  </div>;
}
