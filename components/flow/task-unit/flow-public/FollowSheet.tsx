'use client';
/**
 * 첫 판 1 · 내 날짜로 따라 하기 (REQ v1.3 V1·V2, 시안 장면 6-1·6-2·6-3): the one sheet behind the page's one button. Date and
 * how to follow in one place; after the calendar file, the 6-3 screen with [파일 다시 받기] and, in an in-app browser,
 * [Safari에서 열기] first. The page owns the state and the actions; this only draws.
 */
import { useId, useState } from 'react';
import { FOLLOW_COPY, followButton, followChips, followQuestion, type FollowMethod, type FollowState } from '../../../../lib/flow/task-unit/flow/follow-sheet';
import { SheetHead, SheetSection } from '../today/SheetShell';
import s from './public-v14.module.css';

type CopyAddress = (address: string) => Promise<boolean>;

function BrowserHandoff({ iphone, hint, onCopy }: { iphone: boolean; hint?: string; onCopy: CopyAddress }) {
  const [result, setResult] = useState<{ address: string; copied: boolean } | null>(null);
  async function copy() {
    const address = window.location.href;
    setResult({ address, copied: await onCopy(address).catch(() => false) });
  }
  return (<>
    <p className={s.modalText} data-follow-inapp="">{FOLLOW_COPY.inApp} {iphone ? FOLLOW_COPY.safariHint : hint}</p>
    <button type="button" className={`${s.btn} ${s.btnP} ${s.btnW}`} data-follow-safari="" onClick={() => void copy()}>
      {iphone ? FOLLOW_COPY.safari : FOLLOW_COPY.otherBrowser}
    </button>
    {result && <p className={s.statusLine} role="status">{result.copied
      ? `주소를 복사했어요. ${iphone ? 'Safari' : '다른 브라우저'} 주소창에 붙여 넣어 주세요.`
      : '자동 복사가 안 돼요. 아래 주소를 길게 눌러 직접 복사해 주세요.'}</p>}
    {result && !result.copied && <input aria-label="직접 복사할 주소" readOnly value={result.address} onFocus={e => e.currentTarget.select()} />}
  </>);
}

export function FollowSheet({ title, stepCount, anchorLabel, today, state, lines, eventCount, signedIn, countOn, onDate, onUnknown, onMethod, onCounted, onGo, close, onSafari, status }: {
  title: string; stepCount: number; anchorLabel: string | null; today: string; state: FollowState; lines: string[]; eventCount: number;
  onSafari?: CopyAddress; status?: string | null;
  signedIn: boolean; countOn: boolean;
  onDate: (date: string) => void; onUnknown: () => void; onMethod: (m: FollowMethod) => void; onCounted: (on: boolean) => void; onGo: () => void; close: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const dateId = useId();
  const chips = followChips({ named: !!anchorLabel, today, picked: state.date });
  const go = followButton(state, signedIn, eventCount);
  const safari = state.method === 'calendar' && !go.disabled && onSafari;
  const pressed = (key: string, date: string | null) =>
    key === 'unknown' ? state.unknown : key === 'pick' ? !!state.date && !chips.some(c => c.date === state.date) : !!date && state.date === date;
  return (
    <div className={s.modalScrim} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={s.modalSheet} role="dialog" aria-modal="true" aria-label={FOLLOW_COPY.button} data-follow-sheet=""
        onClick={e => e.stopPropagation()}>
        <SheetHead title={`${title} · ${stepCount}단계`} close={close} />
        <div className={s.modalBody}>
          <p className={s.followAsk}>{followQuestion(anchorLabel)}</p>
          <div className={s.followChips} role="group" aria-label={followQuestion(anchorLabel)}>
            {chips.map(c => (
              <button key={c.key} type="button" className={s.followChip} aria-pressed={pressed(c.key, c.date)} data-follow-chip={c.key}
                onClick={() => { if (c.key === 'unknown') { setPicking(false); onUnknown(); } else if (c.key === 'pick') setPicking(true); else { setPicking(false); onDate(c.date!); } }}>
                {c.label}{pressed(c.key, c.date) && c.key !== 'unknown' ? ' ✓' : ''}
              </button>
            ))}
          </div>
          {picking && (
            <label className={s.followPick} htmlFor={dateId}>
              <span>{anchorLabel ?? '시작 날'}</span>
              <input id={dateId} type="date" defaultValue={state.date ?? ''} data-follow-date=""
                onChange={e => { const v = e.currentTarget.value; if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { onDate(v); setPicking(false); } }} />
            </label>
          )}
          {lines.map(l => <p key={l} className={s.followLine} data-follow-line="">{l}</p>)}
          {state.autoSwitched && <p className={s.followLine} role="status" data-follow-switched="">{FOLLOW_COPY.switched}</p>}

          <p className={s.followAsk}>{FOLLOW_COPY.how}</p>
          <div className={s.followMethods} role="radiogroup" aria-label={FOLLOW_COPY.how}>
            <button type="button" role="radio" aria-checked={state.method === 'calendar'} className={s.followOpt} data-follow-method="calendar" onClick={() => onMethod('calendar')}>
              <b>{FOLLOW_COPY.calendar}</b><small>{FOLLOW_COPY.calendarSub(eventCount)}</small>
            </button>
            <button type="button" role="radio" aria-checked={state.method === 'app'} className={s.followOpt} data-follow-method="app" onClick={() => onMethod('app')}>
              <b>{FOLLOW_COPY.app}</b><small>{signedIn ? FOLLOW_COPY.appSubIn : FOLLOW_COPY.appSub}</small>
            </button>
          </div>
          {state.method === 'app' && countOn && (
            <label className={s.followCount} data-follow-count="">
              <input type="checkbox" checked={state.counted} onChange={e => onCounted(e.currentTarget.checked)} />
              <span>{FOLLOW_COPY.count}<small>{FOLLOW_COPY.countSub}</small></span>
            </label>
          )}
          {safari && <BrowserHandoff key={state.date} iphone onCopy={safari} />}
          {status && <p className={s.statusLine} role="status">{status}</p>}
          <button type="button" className={`${s.btn} ${safari ? s.btnS : s.btnP} ${s.btnW}`} disabled={go.disabled} data-follow-go={state.method} onClick={onGo}>{go.label}</button>
        </div>
      </SheetSection>
    </div>
  );
}

/** 장면 6-3: the web cannot know whether '추가' was pressed, so this stays with [파일 다시 받기]; in an in-app browser, Safari first. */
export function CalendarDoneSheet({ eventCount, inApp, iphone, hint, status, onAgain, onElsewhere, close }: {
  eventCount: number; inApp: boolean; iphone: boolean; hint: string; status: string | null; onAgain: () => void; onElsewhere: CopyAddress; close: () => void;
}) {
  return (
    <div className={s.modalScrim} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={s.modalSheet} role="dialog" aria-modal="true" aria-label={FOLLOW_COPY.doneTitle} data-follow-done=""
        onClick={e => e.stopPropagation()}>
        <SheetHead title={FOLLOW_COPY.doneTitle} close={close} />
        <div className={s.modalBody}>
          <p className={s.modalText}>{FOLLOW_COPY.doneAdd(eventCount)}</p>
          {inApp && <BrowserHandoff iphone={iphone} hint={hint} onCopy={onElsewhere} />}
          <button type="button" className={`${s.btn} ${inApp ? s.btnS : s.btnP} ${s.btnW}`} data-follow-again="" onClick={onAgain}>{FOLLOW_COPY.again}</button>
          <p className={s.followLine}>{FOLLOW_COPY.memo}</p>
          {status && <p className={s.statusLine} role="status">{status}</p>}
        </div>
      </SheetSection>
    </div>
  );
}
