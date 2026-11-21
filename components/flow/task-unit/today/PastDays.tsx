'use client';
// today-v4 preview: the past-days view. A record of earlier days, newest first; acting on late work happens in 밀린 일.
import { useRef, useState } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { addDays, weekday } from '../../../../lib/flow/task-unit/compute/dates';
import { overdueMoveOps } from '../../../../lib/flow/task-unit/compute/overdue';
import { pastDayMeta, pastPage } from '../../../../lib/flow/task-unit/compute/today-v4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { useFlows } from '../flows/FlowContext';
import v4 from './TuTodayV4.module.css';

const WEEKDAY = '월화수목금토일';
export function PastDays({ store, tasks, today, overdue, openOverdue }: {
  store: TuStore; tasks: readonly TuTask[]; today: string; overdue: number; openOverdue: () => void;
}) {
  const flows = useFlows();
  const [pages, setPages] = useState(1), [notice, setNotice] = useState('');
  const lock = useRef(false);
  const { days, more } = pastPage(tasks, today, pages);
  // The same move as 밀린 일 → 오늘로 (keeps the time, records the late day).
  async function toToday(row: TuTask) {
    if (lock.current || store.readOnly) return;
    const current = store.getTask(row.id);
    if (!current || current.deleted_at || current.status !== 'open') return;
    const when = { do_unit: 'day' as const, do_date: today, do_time: current.do_time };
    if (flows?.move(current, when)) return;
    lock.current = true; setNotice('');
    try { await store.commitOps(checkCommand(overdueMoveOps(current, when, today))); setNotice('오늘로 옮겼습니다.'); }
    catch (error) { setNotice(error instanceof RangeError ? error.message : '옮기지 못했습니다. 다시 시도해 주세요.'); }
    finally { lock.current = false; }
  }
  const md = (d: string) => Number(d.slice(5, 7)) + '월 ' + Number(d.slice(8)) + '일';
  return <div className={v4.pastView} data-tu-scroll="past">
    {overdue > 0 && <button type="button" className={v4.pastOd} onClick={openOverdue}><span>밀린 일 <b>{overdue}</b>개 처리하기</span><span aria-hidden="true">›</span></button>}
    {!days.length && <p className={v4.pastNone}>지난 날에 적힌 할 일이 없습니다.</p>}
    {days.map(day => <section key={day.date} className={v4.pastDay} aria-label={md(day.date)}>
      <h2 className={v4.dh + ' ' + v4.pastHead}><span className={v4.dn}>{Number(day.date.slice(8))}</span>
        <span className={v4.wd} data-wd={weekday(day.date)}>{WEEKDAY[weekday(day.date) - 1]}</span>
        {day.date === addDays(today, -1) && <span className={v4.tag}>어제</span>}
        {day.date.slice(0, 7) !== today.slice(0, 7) && <span className={v4.rg}>{Number(day.date.slice(5, 7))}월</span>}
        <span className={v4.meta}>{pastDayMeta(day)}</span></h2>
      {day.tasks.map(row => <div key={row.id} className={v4.pastRow} data-status={row.status} data-tu-past-line={row.id}>
        <span className={v4.pastMark} aria-hidden="true">{row.status === 'done' ? '✓' : ''}</span>
        <span className={v4.pastTitle}>{row.title || '(제목 없음)'}{row.status === 'done' && <span className={v4.sr}> (끝냄)</span>}</span>
        {row.status === 'skipped' && <span className={v4.pastSkip}>안 함</span>}
        {row.status === 'open' && <button type="button" disabled={store.readOnly} aria-label={row.title + ' 오늘로'} onClick={() => void toToday(row)}>오늘로</button>}
      </div>)}
    </section>)}
    {more && <button type="button" className={v4.loadMore} onClick={() => setPages(pages + 1)}>{md(more)} 이전 더 보기</button>}
    {notice && <p role="status" className={v4.pastNotice}>{notice}</p>}
  </div>;
}
