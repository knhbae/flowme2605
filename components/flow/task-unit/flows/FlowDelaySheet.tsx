'use client';
/**
 * Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 6번 + 사용자 답 1): 밀린 일's '전체 미루기 ›' on a Flow whose anchor can move. The
 * person picks how far ('N일 · 오늘부터' brings the first late step to today, '2주', or a new anchor day), sees the days
 * that change, then '[N일 미루기]' sends the Flow's own anchor change (import.anchor, as 기준일 바꾸기 does). Steps moved by
 * hand and finished ones stay where they are. Nothing happens before that button.
 * E261 (12/9): a v1.4 import (FlowImport.v14) has no anchor the server moves — its dates follow its own 이정표 tasks, and
 * import.anchor is refused for it ('state'). Its 전체 미루기 moves those 이정표 by N days as ordinary task moves in one command;
 * the store's link rule takes every step counted from them along in that same command, so one 되돌리기 brings all back.
 */
import { useEffect, useRef, useState } from 'react';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { daysToPicked, delayChoices, delayedAnchor, firstMovableLate, slashDayWeek, type DelayChoice } from '../../../../lib/flow/task-unit/compute/overdue-flow';
import type { TuCommandUndoTarget, TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import type { FlowImport } from '../../../../lib/flow/task-unit/flow/api';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import { isMilestone, readBase } from '../../../../lib/flow/task-unit/model/task-base';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { LINK_RULE_RETRY_TEXT, linkRuleNow, loadLinkRule } from '../../../../lib/flow/task-unit/store/link-rule';
import { useFlows } from './FlowContext';
import { anchorPreview, importLines } from './run-model';
import s from './FlowDelay.module.css';
import { useSheet } from '../today/sheet-focus';

/** The particle that fits the word's last syllable: josa('이사 준비', '을', '를') → '를'. */
export function josa(word: string, withFinal: string, without: string): string {
  const last = word.charCodeAt(word.length - 1);
  const hangul = last >= 0xac00 && last <= 0xd7a3;
  return hangul ? ((last - 0xac00) % 28 !== 0 ? withFinal : without) : withFinal + '(' + without + ')';
}
const slash = (day: string) => Number(day.slice(5, 7)) + '/' + Number(day.slice(8));
const SHOWN = 5;

/** E261: a v1.4 import's 이정표 that 전체 미루기 moves — open, on a day, counting from no other task — earliest first. */
export function v14Milestones(item: FlowImport, tasks: readonly TuTask[]): TuTask[] {
  const ids = new Set(item.items.filter((m) => m.kind === 'task' && !m.parentId).map((m) => m.id));
  return tasks.filter((t) => ids.has(t.id) && !t.deleted_at && t.status === 'open' && t.folder_id === item.folderId && isMilestone(t.own_values)
    && t.do_unit === 'day' && !!t.do_date && !readBase(t.own_values)).sort((a, b) => a.do_date!.localeCompare(b.do_date!));
}
/**
 * E261: 전체 미루기 on a v1.4 import — those 이정표 moved in one command. The command 되돌리기 undoes (undefined: none to
 * offer), or null when nothing was saved (the sheet stays open and says so).
 */
export async function delayV14(store: TuStore, milestones: readonly TuTask[], days: number, today: string): Promise<TuCommandUndoTarget | undefined | null> {
  try {
    const ops = v14DelayOps(milestones, days, today), target = { firstOpId: ops[0].opId };
    await store.commitOps(checkCommand(ops));
    return store.canUndoCommand(target) ? target : undefined;
  } catch { return null; }
}
/** E261: those 이정표 moved `days` later, one task.move each (the existing move op; the link rule adds the steps). */
export function v14DelayOps(milestones: readonly TuTask[], days: number, today: string, at = Date.now()): TuOp[] {
  return milestones.map((t) => ({ id: t.id, at, opId: newOpId(), base: t.seq, kind: 'task.move', today,
    to: { do_unit: 'day', do_date: addDays(t.do_date!, days), do_time: t.do_time }, sort_key: t.sort_key }) as TuOp);
}

export type FlowDelaySheetProps = {
  store: TuStore;
  today: string;
  folderId: string;
  title: string;
  anchorName: string;
  anchor: string;
  firstLate: string | null;
  onClose: () => void;
  /** After the Flow moved: what to tell the person (the panel shows it), and the command 되돌리기 undoes (v1.4). */
  onDone: (message: string, undo?: TuCommandUndoTarget) => void;
};

export function FlowDelaySheet({ store, today, folderId, title, anchorName, anchor, firstLate, onClose, onDone }: FlowDelaySheetProps) {
  const flows = useFlows();
  const item = flows?.imports.find((i) => i.folderId === folderId && !i.undone) ?? null;
  const lines = item ? importLines(item, store.getTasks(), store.getRepeats()) : [];
  const v14 = !!item?.v14;
  const milestones = item && v14 ? v14Milestones(item, store.getTasks()) : [];
  const [rule, setRule] = useState(linkRuleNow);
  // The moves the link rule adds, for N days (null: not v1.4, nothing to move, or the rule not loaded yet).
  const v14Moves = (n: number | null) => {
    if (!v14 || !n || !rule || !milestones.length) return null;
    const tasks = store.getTasks(), byId = new Map(tasks.map((t) => [t.id, t])), asked = v14DelayOps(milestones, n, today);
    return [...asked, ...rule(asked, tasks, today)].flatMap((op) => {
      const t = op.kind === 'task.move' ? byId.get(op.id) : undefined;
      return t && op.kind === 'task.move' ? [{ id: t.id, title: t.title, day: t.do_date, next: op.to.do_date, milestone: isMilestone(t.own_values) }] : [];
    });
  };
  const trial = v14Moves(1);
  // 'N일 · 오늘부터' counts only the steps that move (not the ones moved by hand or finished).
  const choices = delayChoices(v14 ? (trial ? firstMovableLate(trial.map((m) => ({ open: true, manual: false, day: m.day })), today) : firstLate)
    : item ? firstMovableLate(lines, today) : firstLate, today);
  const [pick, setPick] = useState<DelayChoice['key']>('late');
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { if (v14 && !rule) loadLinkRule().then((r) => setRule(() => r), () => setError(LINK_RULE_RETRY_TEXT)); }, [v14, rule]);
  // 부품 규칙 시트 (today/sheet-focus): the head above has focus; Tab stays inside and the sheet sits on the keyboard.
  const box = useRef<HTMLElement>(null);
  useSheet(box);

  const from = v14 ? milestones[0]?.do_date ?? anchor : anchor;
  const days = pick === 'pick' ? daysToPicked(from, picked) : choices.find((c) => c.key === pick)?.days ?? null;
  const next = delayedAnchor(from, days);
  let preview: { id: string; title: string; day: string | null; next: string | null }[] | null = null;
  const moves = v14Moves(days);
  if (v14) preview = moves ? moves.filter((m) => !m.milestone) : null;
  else try { preview = next && item ? anchorPreview(lines, next, today, false, item.flow) : null; } catch { preview = null; }
  const changed = (v14 ? moves?.filter((m) => m.id !== milestones[0]?.id) : preview)?.filter((l) => l.next !== l.day) ?? [];
  // v1.4: a step stays when it no longer counts from an 이정표 (moved by hand, or a day of its own).
  const manual = v14 ? (moves ? lines.filter((l) => l.open && !moves.some((m) => m.id === l.id)).length : 0) : lines.filter((l) => l.open && l.manual).length;
  const canSend = !!next && !!preview && (v14 ? !!moves : !!flows?.shiftAnchor) && !store.readOnly && !busy;

  const send = async () => {
    if (!canSend || !next || !days) return;
    const message = '‘' + title + '’' + josa(title, '을', '를') + ' ' + days + '일 미뤘어요. ' + anchorName + josa(anchorName, '은', '는') + ' ' + slash(next) + '이에요.';
    if (v14) {
      setBusy(true); setError('');
      try {
        const undo = await delayV14(store, milestones, days, today);
        if (undo === null) setError('미루지 못했어요. 잠시 뒤 다시 해 주세요.');
        else onDone(message, undo);
      } finally { setBusy(false); }
      return;
    }
    if (!flows?.shiftAnchor) return;
    setBusy(true); setError('');
    try {
      const result = await flows.shiftAnchor(folderId, next, today);
      if (!result.ok) { setError(result.message); return; }
      onDone('‘' + title + '’' + josa(title, '을', '를') + ' ' + days + '일 미뤘어요. ' + anchorName + josa(anchorName, '은', '는') + ' ' + slash(next) + '이에요.');
    } finally {
      setBusy(false);
    }
  };

  return <div className={s.layer} data-flow-delay="">
    <div className={s.scrim} onClick={busy ? undefined : onClose} />
    <section ref={box} className={s.sheet} role="dialog" aria-modal="true" aria-labelledby="flow-delay-title"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing && !busy) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className={s.head}><h2 id="flow-delay-title" ref={head} tabIndex={-1}>{title} 미루기</h2>
        <button type="button" className={s.x} aria-label="닫기" disabled={busy} onClick={onClose}>✕</button></div>
      <p className={s.lead}>{preview ? '남은 할 일 ' + preview.length + '개를 같이 미뤄요. ' : ''}{anchorName}도 함께 바뀌어요.
        {manual > 0 ? (v14 ? ' 직접 옮겼거나 날짜가 따로 정해진 할 일 ' : ' 직접 옮긴 할 일 ') + manual + '개와 끝낸 일은 그대로예요.' : ' 끝낸 일은 그대로예요.'}</p>
      <p className={s.label}>얼마나</p>
      <div className={s.chips} role="group" aria-label="얼마나 미룰까요">
        {choices.map((c) => <button type="button" key={c.key} className={s.chip} aria-pressed={pick === c.key} data-flow-delay-choice={c.key}
          onClick={() => { setPick(c.key); setError(''); }}>{c.label}</button>)}
      </div>
      {pick === 'pick' && <label className={s.pickRow}><span>{anchorName} 새 날짜</span>
        <input type="date" value={picked} min={addDays(from, 1)} onChange={(e) => setPicked(e.target.value)} data-flow-delay-date="" /></label>}
      {next ? <ul className={s.preview} aria-label="바뀌는 날짜" data-flow-delay-preview="">
        <li><span>{anchorName}</span><span>{slashDayWeek(from)} → <b>{slashDayWeek(next)}</b></span></li>
        {changed.slice(0, SHOWN).map((l) => <li key={l.id}><span>{l.title}</span>
          <span>{l.day ? slash(l.day) : '날짜 없음'} → <b>{l.next ? slashDayWeek(l.next) : '날짜 없음'}{l.next === today ? ' 오늘' : ''}</b></span></li>)}
        {changed.length > SHOWN && <li className={s.moreLine}>그 밖에 {changed.length - SHOWN}개도 같이 바뀌어요.</li>}
      </ul> : <p className={s.hint}>{pick === 'pick' ? anchorName + ' 뒤의 날을 골라 주세요.' : '미룰 날을 골라 주세요.'}</p>}
      {!item && <p className={s.hint} role="status">가져온 Flow를 불러오는 중이에요.</p>}
      {error && <p className={s.error} role="alert">{error}</p>}
      <button type="button" className={s.primary} disabled={!canSend} onClick={() => { void send(); }} data-flow-delay-go="">
        {busy ? '미루는 중…' : days ? days + '일 미루기' : '미루기'}</button>
    </section>
  </div>;
}
