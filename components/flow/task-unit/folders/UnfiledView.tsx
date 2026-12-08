'use client';
// 폴더 없음 화면 (12/8, mockup today-folder-head-v2 ③): the tasks in no folder, 밀린 일 (the today screen's rule) above
// 오늘, then 다가오는 일 by date and 날짜 없는 일. Each block is the workspace's own render (the same lines: check, ⋯, 자세히);
// the header's 고르기 picks lines for the 고르기 bar's '폴더' (moving them into a folder, 되돌리기 as anywhere).
// Preview accounts only, in the v4-parts chunk.
import { useMemo, useSyncExternalStore } from 'react';
import type { TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTimeBlock } from '../../../../lib/flow/task-unit/model/time-blocks';
import type { RenderBlock } from '../today/DayBlock';
import styles from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { planUnfiled, unfiledPartLabel } from './unfiled-plan';

const NO_BLOCKS: readonly TuTimeBlock[] = [];
const SECTIONS = [['late', '밀린 일'], ['today', '오늘'], ['upcoming', '다가오는 일'], ['none', '날짜 없는 일']] as const;

export function UnfiledView({ store, blocks, today, render }: { store: TuStore; blocks: TaskBlocks; today: string; render: RenderBlock }) {
  const readBlocks = () => store.getTimeBlocks?.() ?? NO_BLOCKS;
  const timeBlocks = useSyncExternalStore(store.subscribe, readBlocks, readBlocks);
  const plan = useMemo(() => planUnfiled(blocks, today, timeBlocks), [blocks, today, timeBlocks]);
  const shown = SECTIONS.filter(([key]) => plan[key].parts.length > 0);
  return (
    <section className={styles.folderDetail + ' ' + v4.fpage + ' ' + v4.ufPage} data-tu-pane="" aria-label="폴더 없음" data-v4-unfiled-page="">
      <h1 className={v4.ufTitle}>폴더 없음</h1>
      {plan.count > 0 && <p className={v4.ufSub}>{'폴더에 넣지 않은 일 ' + plan.count + '개'}</p>}
      {shown.length === 0 && <p className={v4.ufEmpty} data-v4-unfiled-empty="">폴더에 넣지 않은 일이 없습니다.</p>}
      {shown.map(([key, title], i) => (
        <div key={key} data-v4-unfiled-group={key}>
          <h2 className={v4.s1 + (i === 0 ? ' ' + v4.ufFirst : '')} data-v4-unfiled-section={key}>
            {title + ' '}{plan[key].open > 0 && <span className={v4.n}>{plan[key].open}</span>}
          </h2>
          {plan[key].parts.map(part => {
            const label = unfiledPartLabel(part.block, today);
            const unit = part.block.unit ?? 'day';
            return (
              <div key={part.key} data-v4-unfiled-part={part.key}>
                {label && <p className={v4.ufDate} data-v4-unfiled-date={part.key}>{label}</p>}
                {render(part.block, {
                  folderId: null, showBlank: false, subRows: false,
                  v4: { head: null, hideHead: true, headClass: v4.dh, onHead: () => {}, foldDone: unit === 'day', foldClass: v4.donef, sectionClass: v4.section },
                })}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
