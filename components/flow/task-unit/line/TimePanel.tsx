'use client';
// 줄 쓰기 v2.1 (11/24 19:5x, approved): 시간 in the 날짜 panel. Quick times 30 minutes apart and a time field; once the line
// has a time, 알림 for it can be switched right here. The same fields 자세히 uses: the time is do_time (on a day), the
// switch is notify_off. How long before it rings is the account's setting (설정 › 미리 알릴 시간), not the task's.
// Preview accounts only (loaded with LineV21).
// 오늘 화면 정리 2 — D5 (TODAY2-PLAN-v3 §5 '끌기 어려운 손', mockup today2-v3 s5chip): with `free`, the sheet starts with the
// timetable's own row '오늘 빈 시간에 놓기: 13:00 · 14:00 · 고르기' (same values as the [시간표] view: today/free-slots.ts),
// then '시각 직접 쓰기', then '시간 빼기 · 목록에만 두기'.
import { useState } from 'react';
import { quickTimes } from '../../../../lib/flow/task-unit/compute/line-input';
import { hm } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { useFreeSlots } from '../today/free-slots';
import { TimetablePlaceRow } from '../today/TimetablePlaceRow';
import styles from './LineTime.module.css';

/** Where the line would go on the timetable: that day's free times for something `minutes` long (selfKey: its own block). */
export type TimePanelFree = { store: TuStore; day: string; today: string; minutes: number; selfKey: string | null;
  /** A line above the chips ('이번 회차만 바뀌어요. 다른 날은 20:10 그대로예요'). */
  note?: string | null };

function FreeRow({ free, choose }: { free: TimePanelFree; choose: (time: string) => void }) {
  const slots = useFreeSlots(free.store, free.day, free.today, free.minutes, free.selfKey);
  if (!slots) return null;
  return <TimetablePlaceRow label={slots.label} slots={slots.slots} more={slots.more} disabled={free.store.readOnly} place={m => choose(hm(m))} />;
}

export function TimePanel({ value, onToday, nowMinutes, choose, alarmOn, setAlarm, free }: {
  /** The line's time ("09:30"), or null. */
  value: string | null; onToday: boolean; nowMinutes: number;
  choose: (time: string | null) => void;
  alarmOn?: boolean; setAlarm?: (on: boolean) => void;
  free?: TimePanelFree;
}) {
  const current = value?.slice(0, 5) ?? null;
  const [typed, setTyped] = useState(current ?? '');
  const take = () => { if (/^\d{2}:\d{2}$/.test(typed) && typed !== current) choose(typed); };
  const alarm = current && setAlarm && <div className={styles.row} data-line-alarm="">
    <span>알림</span>
    <button type="button" role="switch" aria-checked={alarmOn} className={styles.switch} onClick={() => setAlarm(!alarmOn)}>
      {alarmOn ? '켜짐' : '꺼짐'}</button>
    <small>할 일 시각에 맞춘 알림은 아직 준비 중이에요</small>
  </div>;
  if (free) return <div className={styles.time} data-line-time="" data-line-time-free="">
    {free.note && <p className={styles.cap} data-line-time-note="">{free.note}</p>}
    <FreeRow free={free} choose={choose} />
    <div className={styles.row} data-line-time-write="">
      <label>시각 직접 쓰기 <input type="time" value={typed} onChange={e => setTyped(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); take(); } }} /></label>
      <button type="button" onClick={take} disabled={!typed || typed === current}>정하기</button>
    </div>
    {current && <div className={styles.row}><button type="button" data-line-time-clear="" onClick={() => choose(null)}>시간 빼기 · 목록에만 두기</button></div>}
    {alarm}
  </div>;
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
    {alarm}
  </div>;
}
