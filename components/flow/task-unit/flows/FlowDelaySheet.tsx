'use client';
/**
 * Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 6번 + 사용자 답 1): 밀린 일's '전체 미루기 ›' on a Flow whose anchor can move. The
 * person picks how far ('N일 · 오늘부터' brings the first late step to today, '2주', or a new anchor day), sees the days
 * that change, then '[N일 미루기]' sends the Flow's own anchor change (import.anchor, as 기준일 바꾸기 does). Steps moved by
 * hand and finished ones stay where they are. Nothing happens before that button.
 */
import { useEffect, useRef, useState } from 'react';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { daysToPicked, delayChoices, delayedAnchor, firstMovableLate, slashDayWeek, type DelayChoice } from '../../../../lib/flow/task-unit/compute/overdue-flow';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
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

export type FlowDelaySheetProps = {
  store: TuStore;
  today: string;
  folderId: string;
  title: string;
  anchorName: string;
  anchor: string;
  firstLate: string | null;
  onClose: () => void;
  /** After the Flow moved: what to tell the person (the panel shows it). */
  onDone: (message: string) => void;
};

export function FlowDelaySheet({ store, today, folderId, title, anchorName, anchor, firstLate, onClose, onDone }: FlowDelaySheetProps) {
  const flows = useFlows();
  const item = flows?.imports.find((i) => i.folderId === folderId && !i.undone) ?? null;
  const lines = item ? importLines(item, store.getTasks(), store.getRepeats()) : [];
  // 'N일 · 오늘부터' counts only the steps that move (not the ones moved by hand or finished).
  const choices = delayChoices(item ? firstMovableLate(lines, today) : firstLate, today);
  const [pick, setPick] = useState<DelayChoice['key']>('late');
  const [picked, setPicked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus({ preventScroll: true }); }, []);
  // 부품 규칙 시트 (today/sheet-focus): the head above has focus; Tab stays inside and the sheet sits on the keyboard.
  const box = useRef<HTMLElement>(null);
  useSheet(box);

  const days = pick === 'pick' ? daysToPicked(anchor, picked) : choices.find((c) => c.key === pick)?.days ?? null;
  const next = delayedAnchor(anchor, days);
  let preview: ReturnType<typeof anchorPreview> | null = null;
  try { preview = next ? anchorPreview(lines, next, today, false) : null; } catch { preview = null; }
  const changed = preview?.filter((l) => l.next !== l.day) ?? [];
  const manual = lines.filter((l) => l.open && l.manual).length;
  const canSend = !!next && !!preview && !!flows?.shiftAnchor && !store.readOnly && !busy;

  const send = async () => {
    if (!canSend || !next || !days || !flows?.shiftAnchor) return;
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
        {manual > 0 ? ' 직접 옮긴 할 일 ' + manual + '개와 끝낸 일은 그대로예요.' : ' 끝낸 일은 그대로예요.'}</p>
      <p className={s.label}>얼마나</p>
      <div className={s.chips} role="group" aria-label="얼마나 미룰까요">
        {choices.map((c) => <button type="button" key={c.key} className={s.chip} aria-pressed={pick === c.key} data-flow-delay-choice={c.key}
          onClick={() => { setPick(c.key); setError(''); }}>{c.label}</button>)}
      </div>
      {pick === 'pick' && <label className={s.pickRow}><span>{anchorName} 새 날짜</span>
        <input type="date" value={picked} min={addDays(anchor, 1)} onChange={(e) => setPicked(e.target.value)} data-flow-delay-date="" /></label>}
      {next ? <ul className={s.preview} aria-label="바뀌는 날짜" data-flow-delay-preview="">
        <li><span>{anchorName}</span><span>{slashDayWeek(anchor)} → <b>{slashDayWeek(next)}</b></span></li>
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
