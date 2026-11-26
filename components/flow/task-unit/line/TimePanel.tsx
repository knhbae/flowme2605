'use client';
// 줄 쓰기 v2.1 (11/24 19:5x, approved): 시간 in the 날짜 panel. Quick times 30 minutes apart and a time field; once the line
// has a time, 알림 for it can be switched right here. The same fields 자세히 uses: the time is do_time (on a day), the
// switch is notify_off. How long before it rings is the account's setting (설정 › 미리 알릴 시간), not the task's.
// Preview accounts only (loaded with LineV21).
import { useState } from 'react';
import { quickTimes } from '../../../../lib/flow/task-unit/compute/line-input';
import styles from './LineTime.module.css';

export function TimePanel({ value, onToday, nowMinutes, choose, alarmOn, setAlarm }: {
  /** The line's time ("09:30"), or null. */
  value: string | null; onToday: boolean; nowMinutes: number;
  choose: (time: string | null) => void;
  alarmOn?: boolean; setAlarm?: (on: boolean) => void;
}) {
  const current = value?.slice(0, 5) ?? null;
  const [typed, setTyped] = useState(current ?? '');
  const take = () => { if (/^\d{2}:\d{2}$/.test(typed) && typed !== current) choose(typed); };
  return <div className={styles.time} data-line-time="">
    <div className={styles.quick} role="group" aria-label="빠른 시간">
      {quickTimes(onToday, nowMinutes).map(t => <button type="button" key={t} aria-pressed={current === t} onClick={() => choose(t)}>{t}</button>)}
    </div>
    <div className={styles.row}>
      <label>시각 <input type="time" value={typed} onChange={e => setTyped(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); take(); } }} /></label>
      <button type="button" onClick={take} disabled={!typed || typed === current}>정하기</button>
      {current && <button type="button" onClick={() => choose(null)}>시간 없음</button>}
    </div>
    {current && setAlarm && <div className={styles.row} data-line-alarm="">
      <span>알림</span>
      <button type="button" role="switch" aria-checked={alarmOn} className={styles.switch} onClick={() => setAlarm(!alarmOn)}>
        {alarmOn ? '켜짐' : '꺼짐'}</button>
      <small>{current}에 맞춰 · 미리 알릴 시간은 설정에서</small>
    </div>}
  </div>;
}
