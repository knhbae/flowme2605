// 저장 믿음 (12/1 평가 L1 P1): two devices changed the same task; each screen keeps its own value until one is chosen, and the
// line that shows it may be on another day on each device. The save-status sheet lists every open conflict by name so
// "다른 기기에서 고침 N" leads to the line's 두 기기에서 고침 window.
import type { TuConflict, TuFolder, TuTask } from '../model/types';

const FIELD: Record<TuConflict['grp'], string> = { title: '제목', memo: '메모', when: '날짜' };

export type ConflictItem = { id: string; name: string; field: string };

export function openConflictItems(conflicts: readonly TuConflict[], getTask: (id: string) => TuTask | undefined,
  folders: readonly TuFolder[]): ConflictItem[] {
  return conflicts.filter(c => !c.resolved_at).map(c => {
    const title = c.entity === 'task' ? getTask(c.entity_id)?.title : folders.find(f => f.id === c.entity_id)?.title;
    return { id: c.id, name: (title ?? '').trim() || (c.entity === 'task' ? '이름 없는 할 일' : '이름 없는 폴더'), field: FIELD[c.grp] ?? '값' };
  });
}

/** "“장보기”의 날짜" — what the 두 기기에서 고침 window is about. */
export function conflictHeading(item: Pick<ConflictItem, 'name' | 'field'>): string {
  return '“' + item.name + '”의 ' + item.field;
}
