'use client';
/**
 * 줄 쓰기 v2.1 in 계획 만들기 (11/24, LINE-INPUT-v2-NOTES §8.7; mockup line-input-v2.html f-empty … f-stage). The plan is
 * shown as its lines — 단계 줄, 할 일, 하위 할 일, 메모 — and one line is written in place with 개발-B's board
 * (line/LineBoard) above the keyboard: 단계 이름 줄, "+ 단계", Enter on an empty line 하위 · 메모 → 할 일 → 끝. A written
 * line opens its sheet when tapped again (할 일 고치기 · 단계 고치기), where 세부 정보 stays. Every change is a line edit
 * of the plan text (plan-line.ts); lines nobody writes stay as they were.
 */
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { MONTHS, calendarToken, chipDate, parseCalendarToken, phaseChips, sameToken, taskChips } from '../../../../lib/flow/task-unit/authoring/plan-chips';
import { dateWords, isIsoDate, shortDate } from '../../../../lib/flow/task-unit/authoring/plan-dates';
import { looksStructured, pastedTaskNames } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import {
  PLAN_BOARD_LABEL, bodyEnd, changeKind, enterLine, lineAbove, lineAt, newLine, planBoardKeys, planEmptyEnter, planPlaceholder, planSlot, putLine,
  quickRepeat, repeatShort, setLineRepeat, setLineToken, stageAfter, type PlanBoardKey, type PlanLine, type PlanLineKind,
} from '../../../../lib/flow/task-unit/authoring/plan-line';
import { planWeeks, type PlanView, type ViewPhase, type ViewTask } from '../../../../lib/flow/task-unit/authoring/plan-view';
import { monthPicks, setPhaseSpan } from '../../../../lib/flow/task-unit/authoring/put-choices';
import { fitText } from '../line/auto-height';
import { LineBoard, type BoardItem } from '../line/LineBoard';
import s from './authoring.module.css';

export type PlanLinesControl = {
  /** Starts writing a new task line at that index of the plan text ("아래에 할 일 쓰기", "이 단계에 할 일 쓰기"). */
  start(at: number): void;
  /** Starts writing at the end of the plan ("+ 할 일 · 단계 쓰기", Enter in the plan name). */
  startEnd(): void;
};
type Props = {
  view: PlanView;
  text: string;
  today: string;
  apply: (text: string) => void;
  /** A short notice; null takes back the one this list showed (the next words typed clear it from the writing area). */
  toast: (message: string | null) => void;
  /** A written task row (tap → 할 일 고치기). */
  taskRow: (t: ViewTask) => ReactNode;
  /** A written stage row, numbered among the shown stages (tap → 단계 고치기). */
  stageRow: (ph: ViewPhase, n: number) => ReactNode;
  /** A 하위 할 일 or 메모 row was tapped: its task's sheet. */
  openTask: (line: number) => void;
  /** 반복 정하기: the full 반복 sheet for this task line. */
  openRepeat: (line: number) => void;
  /** Pasted lines with phases or indents, into a plan with no stages yet: ask how to put them. */
  pasteAsk: (pasted: string) => void;
  control: MutableRefObject<PlanLinesControl | null>;
  onWriting?: (on: boolean) => void;
};
type Panel = 'when' | 'when-sheet' | 'repeat' | 'span' | null;
type Choice = { key: string; label: string; pressed: boolean; run: () => void };
const OUT = '할 일로 나왔어요';
const SPLIT_OUT = '다른 날이라 할 일로 뺐어요';

export function PlanLines(p: Props) {
  const { view } = p;
  const [line, setLineState] = useState<PlanLine | null>(null);
  const [seq, setSeq] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [kb, setKb] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const textRef = useRef(p.text);
  const lineRef = useRef<PlanLine | null>(null);
  const initial = useRef('');
  const composing = useRef(false);
  const pendingBreak = useRef(false);
  const caretEnd = useRef(false);
  textRef.current = p.text;
  lineRef.current = line;

  const noticed = useRef(false);
  const notice = (message: string) => { noticed.current = true; p.toast(message); };
  const setLine = (next: PlanLine | null) => { lineRef.current = next; setLineState(next); };
  const commit = (text: string) => { if (text !== textRef.current) { textRef.current = text; p.apply(text); } };
  const value = () => (field.current?.value ?? '').replace(/\n/g, '');
  /** Writes the field's words into the text; returns the line as it is now. */
  const sync = (): { text: string; line: PlanLine } | null => {
    const l = lineRef.current;
    if (!l) return null;
    if (noticed.current && value()) { noticed.current = false; p.toast(null); }
    const r = putLine(textRef.current, l, value());
    commit(r.text);
    lineRef.current = r.line;
    if (r.line !== l) setLineState(r.line);
    return r;
  };
  const begin = (next: PlanLine, words = '', end = true) => {
    initial.current = words; caretEnd.current = end;
    composing.current = false; pendingBreak.current = false;
    setLine(next); setSeq((n) => n + 1); setPanel(null);
  };
  const finish = () => {
    if (!lineRef.current) return;
    sync();
    setLine(null); setPanel(null);
  };
  const refocus = () => { const el = field.current; if (el && document.activeElement !== el) el.focus({ preventScroll: true }); };

  p.control.current = {
    start(at) { if (lineRef.current) sync(); begin(newLine(at)); },
    startEnd() { if (lineRef.current) sync(); begin(newLine(bodyEnd(textRef.current))); },
  };
  const writing = !!line;
  useEffect(() => { p.onWriting?.(writing); }, [writing]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new line: its field gets the words and the focus in the same turn as the key or tap (the keyboard stays up).
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || !lineRef.current) return;
    el.value = initial.current;
    fitText(el);
    el.focus({ preventScroll: true });
    const n = caretEnd.current ? el.value.length : 0;
    try { el.setSelectionRange(n, n); } catch { /* not focusable yet */ }
  }, [seq]);

  // Enter while a syllable is composed (Samsung keyboard) comes as a line break: it acts once the syllable is in.
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    const beforeInput = (event: InputEvent) => {
      if (event.inputType !== 'insertLineBreak' && event.inputType !== 'insertParagraph') return;
      if (event.isComposing || composing.current) { pendingBreak.current = true; return; }
      if (!event.cancelable) return;
      event.preventDefault();
      enter();
    };
    el.addEventListener('beforeinput', beforeInput);
    return () => el.removeEventListener('beforeinput', beforeInput);
  });

  // The line stays in view above the board and the keyboard; the list gets room under its end while writing.
  useEffect(() => {
    if (!writing) return;
    const vv = window.visualViewport;
    const follow = () => setKb(vv ? Math.max(0, Math.round(window.innerHeight - vv.offsetTop - vv.height)) : 0);
    follow();
    vv?.addEventListener('resize', follow); vv?.addEventListener('scroll', follow);
    return () => { vv?.removeEventListener('resize', follow); vv?.removeEventListener('scroll', follow); };
  }, [writing]);
  useLayoutEffect(() => {
    if (!line) return;
    const frame = requestAnimationFrame(() => {
      const row = field.current?.closest<HTMLElement>('[data-plan-write-line]');
      const main = row?.closest<HTMLElement>('main');
      if (!row || !main) return;
      const board = document.querySelector('[data-tu-line-board]')?.getBoundingClientRect();
      const vv = window.visualViewport;
      const m = main.getBoundingClientRect();
      const bottom = Math.min(m.bottom, vv ? vv.offsetTop + vv.height : window.innerHeight, board && board.height ? board.top : Infinity) - 12;
      const top = m.top + 12;
      const r = row.getBoundingClientRect();
      const delta = r.bottom > bottom ? Math.min(r.bottom - bottom, r.top - top) : r.top < top ? r.top - top : 0;
      if (Math.abs(delta) >= 1) main.scrollTop += delta;
    });
    return () => cancelAnimationFrame(frame);
  });

  // --- what the keys and the board do --------------------------------------------------------------------------------

  function enter() {
    const l = lineRef.current, el = field.current;
    if (!l || !el) return;
    if (el.value.includes('\n')) el.value = value();
    if (!value().trim()) {
      if (planEmptyEnter(l.kind) === 'to-task') { kindTo('task'); notice(OUT); }
      else finish();
      return;
    }
    const r = sync();
    if (r) begin(enterLine(r.text, r.line));
  }
  function back() {
    const l = lineRef.current;
    if (!l) return;
    if (l.inText) { finish(); return; }
    const above = lineAbove(textRef.current, l.at);
    if (above) begin(above.line, above.value);
  }
  function kindTo(kind: PlanLineKind) {
    const l = lineRef.current;
    if (!l) return;
    const r = changeKind(textRef.current, l, value(), kind);
    commit(r.text); setLine(r.line); setPanel(null); refocus();
  }
  function addStage() {
    const l = lineRef.current;
    if (!l) return;
    if (!value().trim()) { kindTo('stage'); return; }
    const r = sync();
    if (r) begin(stageAfter(r.text, r.line));
  }
  function setToken(token: string | null, last = false, toTask = false) {
    let l = lineRef.current;
    if (!l) return;
    let text = textRef.current;
    if (toTask) { const c = changeKind(text, l, value(), 'task'); text = c.text; l = c.line; }
    const w = putLine(text, l, value());
    const r = setLineToken(w.text, w.line, value(), token, view.kind, last);
    commit(r.text); setLine(r.line); setPanel(null);
    const el = field.current;
    if (el && r.value !== value()) { el.value = r.value; fitText(el); }
    if (toTask) notice(SPLIT_OUT);
    refocus();
  }
  function setRepeat(repeat: string | null) {
    const l = lineRef.current;
    if (!l) return;
    const w = putLine(textRef.current, l, value());
    const r = setLineRepeat(w.text, w.line, repeat);
    commit(r.text); setLine(r.line); setPanel(null); refocus();
  }
  function setSpan(weeks: number) {
    const w = sync();
    if (!w || !w.line.inText) return;
    const text = setPhaseSpan(w.text, w.line.at, weeks);
    const back = lineAt(text, w.line.at);
    commit(text);
    if (back) setLine({ ...back.line, lead: w.line.lead });
    setPanel(null); refocus();
  }
  function paste(pasted: string) {
    const l = lineRef.current;
    if (!l) return;
    if (looksStructured(pasted) && !view.phases.length) { finish(); p.pasteAsk(pasted); return; }
    const names = pastedTaskNames(pasted);
    if (!names.length) return;
    let text = textRef.current;
    let at = l.at;
    if (value().trim()) { const r = putLine(text, l, value()); text = r.text; at = enterLine(text, r.line).at; }
    else if (l.inText) at = l.at + 1;
    let next = newLine(at);
    for (const name of names) {
      const r = putLine(text, newLine(next.at), name);
      text = r.text;
      next = enterLine(text, r.line);
    }
    commit(text);
    notice('할 일 ' + names.length + '개를 넣었어요.');
    begin(next);
  }

  // --- the board -----------------------------------------------------------------------------------------------------

  const allTasks = [...view.loose, ...view.phases.flatMap((ph) => ph.tasks)];
  const stageOf = (at: number) => [...view.phases].reverse().find((ph) => ph.lineIndex < at) ?? null;
  const span = line?.kind === 'stage' && line.inText ? monthPicks(view, true).find((m) => m.phase.lineIndex === line.at) ?? null : null;
  const slot = line ? planSlot(p.text, line, view.kind, !!span) : null;
  const stage = line ? stageOf(line.at) : null;
  const anchor = stage?.ownDate ?? view.anchorDate;
  const viewTask = line?.inText && line.kind === 'task' ? allTasks.find((t) => t.lineIndex === line.at) : undefined;
  const repeatNow = line ? (line.inText ? viewTask?.repeatValue ?? null : line.repeat) : null;
  const stageDated = !!stage && (!!stage.token || !!stage.ownDate);
  const noneLabel = line?.kind === 'stage' ? '날짜 없음' : stageDated ? '단계 따라' : '날짜 없음';
  const weeks = planWeeks(view.title);

  function whenChoices(l: PlanLine): Choice[] {
    const sub = l.kind === 'sub';
    const chips = l.kind === 'stage' ? phaseChips(view.kind) : taskChips(view.kind);
    const quick = view.kind === 'calendar' ? [] : l.kind === 'stage' ? chips.slice(0, 2) : view.kind === 'repeat' ? [chips[0], chips[2]] : ['1주 전', '당일'];
    const first: Choice = sub
      ? { key: 'same', label: '위 할 일과 같이', pressed: true, run: () => setPanel(null) }
      : { key: 'none', label: noneLabel, pressed: !l.token, run: () => setToken(null) };
    return [first, ...quick.map((chip) => ({ key: chip, label: chip, pressed: !sub && sameToken(l.token, chip), run: () => setToken(chip, false, sub) })),
      { key: 'pick', label: sub ? '날짜 정하기' : l.kind === 'stage' ? '날짜 정하기' : '날짜 정하기', pressed: false, run: () => setPanel(panel === 'when-sheet' ? 'when' : 'when-sheet') }];
  }
  const repeatChoices: Choice[] = [
    { key: 'none', label: '안 함', pressed: !repeatNow, run: () => setRepeat(null) },
    { key: 'daily', label: '매일', pressed: repeatShort(repeatNow) === '매일', run: () => setRepeat(quickRepeat('daily', weeks, view.anchorDate ?? p.today)) },
    { key: 'weekly', label: '매주', pressed: /^매주/.test(repeatShort(repeatNow)), run: () => setRepeat(quickRepeat('weekly', weeks, view.anchorDate ?? p.today)) },
    { key: 'pick', label: '반복 정하기', pressed: false, run: () => { const r = sync(); if (!r?.line.inText) return; finish(); p.openRepeat(r.line.at); } },
  ];
  const spanChoices: Choice[] = span ? [0, 1, 2, 4].map((w) => ({ key: 'w' + w, label: w ? '그날부터 ' + w + '주' : '그 달 안에', pressed: span.weeks === w, run: () => setSpan(w) })) : [];

  function boardValue(key: PlanBoardKey, l: PlanLine): string | null {
    if (key === 'when') return l.kind === 'sub' ? '위 할 일과 같이' : l.token ?? (l.kind === 'stage' ? '정하기' : stageDated ? '단계 따라' : '정하기');
    if (key === 'repeat') return repeatShort(repeatNow);
    if (key === 'span') return span?.weeks ? span.weeks + '주' : '그 달 안에';
    return null;
  }
  function act(key: PlanBoardKey) {
    switch (key) {
      case 'sub': kindTo('sub'); break;
      case 'memo': kindTo('memo'); break;
      case 'up': case 'task': kindTo('task'); break;
      case 'stage': addStage(); break;
      case 'when': case 'repeat': case 'span': setPanel(panel === key || (key === 'when' && panel === 'when-sheet') ? null : key); break;
    }
  }
  let items: BoardItem[] = [];
  let boardLabel = '이 줄에서 할 수 있는 것';
  if (line && slot) {
    const open = panel === 'when-sheet' ? 'when' : panel;
    if (open) {
      const choices = open === 'when' ? whenChoices(line) : open === 'repeat' ? repeatChoices : spanChoices;
      const name = PLAN_BOARD_LABEL[open];
      boardLabel = name + ' 고르기';
      items = [...choices.map((c) => ({ key: c.key, label: c.label, pressed: c.pressed, expanded: c.key === 'pick' && open === 'when' ? panel === 'when-sheet' : undefined,
        disabled: c.key === 'pick' && open === 'repeat' && !value().trim(), onClick: () => c.run() })),
        { key: 'back', label: '← ' + name, back: true, onClick: () => { setPanel(null); refocus(); } }];
    } else {
      items = planBoardKeys(slot).map((key) => ({ key, label: PLAN_BOARD_LABEL[key], value: boardValue(key, line), onClick: () => act(key) }));
    }
  }

  // 날짜 정하기: every chip and a date (or 월 · 일 for 매년), above the board.
  function whenSheet(l: PlanLine): ReactNode {
    const isStage = l.kind === 'stage';
    const toTask = l.kind === 'sub';
    const cal = parseCalendarToken(l.token);
    if (view.kind === 'calendar') {
      return <div className={s.lineSheet} data-plan-line-when="">
        <select aria-label="월" value={cal?.month ?? ''} onChange={(e) => e.target.value
          ? setToken(isStage ? Number(e.target.value) + '월' : calendarToken(Number(e.target.value), cal?.day ?? 0), false, toTask) : setToken(null)}>
          <option value="">월 고르기</option>{MONTHS.map((m) => <option key={m} value={m}>{m}월</option>)}</select>
        {!isStage && <select aria-label="일" value={cal?.day ?? 0} disabled={!cal} onChange={(e) => cal && setToken(calendarToken(cal.month, Number(e.target.value)), false, toTask)}>
          <option value={0}>그 달 전체</option>{Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}일</option>)}</select>}
      </div>;
    }
    const chips = isStage ? phaseChips(view.kind) : taskChips(view.kind);
    return <div className={s.lineSheet} data-plan-line-when="">
      <div className={s.row}>{chips.map((chip) => {
        const d = view.kind === 'none' ? null : chipDate(chip, anchor);
        return <button type="button" key={chip} className={s.dateChip} aria-pressed={!toTask && sameToken(l.token, chip)}
          onClick={() => setToken(chip, false, toTask)}>{chip}{d && <small>{shortDate(d)}</small>}</button>;
      })}</div>
      {view.kind !== 'repeat' && <label className={s.inlineField}><span>{isStage ? view.phaseDateLabel : '날짜'}</span>
        <input type="date" aria-label={isStage ? view.phaseDateLabel : '날짜 고르기'} onChange={(e) => {
          const v = e.target.value;
          if (isIsoDate(v) && Number(v.slice(0, 4)) >= 1900) setToken(dateWords(v, isStage ? view.anchorDate : anchor), isStage, toTask);
        }} /></label>}
    </div>;
  }

  // --- rows ------------------------------------------------------------------------------------------------------------

  const rows: { at: number; key: string; node: ReactNode }[] = [];
  const pushTask = (t: ViewTask) => {
    rows.push({ at: t.lineIndex, key: 't' + t.lineIndex, node: p.taskRow(t) });
    for (const d of t.details) {
      if (d.kind !== 'check' && d.kind !== 'memo') continue;
      rows.push({ at: d.lineIndex, key: 'd' + d.lineIndex, node: <button type="button" key={'d' + d.lineIndex} className={d.kind === 'check' ? s.lineSub : s.lineMemo}
        data-off={!t.included} data-plan-line={d.kind === 'check' ? 'sub' : 'memo'} onClick={() => p.openTask(t.lineIndex)}>
        <span className={s.lineMark} aria-hidden="true" /><span className={s.lineText}>{d.value}</span></button> });
    }
  };
  view.loose.forEach(pushTask);
  let n = 0;
  for (const ph of view.phases) {
    if (ph.choice && !ph.included) continue;
    rows.push({ at: ph.lineIndex, key: 'p' + ph.lineIndex, node: p.stageRow(ph, ++n) });
    if (!ph.included) rows.push({ at: ph.lineIndex + 0.5, key: 'h' + ph.lineIndex, node: <p key={'h' + ph.lineIndex} className={s.hint}>선택 일정 {ph.tasks.length}개 · 필요할 때 위 ‘선택 포함’을 켜서 넣어요.</p> });
    else ph.tasks.forEach(pushTask);
  }
  rows.sort((a, b) => a.at - b.at);
  if (line && slot) {
    const placeholder = planPlaceholder(slot);
    const tags = [line.kind !== 'sub' ? line.token : null, line.kind === 'task' && repeatNow ? repeatShort(repeatNow) : null].filter(Boolean) as string[];
    const here = rows.findIndex((r) => r.at >= line.at);
    const row = <div key="write" className={s.writeRow} data-kind={line.kind} data-plan-write-line={line.kind}>
      {line.kind === 'stage' ? <span className={s.stageNum} aria-hidden="true">{view.phases.filter((ph) => ph.lineIndex < line.at && !(ph.choice && !ph.included)).length + 1}</span>
        : <span className={s.lineMark} aria-hidden="true" />}
      <textarea key={seq} ref={field} rows={1} className={s.lineInput} placeholder={placeholder} aria-label={placeholder}
        autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="enter" data-plan-line-input=""
        onInput={(e) => {
          const el = e.currentTarget;
          fitText(el);
          if (el.value.includes('\n')) {
            if (composing.current || (e.nativeEvent as InputEvent).isComposing) { pendingBreak.current = true; return; }
            el.value = value(); enter(); return;
          }
          if (!composing.current && !(e.nativeEvent as InputEvent).isComposing) sync();
        }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => {
          composing.current = false;
          if (e.currentTarget !== field.current) return;
          const brk = pendingBreak.current || e.currentTarget.value.includes('\n');
          pendingBreak.current = false;
          if (brk) { e.currentTarget.value = value(); enter(); } else sync();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || composing.current || e.keyCode === 229) return;
          if (e.key === 'Enter') { e.preventDefault(); enter(); return; }
          if (e.key === 'Escape') { e.preventDefault(); finish(); return; }
          const el = e.currentTarget;
          if (e.key === 'Backspace' && !el.value && el.selectionStart === 0) { e.preventDefault(); back(); }
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData('text');
          if (!pasted.includes('\n') || !pasted.trim()) return;
          e.preventDefault(); paste(pasted);
        }}
        onBlur={() => {
          // Leaving the line ends the writing, unless the focus went to the board (날짜 정하기) or comes back.
          setTimeout(() => {
            const a = document.activeElement;
            if (!lineRef.current || a === field.current || a?.closest('[data-tu-line-board]')) return;
            finish();
          }, 150);
        }} />
      {tags.length > 0 && <span className={s.lineTags}>{tags.map((t) => <span key={t} className={s.lineTag}>{t}</span>)}</span>}
    </div>;
    const kept = rows.filter((r) => !(line.inText && r.at === line.at));
    const index = here < 0 ? kept.length : kept.findIndex((r) => r.at >= line.at);
    kept.splice(index < 0 ? kept.length : index, 0, { at: line.at, key: 'write', node: row });
    rows.splice(0, rows.length, ...kept);
  }

  return <div className={s.lines} data-plan-lines="" data-writing={writing || undefined}>
    {rows.map((r) => r.node)}
    {!writing && <button type="button" className={s.addLine} data-plan-write="" onClick={() => p.control.current?.startEnd()}>
      <span aria-hidden="true">+</span>{view.taskCount || view.phases.length ? '할 일 · 단계 쓰기' : '할 일 쓰기'}</button>}
    {writing && <div aria-hidden="true" style={{ height: kb + 'px' }} />}
    {line && <LineBoard items={items} label={boardLabel} done={finish} reveal={false}
      sheet={panel === 'when-sheet' ? whenSheet(line) : undefined} />}
  </div>;
}
