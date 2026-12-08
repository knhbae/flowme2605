'use client';
// 폴더 없음 화면 (12/8, mockup today-folder-head-v2 ③): the top-level tasks in no folder, 밀린 일 (the today screen's own set,
// from its useOverdue) above 오늘, then 다가오는 일 by date and 날짜 없는 일. Each block is the workspace's own render (the
// same lines: check, ⋯, 자세히); 끝낸 일 as on the today screen (today's own fold; elsewhere a moment in place, then hidden).
// The header's 고르기 picks lines for the 고르기 bar's '폴더' (moving them into a folder, 되돌리기 as anywhere).
// Preview accounts only, in the v4-parts chunk.
import { useMemo } from 'react';
import type { TaskBlocks } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { useOverdue } from '../daily/overdue-core';
import type { RenderBlock } from '../today/DayBlock';
import styles from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { V14_UI } from '../v14-flag';
import { planUnfiled, unfiledPartLabel } from './unfiled-plan';
import uf from './UnfiledView.module.css';

const SECTIONS = [['late', '밀린 일'], ['today', '오늘'], ['upcoming', '다가오는 일'], ['none', '날짜 없는 일']] as const;

export function UnfiledView({ store, blocks, today, render }: { store: TuStore; blocks: TaskBlocks; today: string; render: RenderBlock }) {
  // QA P2 (12/8): the today screen's 밀린 일 as it is (TuToday: useOverdue(store,today,paused,V14_UI && preview); this page
  // is preview-only, and a paused Flow folder holds no task in no folder).
  const overdue = useOverdue(store, today, undefined, V14_UI);
  const late = useMemo(() => new Set([...overdue.items, ...overdue.older].filter(item => item.kind === 'task').map(item => item.id)), [overdue]);
  const plan = useMemo(() => planUnfiled(blocks, today, late), [blocks, today, late]);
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
            // Today's own lines: the today screen's '끝낸 일' fold (the same kept open/closed state), last in 오늘; under
            // carried days they get their date head too.
            const own = key === 'today' && !part.carried;
            const label = unfiledPartLabel(part.block, today, own && plan.today.parts.length > 1);
            return (
              <div key={part.key} data-v4-unfiled-part={part.key} className={part.carried ? uf.carried : undefined}
                data-v4-unfiled-carried={part.carried ? '' : undefined}>
                {label && <p className={v4.ufDate} data-v4-unfiled-date={part.key}>{label}</p>}
                {render(part.block, {
                  folderId: null, showBlank: false, subRows: false,
                  v4: { head: null, hideHead: true, headClass: v4.dh, onHead: () => {}, foldDone: true, todayFoldDone: own, hideDone: !own,
                    foldClass: v4.donef, sectionClass: v4.section },
                })}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
