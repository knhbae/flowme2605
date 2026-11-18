import { useState } from 'react';
import { addDays, endOfMonth, localToday, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import styles from './PropertyBar.module.css';

export function dayLabel(day: string | null) {
  return day ? Number(day.slice(5, 7)) + '월 ' + Number(day.slice(8)) + '일' : '날짜 없음';
}
export function DateSheet({value, choose, tomorrowFirst = false}: {
  value: string | null; choose: (day: string | null) => void; tomorrowFirst?: boolean;
}) {
  const today = localToday();
  const [month, setMonth] = useState(() => (value ?? today).slice(0, 7) + '-01');
  const last = endOfMonth(month);
  return <section className={styles.sheet} role="group" aria-label="하는 날 고르기">
    <div>
      {!tomorrowFirst && <button type="button" onClick={() => choose(today)}>오늘</button>}
      <button type="button" onClick={() => choose(addDays(today, 1))}>내일</button>
      {tomorrowFirst && <button type="button" onClick={() => choose(today)}>오늘</button>}
      <button type="button" onClick={() => choose(null)}>날짜 없음</button>
    </div>
    <div className={styles.month}>
      <button type="button" aria-label="지난달" onClick={() => setMonth(addDays(month, -1).slice(0, 7) + '-01')}>‹</button>
      <span>{month.slice(0, 4)}년 {Number(month.slice(5, 7))}월</span>
      <button type="button" aria-label="다음 달" onClick={() => setMonth(addDays(last, 1))}>›</button>
    </div>
    <div className={styles.calendar}>
      {Array.from({length: weekday(month) - 1}, (_, i) => <span key={'space' + i} />)}
      {Array.from({length: Number(last.slice(8))}, (_, i) => {
        const date = month.slice(0, 8) + String(i + 1).padStart(2, '0');
        return <button key={date} type="button" aria-label={dayLabel(date)} aria-pressed={date === value}
          onClick={() => choose(date)}>{i + 1}</button>;
      })}
    </div>
  </section>;
}
