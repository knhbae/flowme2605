// 다음 묶음 D① · E (next-batch-v2.1): the 하는 중 row. One line per task with its 하위 folded; the lower line says how far it
// is ('하위 1/3 · 다음: 초안 · 오늘 60%'); one task opens at a time with five 하위, then '하위 N개 더'; past the first rows
// '1개 더 · 주간 회고'; a task grown big (하위 6개 이상, 2주 넘게) gets one quiet '일이 커졌어요' line in its open list.
import { daysBetween } from './dates';
import { allTaskSlots, type TuTimeBlock } from '../model/time-blocks';
import type { TuTask } from '../model/types';
import { formatSlotStarts } from './line-time';
import { isEventRow } from '../model/event-read';
import { slashDay } from './today-d4';

export const ONGOING_SUB_SHOWN = 5;
export const BIG_SUBS = 6;
export const BIG_DAYS = 14;
const startOf = (startedOn: string, today: string) => startedOn > today ? today : startedOn;

/**
 * D①: '하위 1/3 · 다음: 초안 · 오늘 60%', '오늘 기록 없음', '… · 마감 12/11'. Open (`expanded`), the list shows what is next,
 * so '다음:' leaves; two weeks and more, the start shows ('11/20 시작').
 */
export function ongoingLowerLine(p: {
  subs: readonly { title: string; status: string }[]; expanded: boolean; recordedToday: boolean; progress: string;
  due: string | null; startedOn: string; today: string;
}): string {
  const done = p.subs.filter(t => t.status === 'done' && !isEventRow(t)).length;
  const next = p.expanded ? undefined : p.subs.find(t => t.status === 'open');
  const start = startOf(p.startedOn, p.today);
  return [
    p.subs.some(t => !isEventRow(t)) ? '하위 ' + done + '/' + p.subs.filter(t => !isEventRow(t)).length : '',
    next ? '다음: ' + (next.title.trim() || '제목 없음') : '',
    daysBetween(start, p.today) >= BIG_DAYS ? slashDay(start) + ' 시작' : '',
    p.recordedToday ? (p.progress ? '오늘 ' + p.progress : '오늘 기록함') : '오늘 기록 없음',
    p.due ? '마감 ' + slashDay(p.due) : '',
  ].filter(Boolean).join(' · ');
}

/** E②: five 하위, then '하위 N개 더'; after it all of them, with 접기. */
export function shownSubs<T>(subs: readonly T[], all: boolean, limit = ONGOING_SUB_SHOWN): { shown: readonly T[]; more: string | null; canFold: boolean } {
  if (subs.length <= limit) return { shown: subs, more: null, canFold: false };
  return all ? { shown: subs, more: null, canFold: true } : { shown: subs.slice(0, limit), more: '하위 ' + (subs.length - limit) + '개 더', canFold: false };
}

/** E①: '1개 더 · 주간 회고', '3개 더 · 주간 회고 외 2'. */
export function ongoingMoreText(hidden: readonly { title: string }[]): string {
  if (!hidden.length) return '';
  return hidden.length + '개 더 · ' + (hidden[0].title.trim() || '제목 없음') + (hidden.length > 1 ? ' 외 ' + (hidden.length - 1) : '');
}

/** E③: 하위 6개 이상, or 하는 중 2주 (14일) 넘게. */
export function isBigOngoing(subCount: number, startedOn: string, today: string): boolean {
  return subCount >= BIG_SUBS || daysBetween(startOf(startedOn, today), today) >= BIG_DAYS;
}

// '이대로 두기' is asked once per task on this device (localStorage; unreadable storage means not kept).
const BIG_KEY = 'tu-ongoing-big-kept:';
export function bigKept(storage: Pick<Storage, 'getItem'> | undefined, id: string): boolean {
  try { return storage?.getItem(BIG_KEY + id) === '1'; } catch { return false; }
}
export function keepBig(storage: Pick<Storage, 'setItem'> | undefined, id: string): void {
  try { storage?.setItem(BIG_KEY + id, '1'); } catch { /* the line goes for this visit only */ }
}

/** The first upcoming slot wins across midnight. Keep a passed slot visible if it is the only one today.
 * Deadlines are dates only. A deadline today stays identifiable without inventing a time. */
export function ongoingListWhen(task: Pick<TuTask, 'id' | 'do_unit' | 'do_date' | 'do_time' | 'due_date'>,
  blocks: readonly TuTimeBlock[], today: string, nowMin: number) {
  const slots = allTaskSlots(task, blocks);
  const next = slots.find(s => s.day > today || (s.day === today && s.start >= nowMin)) ?? slots.find(s => s.day === today);
  const due = task.due_date === today ? '오늘 마감' : task.due_date ? '마감 ' + slashDay(task.due_date) : null;
  if (!next) return { time: null, soon: false, due };
  const days = daysBetween(today, next.day);
  const left = days * 1440 + next.start - nowMin;
  const prefix = days === 0 ? '' : days === 1 ? '내일 ' : slashDay(next.day) + ' ';
  const starts = slots.filter(s => s.day === next.day && s.start >= next.start).map(s => s.start);
  return { time: prefix + formatSlotStarts(starts), soon: left >= 0 && left <= 1440, due };
}
