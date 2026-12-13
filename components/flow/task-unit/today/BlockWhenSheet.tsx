'use client';
import { useEffect } from 'react';
import { gridStartHour, hm, nextBlockLength, nextLength, shiftedStart, TT_ADJUST_MIN } from '../../../../lib/flow/task-unit/compute/mobile-timetable';
import { blockDurationMinutes, DAY_MINUTES, parseTimeMinutes } from '../../../../lib/flow/task-unit/compute/time-grid';
import { monthDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { suggestedTimes, WhenSheet } from '../line/WhenSheet';
import { freeSlotsFor, useTimedDay } from './free-slots';
import { snack } from './preview-context';
import { subjectOf, ttLength, ttSetTime, type TtResult } from './timetable-actions';
import s from './MobileTimetable.module.css';

/** Keep the exact slot across menu → detail → 언제, including another block of the same task. */
export type BlockTarget = { key: string; day: string };

export function BlockWhenSheet({ store, target, today, close }: {
  store: TuStore; target: BlockTarget; today: string; close: () => void;
}) {
  const { day, key } = target;
  const timed = useTimedDay(store, day, today) ?? [];
  const item = timed.find(t => t.key === key && !t.done);
  useEffect(() => { if (!item || store.readOnly) close(); }, [item, store.readOnly, close]);
  if (!item || store.readOnly) return null;

  const { startMin, durationInfo } = item;
  const subject = subjectOf(item);
  const extra = item.kind === 'task' && item.slotKind === 'block';
  const minutes = blockDurationMinutes(durationInfo);
  const now = new Date();
  const free = freeSlotsFor(timed, day, today, now.getHours() * 60 + now.getMinutes(), minutes, key);
  const times = suggestedTimes(free.more.filter(m => m !== startMin));
  const range = hm(startMin) + '–' + hm(Math.min(DAY_MINUTES, startMin + minutes));
  const save = (result: TtResult) => {
    if (!result.ok) {
      if (result.message) snack({ text: result.message });
      return;
    }
    close();
    void store.commitOps(result.ops).then(
      () => snack({ text: result.text || '길이를 바꿨어요', undo: { firstOpId: result.ops[0].opId } }),
      () => snack({ text: '저장하지 못했어요. 다시 시도해 주세요.' }),
    );
  };
  const move = (minute: number) => {
    if (minute === startMin) { close(); return; }
    if (minute + minutes > DAY_MINUTES) { snack({ text: '24:00을 넘을 수 없어요' }); return; }
    save(ttSetTime(store, subject, day, minute, today, 'move'));
  };
  const adjust = (kind: 'start' | 'len', delta: number) => {
    const next = kind === 'start' ? shiftedStart(startMin, delta, durationInfo, gridStartHour(timed))
      : extra ? nextBlockLength(minutes, delta, startMin) : nextLength(durationInfo, delta, startMin);
    const label = (kind === 'start' ? '시작 ' : '길이 ') + (delta < 0 ? '−' : '+') + Math.abs(delta) + '분';
    return <button key={kind + delta} type="button" className={s.chip} data-v4-tt-adj={kind + ':' + delta} disabled={next === null}
      onClick={() => { if (next !== null) kind === 'start' ? move(next) : save(ttLength(store, subject, next)); }}>{label}</button>;
  };
  const adjustments = <div className={`${s.chips} ${s.adjust}`} data-v4-tt-adjust="">
    {adjust('start', -TT_ADJUST_MIN)}{adjust('start', TT_ADJUST_MIN)}
    {adjust('len', -TT_ADJUST_MIN)}{adjust('len', TT_ADJUST_MIN)}
    {extra && <>{adjust('len', -5)}{adjust('len', 5)}</>}
  </div>;
  return <WhenSheet title={item.title} kind={monthDay(day) + ' · ' + range} close={close} dates={[]}
    scope={item.kind === 'repeat' ? { text: '이번 회차만 바뀌어요.' } : extra ? { text: '이 칸만 바뀌어요.' } : undefined}
    time={{ value: hm(startMin), choose: t => { const minute = parseTimeMinutes(t); if (minute !== null) move(minute); } }}
    block={{ times, adjustments }} />;
}
