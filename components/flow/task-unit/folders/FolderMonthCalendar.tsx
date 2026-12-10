'use client';
// 폴더를 연 화면 v1 · PC (FOLDER-SCREEN-v1 4): the right column is a month calendar showing only this folder's tasks, each
// with the folder's colour bar. ‹ › change the month; a task opens 자세히. Loaded with the opened folder screen (v4-parts).
import { useMemo, useState } from 'react';
import { monthGrid } from '../../../../lib/flow/task-unit/compute/folder-screen';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { folderColors } from './FolderIcon';
import { V14_UI } from '../v14-flag';
import { EventCalendar } from '../line/EventMark';
import { isTaskMilestone } from '../v14-view';
import v14s from '../v14-ui.module.css';
import s from './FolderJourney.module.css';

export function FolderMonthCalendar({ tasks, today, color, openTask }: {
  tasks: readonly TuTask[];
  today: string;
  color: string | null;
  openTask: (id: string) => void;
}) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const grid = useMemo(() => monthGrid(month, tasks), [month, tasks]);
  const tint = folderColors[color ?? 'indigo']?.[1] ?? folderColors.indigo[1];
  const shift = (n: number) => {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(d.toISOString().slice(0, 7));
  };
  return (
    <div className={s.mcalWrap} data-journey-calendar={month}>
      <div className={s.mcalHead}>
        <b>{Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월 · 이 폴더 할 일만</b>
        <button type="button" aria-label="앞 달" onClick={() => shift(-1)}>‹</button>
        <button type="button" aria-label="다음 달" onClick={() => shift(1)}>›</button>
      </div>
      <div className={s.mcal} role="grid">
        {['월', '화', '수', '목', '금', '토', '일'].map(w => <div key={w} className={s.mcalW} role="columnheader">{w}</div>)}
        {grid.map(cell => (
          <div key={cell.date} role="gridcell" className={(cell.inMonth ? '' : s.mcalOut) + (cell.date === today ? ' ' + s.mcalToday : '')}
            data-journey-cal-day={cell.date}>
            <b>{Number(cell.date.slice(8))}</b>
            {cell.tasks.map(t => (
              V14_UI && isTaskMilestone(t) ? (
                <button type="button" key={t.id} className={v14s.calMsChip} data-v14-cal-milestone={t.id} onClick={() => openTask(t.id)}>
                  <EventCalendar size={12} /><small data-base-day-word="">기준</small>{t.title}
                </button>
              ) : (
                <button type="button" key={t.id} className={s.mcalTask + (t.status === 'done' ? ' ' + s.mcalDone : '')}
                  data-sub={t.parent_id ? '' : undefined}
                  style={{ '--fc': tint } as React.CSSProperties} onClick={() => openTask(t.id)}>
                  {t.parent_id ? '↳ ' + (t.title.trim() || '제목 없음') : t.title}
                </button>
              )
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
