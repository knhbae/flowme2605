// 고르기 [지우기] with 일정 under the chosen tasks (Codex 5차 FIX 2): the selection at the press is frozen and handed to the
// 지우기 창, which reads only that. The 창 loads on first use, so the selection may change meanwhile; then it does not open.
import type { TuTask } from '../model/types';
import { subEventRoots } from './commands';

export type DeleteAsk = { ids: readonly string[]; events: number };

/** The chosen tasks at the press and how many 일정 sit under them (the topmost ones). */
export function freezeDeleteAsk(tasks: readonly TuTask[], ids: readonly string[]): DeleteAsk {
  return { ids: [...ids], events: subEventRoots(tasks, ids).length };
}

/** Still the selection the press was on (same tasks, same order). */
export const sameSelection = (ask: DeleteAsk, ids: readonly string[]) =>
  ask.ids.length === ids.length && ask.ids.every((id, i) => id === ids[i]);
