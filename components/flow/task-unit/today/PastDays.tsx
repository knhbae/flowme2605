'use client';
// today-v4 preview: the past-days view (V10-5). A record of earlier days, newest first. Late work is handled only in
// 밀린 일 (the row on top opens it); here an unfinished task just carries a "밀림" label. This is where moved and late
// traces, progress and day memos of past days show (the same DayHistory the default screen uses).
import { useLayoutEffect, useMemo, useState } from 'react';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { pastDayMeta, pastPage } from '../../../../lib/flow/task-unit/compute/today-v4';
import type { TuDayMemo } from '../../../../lib/flow/task-unit/model/stage3';
import type { TuDayRecord, TuTask } from '../../../../lib/flow/task-unit/model/types';
import { DayHistory } from '../daily/OverduePanel';
import v4 from './TuTodayV4.module.css';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { TuLineList } from '../line/TuLineList';
import { useTaskActions } from '../actions/TaskActions';
import { RepeatOccurrenceRow } from '../repeat/RepeatList';
import type { projectRepeats } from '../../../../lib/flow/task-unit/repeat/projection';
type RepeatDays = ReadonlyMap<string, { row: ReturnType<typeof projectRepeats>[number]; late: boolean }[]>;

const WEEKDAY = '월화수목금토일';
type History = ReadonlyMap<string, { title: string; record: TuDayRecord }[]>;
export function PastDays({ store, tasks, today, overdue, openOverdue, history, memos, repeatDays, focus }: {
  store: TuStore; tasks: readonly TuTask[]; repeatDays?: RepeatDays;
  /** Wide screens (V12-D2): a past day picked on the calendar; the view opens there (or at the nearest earlier day). */
  focus?: { date: string; n: number } | null; today: string; overdue: number; openOverdue: () => void;
  history: History; memos: ReadonlyMap<string | null, readonly TuDayMemo[]>; percentOn: (id: string, day: string) => number | null;
}) {
  const [pages, setPages] = useState(1);
  const actions = useTaskActions();
  const traces = useMemo(() => {
    const days: string[] = [];
    for (const [day, entries] of history) if (day < today && entries.some(e => !e.record.deleted_at)) days.push(day);
    for (const [day, list] of memos) if (day && day < today && list.some(m => !m.deleted_at && m.body.trim())) days.push(day);
    for (const day of repeatDays?.keys() ?? []) days.push(day);
    return days;
  }, [history, memos, today, repeatDays]);
  const { days, more } = pastPage(tasks, today, pages, undefined, traces, focus?.date);
  useLayoutEffect(() => {
    if (!focus) return;
    const at = days.find(d => d.date <= focus.date);
    const el = at && document.querySelector<HTMLElement>('[data-tu-scroll="past"] [data-tu-past-day="' + at.date + '"]');
    el?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);
  const md = (d: string) => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일';
  return <div className={v4.pastView} data-tu-scroll="past">
    {overdue > 0 && <button type="button" className={v4.pastOd} onClick={openOverdue}><span>밀린 일 {overdue}개 처리하기</span><span aria-hidden="true">›</span></button>}
    {/* V12-3: what can be done here, in one line. */}
    <p className={v4.phint} data-v4-past-hint="">지난 날에서도 글자를 고치고, 끝냄을 표시하고, 빠뜨린 일을 덧붙여 쓸 수 있습니다. 날짜를 바꾸는 일은 밀린 일에서 합니다.
      <button type="button" onClick={openOverdue}>밀린 일 열기 ›</button></p>
    {!days.length && <p className={v4.pastNone}>지난 날에 적힌 할 일이 없습니다.</p>}
    {days.map((day, i) => <section key={day.date} className={v4.pastDay} aria-label={md(day.date)} data-tu-past-day={day.date}>
      {i > 0 && <div className={v4.dv} aria-hidden="true"/>}
      <h2 className={v4.pastHead}><span className={v4.dn}>{Number(day.date.slice(8))}</span>
        <span className={v4.wd} data-wd={weekday(day.date)}>{WEEKDAY[weekday(day.date) - 1]}</span>
        {day.date === addDays(today, -1) && <span className={v4.tag + ' ' + v4.soft}>어제</span>}
        {day.date.slice(0, 7) !== today.slice(0, 7) && <span className={v4.rg}>{Number(day.date.slice(5, 7))}월</span>}
        <span className={v4.meta}>{day.tasks.length ? pastDayMeta(day) : ''}</span></h2>
      {/* V12-3/7: the same lines as today (edit in place, tick done); its write line creates a task done on this day. */}
      <div className={v4.section + ' ' + v4.pastLines} data-tu-place="" data-tu-unit="day" data-tu-date={day.date} data-tu-folder-id="" data-tu-parent-id="">
        <TuLineList store={store} ids={day.tasks.map(row => row.id)} place={{ do_unit: 'day', do_date: day.date, folder_id: null, parent_id: null }}
          showBlank createDone={day.date} onMenu={actions.openMenu} /></div>
      {(repeatDays?.get(day.date) ?? []).map(({ row, late }) => <div key={row.repeat.id + '|' + row.day} className={v4.pastRepeat}>
        <RepeatOccurrenceRow store={store} repeat={row.repeat} day={row.day} occurrence={row.occurrence} today={today} projected={row} past late={late} /></div>)}
      {(memos.get(day.date) ?? []).filter(m => !m.deleted_at && m.body.trim()).map(m =>
        <p key={m.id} className={v4.pastMemo} data-tu-past-memo={m.id}><span>메모</span>{m.body}</p>)}
      {history.get(day.date) && <div className={v4.pastTrace}><DayHistory entries={history.get(day.date)!} today={today} day={day.date}/></div>}
    </section>)}
    {more && <button type="button" className={v4.loadMore} onClick={() => setPages(pages + 1)}>{md(more)} 이전 더 보기</button>}
  </div>;
}
