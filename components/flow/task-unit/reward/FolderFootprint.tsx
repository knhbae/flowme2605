'use client';
// 보상 장치 v1 (2026-12-05): 폴더 상단 정체성 발자국 (누적 일수 + 최근 4주 28일 점 격자).
// 목업: reward-mockup-v1.html ⑧, ⑪. 연속 일수 초기화 없음 · 쉬어도 줄지 않음.
import { useMemo } from 'react';
import { computeFolderFootprint } from '../../../../lib/flow/task-unit/compute/reward';
import type { TuFolder, TuOccurrence, TuRepeat, TuTask } from '../../../../lib/flow/task-unit/model/types';
import rw from './Reward.module.css';

export function FolderFootprintBox({
  folder,
  tasks,
  repeats,
  occurrences,
  today,
}: {
  folder: Pick<TuFolder, 'id' | 'title'>;
  tasks: readonly TuTask[];
  repeats: readonly TuRepeat[];
  occurrences: readonly TuOccurrence[];
  today: string;
}) {
  const summary = useMemo(
    () => computeFolderFootprint({ folderId: folder.id, tasks, repeats, occurrences, today }),
    [folder.id, tasks, repeats, occurrences, today],
  );

  if (!summary.totalDays) return null;
  return (
    <section
      className={rw.scope + ' ' + rw.fpBox}
      aria-label={`${folder.title} 발자국`}
      data-reward-footprint={folder.id}
      data-reward-total-days={summary.totalDays}
    >
      <div className={rw.fpTop}>
        <div className={rw.fpHead}>
          <span className={rw.fpNum + (summary.totalDays === 0 ? ' ' + rw.fpNumEmpty : '')} data-reward-fp-num="">
            {summary.totalDays}일
          </span>
          <span className={rw.fpSub} data-reward-fp-sub="">
            {summary.headlineSub}
          </span>
        </div>
        {summary.sinceLabel && (
          <span className={rw.fpSince} data-reward-fp-since="">
            {summary.sinceLabel}
          </span>
        )}
      </div>
      <div className={rw.fpGrid} role="img" aria-label={`최근 4주 중 ${summary.recent28Count}일 발자국`} data-reward-fp-grid="">
        {summary.recent28.map(dot => (
          <span key={dot.date} className={rw.fpCell}>
            <span
              className={
                rw.fpDot +
                (dot.active ? ' ' + rw.fpDotOn : '') +
                (dot.isToday ? ' ' + rw.fpDotToday : '')
              }
              data-reward-fp-dot={dot.date}
              data-active={dot.active ? '1' : undefined}
              data-today={dot.isToday ? '1' : undefined}
              title={dot.date}
            />
          </span>
        ))}
      </div>
      <div className={rw.fpLegend}>
        <span>최근 4주 · 쉬어도 줄지 않아요</span>
        <span data-reward-fp-legend-right="">{summary.legendRight}</span>
      </div>
    </section>
  );
}
