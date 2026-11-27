'use client';
// today-v4 (V11-3) / 정리 v1: "↪ 제목 · 11/25(수)에 이어서 · 120/300쪽까지" row on today.
import { useRef } from 'react';
import { ORGANIZE_UNDO_KEPT_OTHER } from '../../../../lib/flow/task-unit/actions/organize';
import { continueDay, continuedCommand, traceNote } from '../../../../lib/flow/task-unit/compute/continue-day';
import { todayPeriodLabel, type PeriodUnit } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord } from '../../../../lib/flow/task-unit/model/types';
import { snack } from './preview-context';
import v4 from './TuTodayV4.module.css';

export function ContinuedTrace({ store, entries, go, today }: {
  store: TuStore; entries?: readonly { title: string; record: TuDayRecord }[]; go: (day: string) => void; today: string;
}) {
  const undoing = useRef(new Set<string>());
  const rows = (entries ?? []).filter(e => !e.record.deleted_at && !!e.record.moved_to && !!e.record.moved_unit && e.record.moved_unit !== 'none')
    .map(e => ({ ...e, text: traceNote(e.record, store.getDayRecords(e.record.task_id), store.getTask(e.record.task_id)) })).filter(e => !!e.text);
  const where = (r: TuDayRecord) => r.moved_unit === 'day' ? continueDay(r.moved_to!) : todayPeriodLabel(r.moved_unit as PeriodUnit, r.moved_to!, today, true);
  if (!rows.length) return null;
  return <div className={v4.cont}>{rows.map(e => {
    const id = e.record.task_id, first = continuedCommand.get(id);
    const back = first && store.canUndoCommand({ firstOpId: first }) ? () => {
      if (undoing.current.has(id)) return;
      undoing.current.add(id);
      continuedCommand.drop(id);
      void (async () => {
        await (store as Partial<{ flush(): Promise<void> }>).flush?.call(store).catch(() => {});
        const cur = store.getTask(id);
        if (cur && cur.groups.when && cur.groups.when.d !== store.deviceId) {
          snack({ text: ORGANIZE_UNDO_KEPT_OTHER });
          return;
        }
        const beforeNotice = store.getSyncNotice?.()?.id;
        try {
          await store.undo({ firstOpId: first });
        } catch {
          snack({ text: '되돌리지 못했어요' });
          return;
        }
        await (store as Partial<{ flush(): Promise<void> }>).flush?.call(store).catch(() => {});
        const afterNotice = store.getSyncNotice?.();
        if (afterNotice && afterNotice.id !== beforeNotice && afterNotice.kind === 'kept-other' && afterNotice.taskId === id) {
          snack({ text: ORGANIZE_UNDO_KEPT_OTHER });
        }
      })().finally(() => { undoing.current.delete(id); });
    } : null;
    return <div key={id} className={v4.contRow} data-v4-continued={id}>
      <span className={v4.contMark} aria-hidden="true">↪</span><span className={v4.contT}>{e.title} · {where(e.record)}에 이어서</span><span className={v4.contP}>{e.text}</span>
      {back ? <button type="button" data-v4-continued-undo="" onClick={back}>되돌리기</button> : <button type="button" onClick={() => go(e.record.moved_to!)}>보기 ›</button>}</div>;
  })}</div>;
}
