import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import styles from './TuToday.module.css';
export type MenuAction = 'move' | 'child' | 'memo' | 'delete';
export function LineMenu({task, choose, close}: {task: TuTask; choose: (action: MenuAction) => void; close: () => void}) {
  return <div className={styles.overlay} onClick={close}>
    <section className={styles.sheet} role="dialog" aria-label="할 일 메뉴" onClick={event => event.stopPropagation()}>
      <h2>{task.title}</h2>
      {!task.parent_id && <button type="button" onClick={() => choose('move')}>옮기기</button>}
      {!task.parent_id && <button type="button" onClick={() => choose('child')}>하위 할 일 추가</button>}
      <button type="button" onClick={() => choose('memo')}>{task.memo ? '메모 고치기' : '메모 추가'}</button>
      <button type="button" onClick={() => choose('delete')}>지우기</button>
      <button type="button" onClick={close}>닫기</button>
    </section>
  </div>;
}
