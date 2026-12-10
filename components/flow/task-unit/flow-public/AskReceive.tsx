'use client';
import { useState } from 'react';
import { addDays } from '../../../../lib/flow/task-unit/compute/dates';
import { askDayLabel, type AskFields } from '../../../../lib/flow/task-unit/flow/ask';
import { askDoneDay } from '../../../../lib/flow/task-unit/flow/ask-done';
import type { AskDoneView } from './ask-done-state';
import s from './ask-receive.module.css';

/** The day an ask starts on for the person who got it: its 마감, or today when the 마감 is gone or there is none. */
export function askStartDay(due: string | null, today: string): string {
  return due && due >= today ? due : today;
}

/** Google 캘린더 일정 만들기 page for one all-day event (the title only; the memo stays on this page). */
export function askGoogleUrl(title: string, day: string): string {
  const d = (x: string) => x.replace(/-/g, '');
  return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title)
    + '&dates=' + d(day) + '/' + d(addDays(day, 1));
}

const LINK_SPLIT = /(https?:\/\/[^\s<>"')\]]+)/g;

/**
 * 부탁 받는 화면 (ASK-LINK v1.1 3절): no sign-in. The in-app browser note open at the top, the ask card, 언제 할지 고르기
 * (the 마감 by default; the pick lives in '#d=' only), then the page's own bottom buttons ([내 캘린더에 넣기] first).
 * [했어요] (누른 수 세기) shows only with `done` (ASK_DONE_WRITE): this browser presses once, the sender sees a count, and
 * [되돌리기] takes back this browser's one press.
 */
export function AskReceive({ ask, today, day, onDay, inApp, onCopyAddress, done }: {
  ask: AskFields; today: string; day: string | null; onDay: (day: string) => void; inApp: boolean; onCopyAddress: () => void;
  done?: AskDoneView | null;
}) {
  const [picking, setPicking] = useState(false);
  const tomorrow = addDays(today, 1);
  const dueOk = !!ask.due && ask.due >= today;
  const who = ask.name ? `${ask.name}님이 부탁한 일` : '부탁받은 일';
  const chip = (label: string, value: string, key: string) => (
    <button type="button" key={key} className={day === value ? s.chipOn : s.chip} aria-pressed={day === value} data-ask-day={key}
      onClick={() => { setPicking(false); onDay(value); }}>{label}</button>
  );
  return (
    <div className={s.wrap} data-ask-receive="">
      {inApp && (
        <div className={s.inApp} data-ask-inapp="">
          <p>캘린더가 안 열리면 오른쪽 위 ⋯ → 다른 브라우저로 열기를 눌러 주세요. 고른 날짜도 주소에 함께 가요.</p>
          <button type="button" className={s.textBtn} data-ask-copy-address="" onClick={onCopyAddress}>주소 복사</button>
        </div>
      )}
      <section className={s.card} aria-label="부탁" data-ask-card="">
        <p className={s.who} data-ask-who="">{who}</p>
        <h1 className={s.title}>{ask.title}</h1>
        {ask.due && <p className={s.due} data-ask-due="">{askDayLabel(ask.due)}까지{ask.due < today ? ' · 지났어요' : ''}</p>}
        {ask.memo && (
          <p className={s.memo} data-ask-memo="">
            <span className={s.memoLabel}>메모</span>
            {ask.memo.split(LINK_SPLIT).map((part, i) => (i % 2 === 1
              ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">{part}</a>
              : <span key={i}>{part}</span>))}
          </p>
        )}
      </section>
      <section className={s.when} aria-label="언제 할지" data-ask-when="">
        <p className={s.whenHead}>언제 할까요?</p>
        <div className={s.chips}>
          {dueOk && chip(`마감일 ${askDayLabel(ask.due!)}`, ask.due!, 'due')}
          {ask.due !== today && chip('오늘', today, 'today')}
          {ask.due !== tomorrow && chip('내일', tomorrow, 'tomorrow')}
          <button type="button" className={picking ? s.chipOn : s.chip} aria-expanded={picking} data-ask-day="pick" onClick={() => setPicking(p => !p)}>날짜 고르기</button>
        </div>
        {picking && (
          <input type="date" className={s.date} aria-label="할 날" min={today} value={day ?? ''} data-ask-day-input=""
            onChange={e => { if (e.target.value) { onDay(e.target.value); setPicking(false); } }} />
        )}
        {day && <p className={s.picked} data-ask-picked="">{askDayLabel(day)}에 일정 하나로 넣어요. 고른 날짜는 이 기기에서만 보여요.</p>}
        {day && (
          <a className={s.google} href={askGoogleUrl(ask.title, day)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" data-ask-google="">
            구글 캘린더로 넣기
          </a>
        )}
      </section>
      {done && (
        <section className={s.done} aria-label="했어요" data-ask-done-box="">
          {done.mark ? (
            <div className={s.doneRow}>
              <p className={s.doneOn} data-ask-done-on="">했어요 ✓ · {askDoneDay(done.mark.at)}에 눌렀어요</p>
              <button type="button" className={s.textBtn} disabled={done.busy} data-ask-undo="" onClick={done.undo}>되돌리기</button>
            </div>
          ) : (
            <>
              <button type="button" className={s.doneBtn} disabled={done.busy} data-ask-done="" onClick={done.press}>했어요</button>
              <p className={s.doneNote}>다 했으면 눌러 주세요. 보낸 사람에게는 누른 수만 가고, 이름은 가지 않아요.</p>
            </>
          )}
          {done.message && <p className={s.doneSay} role="status" data-ask-done-say="">{done.message}</p>}
        </section>
      )}
    </div>
  );
}
