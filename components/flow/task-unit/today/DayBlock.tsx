import type { TuDayBlock, TuTaskLine } from '../../../../lib/flow/task-unit/compute/today-window';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuConflict } from '../../../../lib/flow/task-unit/model/types';
import { TuLineList, type LineGroup } from '../line/TuLineList';
import { dayLabel } from '../line/DateSheet';
import styles from './TuToday.module.css';

type Props = {
  block: TuDayBlock; today: string; store: TuStore; menu: (id:string) => void; childOf: string | null; memoId: string | null;
  onMemoClose: (id:string) => void; editing: (id:string|null, group:LineGroup) => void;
  heldIds: ReadonlySet<string>; conflicts: ReadonlyMap<string,TuConflict[]>; showHeld: () => void; choose: (id:string) => void;
};
export function DayBlock({block, today, store, menu, childOf, memoId, onMemoClose, editing, heldIds,
  conflicts, showHeld, choose}: Props) {
  const {date} = block;
  const common = {store, onMenu:menu, memoTaskId:memoId, onMemoClose};
  function notice(id: string) {
    const issues = conflicts.get(id);
    if (!heldIds.has(id) && !issues?.length) return null;
    return <div className={styles.issues}>
      {heldIds.has(id) && <button type="button" className={styles.failed} onClick={showHeld}>저장 못 함</button>}
      {issues?.map(c => <button type="button" key={c.id} onClick={() => choose(c.id)}>두 기기에서 고침</button>)}
    </div>;
  }
  function group(lines: TuTaskLine[], folderId: string|null, beforeBlank?: React.ReactNode) {
    const place = {do_date:date, folder_id:folderId, parent_id:null};
    const roots: string[] = [];
    const children = new Map<string,string[]>();
    for (const {task,depth} of lines) {
      if (!depth) roots.push(task.id);
      else if (depth === 1 && task.parent_id) {
        const siblings = children.get(task.parent_id);
        if (siblings) siblings.push(task.id); else children.set(task.parent_id,[task.id]);
      }
    }
    return <TuLineList {...common} ids={roots} place={place} showBlank={folderId === null}
      beforeBlank={beforeBlank} onEditing={id => editing(id, place)} renderAfter={id => {
        const childIds = children.get(id) ?? [];
        const adding = childOf === id;
        const childPlace = {...place, parent_id:id};
        return <>{notice(id)}
          {(childIds.length > 0 || adding) && <div className={styles.children}>
            <TuLineList {...common} ids={childIds} place={childPlace} showBlank={adding} focusBlank={adding}
              onEditing={childId => editing(childId, childPlace)} renderAfter={notice} />
          </div>}
        </>;
      }} />;
  }
  const groups = block.folders.map(({folder,lines}) => <section key={folder.id} className={styles.folder} data-tu-folder={folder.id}>
    <h3>{folder.title}</h3>{group(lines, folder.id)}
  </section>);
  const dayName = date ? dayLabel(date) + ' ' + '일월화수목금토'[new Date(date+'T12:00:00Z').getUTCDay()] + '요일' : '날짜 없음';
  return <section className={styles.day} data-tu-day={date ?? 'none'} aria-label={dayName}>
    <h2 aria-current={date === today ? 'date' : undefined}>{date === today ? '오늘 · ' : ''}{dayName}</h2>
    {group(block.unfiled, null, groups)}
  </section>;
}
