'use client';
// 날짜 미정 일정 보관 규칙 10: the words of a refused series save, in the lazy v4 parts (G-02; r3 rule 9). TuToday shows them
// in its save notice once the part is in.
import { eulReul, euroRo, slashDay } from '../../../../lib/flow/task-unit/compute/today-d4';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';

/**
 * "다른 기기에서 '시험 날'을 12/15로 정했어요." (that save was held whole); stale: an older build's 이정표 date save named no
 * series (Codex r1 FIX 19), so it is set again by hand; deleted (r5b): a delete of a folder or 이정표 a live rule points at.
 */
export function SeriesNotice({ store, taskId, stale, deleted }: { store: Pick<TuStore, 'getTask'>; taskId: string; stale?: boolean; deleted?: boolean }) {
  if (deleted) return <>날짜 규칙이 있어서 지우지 못했어요. 규칙을 먼저 끈 뒤 지워 주세요.</>;
  const t = store.getTask(taskId);
  if (stale) return <>{t ? `'${t.title}' 날짜를 저장하지 못했어요. 다시 정해 주세요.` : '날짜를 저장하지 못했어요. 다시 정해 주세요.'}</>;
  if (!t) return <>다른 기기에서 먼저 바꾼 날짜를 남겼어요.</>;
  return <>{t.do_unit !== 'none' && t.do_date ? `다른 기기에서 '${t.title}'${eulReul(t.title)} ${slashDay(t.do_date)}${euroRo(t.do_date)} 정했어요.`
    : `다른 기기에서 '${t.title}'의 날짜를 먼저 바꿨어요.`}</>;
}
