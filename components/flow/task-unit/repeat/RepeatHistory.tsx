'use client';
// 반복 기록 보기 (12/5, mockup style-mockup/repeat-history-v1.html): the 기록 tab of 반복 자세히. This month's three numbers,
// the dot calendar (‹ 이전 달 · 다음 달 ›), the last three records; a past day pressed opens one fix line under the calendar
// ([했음 3회] [양 고치기] [넘김]) that changes that day only, with 되돌리기 over it. The rules live in
// lib/flow/task-unit/compute/repeat-history.ts; the save is the same occ.put 오늘 화면's 끝냄 · 안 하기 send.
// Everything is drawn in this one function (no inner components), so a test can walk the tree it returns.
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  cleanFixAmount, doneButtonText, historyDayLabel, historyFixNotice, historyFixOp, historyStateText, historyValueText,
  repeatHistoryView, type HistoryCell, type HistoryFix, type HistoryMark,
} from '../../../../lib/flow/task-unit/compute/repeat-history';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import v4 from '../today/TuTodayV4.module.css';
import h from './RepeatHistory.module.css';

const WEEK = ['월', '화', '수', '목', '금', '토', '일'];
const MARK_WORD: Record<HistoryMark, string> = { full: '끝낸 일', half: '덜 함', skip: '이번은 안 함', miss: '놓침', rest: '쉬는 날', open: '', none: '' };
const MARK_CLASS: Record<HistoryMark, string> = { full: '', half: '', skip: '', miss: '', rest: h.rest, open: h.open, none: h.none };

/** The five dots of 규칙 4: 꽉 찬 원 · 반 원 · 가로선 · 점선 원 · 작은 점. Open and none days have no dot. */
export function historyDot(mark: HistoryMark, size?: number): ReactNode {
  const style = size ? { width: size, height: size } : undefined;
  if (mark === 'full') return <svg className={h.dot + ' ' + h.dotFull} style={style} viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" fill="currentColor" /></svg>;
  if (mark === 'half') return <svg className={h.dot + ' ' + h.dotHalf} style={style} viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.8" /><path d="M10 2.5A7.5 7.5 0 0 0 10 17.5Z" fill="currentColor" /></svg>;
  if (mark === 'skip') return <svg className={h.dot + ' ' + h.dotSkip} style={style} viewBox="0 0 20 20" aria-hidden="true"><line x1="4" y1="10" x2="16" y2="10" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>;
  if (mark === 'miss') return <svg className={h.dot + ' ' + h.dotMiss} style={style} viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeDasharray="3.2 2.8" strokeLinecap="round" /></svg>;
  if (mark === 'rest') return <svg className={h.dot + ' ' + h.dotRest} style={style} viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="2.6" fill="currentColor" /></svg>;
  return <span className={h.dot} style={style} aria-hidden="true" />;
}

const stepFor = (unit: string) => (unit === '%' || unit === '분' ? 10 : unit === '시간' ? 0.5 : 1);
const roundStep = (n: number) => Math.round(n * 100) / 100;

export function RepeatHistory({
  store, repeatId, today, backLabel = '오늘', pane = false, close, tabs, pick = null,
}: {
  store: TuStore;
  repeatId: string;
  today: string;
  backLabel?: string;
  pane?: boolean;
  close: () => void;
  /** 설정 | 기록, drawn by RepeatDetail under the head like the 설정 tab. */
  tabs?: ReactNode;
  /** A past day to open on (놓친 반복 시트's 기록에서 보기 ›): its month, with that day chosen. */
  pick?: string | null;
}) {
  const repeats = useSyncExternalStore(store.subscribe, store.getRepeats, store.getRepeats);
  const occurrences = useSyncExternalStore(store.subscribe, store.getOccurrences, store.getOccurrences);
  const [month, setMonth] = useState(() => (pick ?? today).slice(0, 8) + '01');
  const [picked, setPicked] = useState<string | null>(pick);
  const [amountDraft, setAmountDraft] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; opId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!pick) return;
    setMonth(pick.slice(0, 8) + '01');
    setPicked(pick);
    setAmountDraft(null);
  }, [pick]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 8000);
    return () => clearTimeout(t);
  }, [notice]);

  const view = useMemo(
    () => repeatHistoryView({ repeats, occurrences, repeatId, today, month }),
    [repeats, occurrences, repeatId, today, month],
  );

  const back = pane ? null : <button type="button" className={v4.dback} onClick={close}>‹ {backLabel}</button>;
  const cls = v4.detail + (pane ? ' ' + v4.dpane : '');
  if (!view) {
    return (
      <section className={cls} aria-label="반복 기록" data-v4-detail-page="" data-v4-repeat-history="">
        {back && <header className={v4.dhead}>{back}</header>}
        {tabs}
        <p className={v4.dnone}>이 반복은 지워졌습니다.</p>
      </section>
    );
  }

  const { series, goal } = view;
  const disabled = store.readOnly || busy;
  const chosen: HistoryCell | null = (picked && view.cells.find(c => c?.day === picked && c.editable)) || null;
  const chosenGoal = chosen?.owner?.goal ?? null;

  const choose = (day: string) => {
    setError('');
    setAmountDraft(null);
    setPicked(cur => (cur === day ? null : day));
  };
  const goMonth = (next: string) => {
    setMonth(next);
    setPicked(null);
    setAmountDraft(null);
    setError('');
  };
  async function fix(cell: HistoryCell, how: HistoryFix) {
    if (disabled || !cell.owner) return;
    // Over the round as it is now (another device may have written it since this screen drew).
    const current = store.getOccurrences().find(o => o.repeat_id === cell.owner!.id && o.day === cell.day && !o.deleted_at);
    const op = historyFixOp(cell.owner, cell.day, current, how, today);
    if (!op) return;
    setBusy(true);
    setError('');
    try {
      await store.commitOps([op]);
      setAmountDraft(null);
      setNotice({ text: historyFixNotice(cell.day, how, cell.owner.goal ?? null), opId: op.opId });
    } catch (e) {
      setError(e instanceof Error ? e.message : '바꾸지 못했어요. 다시 해 주세요.');
    } finally {
      setBusy(false);
    }
  }
  async function undo() {
    const last = notice;
    if (!last || store.readOnly) return;
    setNotice(null);
    try {
      await store.undo({ firstOpId: last.opId });
    } catch (e) {
      setError(e instanceof Error ? e.message : '되돌리지 못했어요.');
    }
  }
  function saveAmount(cell: HistoryCell) {
    const n = cleanFixAmount(amountDraft ?? '', cell.owner?.goal ?? null);
    if (n === null) {
      setError('0부터 숫자로 적어 주세요.');
      return;
    }
    void fix(cell, { kind: 'amount', amount: n });
  }

  const meta = [ruleLabel(series.rule), goal ? (goal.unit === '%' ? '진행률' : '목표 ' + goal.target + goal.unit) : null].filter(Boolean).join(' · ');
  const hasRest = view.cells.some(c => c?.mark === 'rest');
  const legend: HistoryMark[] = goal ? ['full', 'half', 'skip', 'miss', ...(hasRest ? ['rest' as const] : [])]
    : ['full', 'skip', 'miss', ...(hasRest ? ['rest' as const] : [])];
  const unit = chosenGoal?.unit ?? '';
  const draftNumber = Number(amountDraft ?? '0');
  const bump = (dir: 1 | -1) => setAmountDraft(String(Math.max(0, roundStep((Number.isFinite(draftNumber) ? draftNumber : 0) + dir * stepFor(unit)))));

  return (
    <section className={cls} aria-label="반복 기록" data-v4-detail-page="" data-v4-repeat-history="">
      {back && <header className={v4.dhead}>{back}</header>}
      {tabs}
      <div className={v4.dbody + ' ' + h.body}>
        <div className={h.head}>
          <b className={h.name}>{series.title}</b>
          <span className={h.meta}>{meta}</span>
        </div>

        <div className={h.cards + (goal ? '' : ' ' + h.cardsEq)} data-v4-history-cards="">
          {view.cards.map((c, i) => (
            <div key={c.key} className={h.card + (notice ? ' ' + h.cardNew : i === 0 ? ' ' + h.cardMain : '')} data-v4-history-card={c.key}>
              <span className={h.cl}>{c.label}</span>
              <span className={h.cv}>{c.value}{c.sub && <small> {c.sub}</small>}</span>
            </div>
          ))}
        </div>

        <div className={h.mnav}>
          <button type="button" className={h.mbtn} disabled={!view.prev} data-v4-history-month="prev"
            aria-label={view.prev ? '이전 달' : '이전 달 없음'} onClick={() => view.prev && goMonth(view.prev.month)}>{view.prev?.label ?? '‹'}</button>
          <b className={h.mtitle} aria-live="polite" data-v4-history-title="">{view.title}</b>
          <button type="button" className={h.mbtn} disabled={!view.next} data-v4-history-month="next"
            aria-label={view.next ? '다음 달' : '다음 달 없음'} onClick={() => view.next && goMonth(view.next.month)}>{view.next?.label ?? '›'}</button>
        </div>

        <div className={h.dow} aria-hidden="true">{WEEK.map(w => <span key={w}>{w}</span>)}</div>
        <div className={h.grid} role="group" aria-label={view.title + ' 기록'} data-v4-history-grid="" data-v4-history-weeks={view.weeks}>
          {view.cells.map((c, i) => {
            if (!c) return <span key={'pad' + i} className={h.blank} aria-hidden="true" />;
            const word = MARK_WORD[c.mark];
            const cellCls = h.cell + ' ' + MARK_CLASS[c.mark] + (c.today ? ' ' + h.today + (c.mark === 'rest' ? ' ' + h.todayRest : '') : '')
              + (chosen?.day === c.day ? ' ' + h.sel : '');
            const label = historyDayLabel(c.day) + (c.today ? ' 오늘' : '') + (word ? ' · ' + word : '');
            const inner = <><span className={h.dn}>{Number(c.day.slice(8))}</span>{historyDot(c.mark)}</>;
            return c.editable
              ? <button key={c.day} type="button" className={cellCls} aria-label={label} aria-pressed={chosen?.day === c.day}
                  data-v4-history-day={c.day} data-v4-history-mark={c.mark} onClick={() => choose(c.day)}>{inner}</button>
              : <span key={c.day} className={cellCls} aria-label={label} role="img"
                  data-v4-history-day={c.day} data-v4-history-mark={c.mark}>{inner}</span>;
          })}
        </div>

        {notice && (
          <div className={h.notice} role="status" data-v4-history-notice="">
            <span>{notice.text}</span>
            <button type="button" className={h.undo} disabled={store.readOnly} data-v4-history-undo="" onClick={() => void undo()}>되돌리기</button>
          </div>
        )}

        {chosen && (
          <div className={h.fix} data-v4-history-fix={chosen.day}>
            <div className={h.fixTop}>
              <span>{historyDayLabel(chosen.day)} · <span className={chosen.mark === 'miss' ? h.stMiss : h.stDone} data-v4-history-state="">{historyStateText(chosen, chosenGoal)}</span></span>
              <span className={h.fixNote}>그날 기록만 바뀌어요</span>
            </div>
            {amountDraft === null ? (
              <div className={h.fixBtns}>
                <button type="button" className={h.fbtn + ' ' + h.fbtnP} disabled={disabled || chosen.mark === 'full'} aria-pressed={chosen.mark === 'full'}
                  data-v4-history-act="done" onClick={() => void fix(chosen, { kind: 'done' })}>{doneButtonText(chosenGoal)}</button>
                {chosenGoal && (
                  <button type="button" className={h.fbtn} disabled={disabled} data-v4-history-act="amount"
                    onClick={() => { setError(''); setAmountDraft(String(chosen.mark === 'skip' ? 0 : chosen.amount ?? 0)); }}>양 고치기</button>
                )}
                <button type="button" className={h.fbtn} disabled={disabled || chosen.mark === 'skip'} aria-pressed={chosen.mark === 'skip'}
                  data-v4-history-act="skip" onClick={() => void fix(chosen, { kind: 'skip' })}>이번은 안 함</button>
              </div>
            ) : (
              <div className={h.amount}>
                <button type="button" className={h.step} disabled={disabled} aria-label="줄이기" data-v4-history-act="minus" onClick={() => bump(-1)}>−</button>
                <input className={h.amountInput} inputMode="decimal" aria-label={historyDayLabel(chosen.day) + ' 양'} value={amountDraft}
                  data-v4-history-amount="" disabled={disabled}
                  onChange={e => setAmountDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); saveAmount(chosen); } }} />
                <span className={h.unit}>{unit}</span>
                <button type="button" className={h.step} disabled={disabled} aria-label="늘리기" data-v4-history-act="plus" onClick={() => bump(1)}>+</button>
                <span className={h.amountEnd}>
                  <button type="button" className={h.fbtn} disabled={disabled} data-v4-history-act="amount-cancel" onClick={() => { setError(''); setAmountDraft(null); }}>취소</button>
                  <button type="button" className={h.fbtn + ' ' + h.fbtnP} disabled={disabled} data-v4-history-act="amount-save" onClick={() => saveAmount(chosen)}>저장</button>
                </span>
              </div>
            )}
          </div>
        )}
        {error && <p className={h.err} role="alert">{error}</p>}

        <div className={h.legend} aria-label="점 뜻" data-v4-history-legend="">
          {legend.map(m => <span key={m}>{historyDot(m)}{m === 'full' ? (goal ? '목표 채움' : '끝낸 일') : MARK_WORD[m]}</span>)}
        </div>

        <div className={h.rechead}>최근 기록</div>
        {view.recent.length ? (
          <ul className={h.reclist} data-v4-history-recent="">
            {view.recent.map(d => (
              <li key={d.day} className={h.recrow} data-v4-history-recent-day={d.day}>
                <span className={h.rl}>{historyDot(d.mark)}{historyDayLabel(d.day)}</span>
                <span className={d.mark === 'full' ? h.rv : d.mark === 'miss' ? h.rvMiss : h.rvSub}>{historyValueText(d, d.owner?.goal ?? null)}</span>
              </li>
            ))}
          </ul>
        ) : <p className={h.empty}>{view.monthLabel === '이번 달' ? '이번 달 기록이 아직 없어요' : '이 달에는 기록이 없어요'}</p>}
      </div>
    </section>
  );
}
