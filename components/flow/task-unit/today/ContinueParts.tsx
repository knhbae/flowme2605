'use client';
// 정리 v1 (preview accounts only, loaded inside the v4-parts chunk):
// - ContinueSheet: "다른 날 이어 하기" date picker sheet (moved out of TaskActions.tsx)
// - ContinuedTrace: "↪ 제목 · M/D(요일)에 이어서 · …" row on today (moved out of TuToday.tsx)
// - FolderViewSheet: the folder tab's [보기] sheet (moved out of FoldersView.tsx)
import { useRef, useState } from 'react';
import { ORGANIZE_UNDO_KEPT_OTHER } from '../../../../lib/flow/task-unit/actions/organize';
import { addDays, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { continueDay, continueDays, continueOps, continuedCommand, traceNote } from '../../../../lib/flow/task-unit/compute/continue-day';
import { todayPeriodLabel, type PeriodUnit } from '../../../../lib/flow/task-unit/compute/workspace';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuDayRecord, TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet, whenLabel } from '../line/DateSheet';
import { snack } from './preview-context';
import sheet from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';

export function ContinueSheet({ store, id, note, close, run }: {
  store: TuStore; id: string; note: string | null; close: () => void;
  run: (make: () => TuOp[], success: string) => void;
}) {
  const [pick, setPick] = useState(false);
  const chosen = useRef(false);
  const row = store.getTask(id);
  if (!row) return null;
  const today = localToday();
  function choose(when: TuWhen) {
    if (chosen.current) return;
    chosen.current = true;
    const current = store.getTask(id);
    close();
    if (!current || !note) return;
    const recorded = store.getDayRecords(id).find(r => !r.deleted_at && r.day === current.do_date)?.percent ?? null;
    const ops = continueOps(current, when, localToday(), recorded);
    continuedCommand.set(current.id, ops[0].opId);
    run(() => ops, note + ' 했어요. ' + (when.do_unit === 'day' && when.do_date ? continueDay(when.do_date) : whenLabel(when)) + '에 이어 해요.');
  }
  return <div className={sheet.overlay} onClick={close}><section className={sheet.sheet + ' ' + v4.contSheet} role="dialog" aria-modal="true"
    aria-label="다른 날 이어 하기" data-v4-continue-sheet="" onClick={e => e.stopPropagation()}><h2>다른 날 이어 하기</h2>
    <p>{row.title} · {note} 했어요. 이어 할 날을 고르세요.</p>
    {/* 정리 v1: 내일 · 모레 · 다음 주 월 · 날짜 고르기 (the date sheet). */}
    {!pick ? <div className={v4.contDays} role="group" aria-label="이어 할 날">{continueDays(today).map(d =>
      <button type="button" key={d.key} data-v4-continue-day={d.key} onClick={() => choose(d.when)}>{d.label}<small>{continueDay(d.when.do_date!)}</small></button>)}
      <button type="button" data-v4-continue-day="pick" onClick={() => setPick(true)}>날짜 고르기</button></div> :
    <DateSheet startTomorrow value={addDays(today, 1)} when={{ do_unit: 'day', do_date: addDays(today, 1), do_time: null }}
      chooseWhen={choose} />}
    <button type="button" onClick={close}>닫기</button></section></div>;
}

/** today-v4 (V11-3) / 정리 v1: "↪ 제목 · 11/25(수)에 이어서 · 120/300쪽까지" with 되돌리기 while this device can still undo it. */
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

/** 정리 v1: the folder tab's [보기] sheet (정리하기 · 정렬 · 끝난 폴더 보기). */
export function FolderViewSheet({ readOnly, sort, completed, hasCompleted, onOrganize, onSort, onToggleCompleted, close }: {
  readOnly: boolean; sort: string; completed: boolean; hasCompleted: boolean;
  onOrganize: () => void; onSort: (label: string) => void; onToggleCompleted: () => void; close: () => void;
}) {
  return <div className={sheet.overlay} onClick={close}><section className={sheet.sheet + ' ' + v4.menu} role="dialog" aria-modal="true"
    aria-label="폴더 보기" data-v4-folder-view="" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><h2>폴더 보기</h2><button type="button" onClick={close}>닫기</button></div>
    <div className={v4.ls}>
      <button type="button" disabled={readOnly} data-v4-organize="" onClick={onOrganize}>정리하기<span className={v4.sub}> 합치기 · 다른 폴더로 · 하위로</span></button>
      {['순서', '이름', '최근 고침'].map(label => <button type="button" key={label} aria-pressed={sort === label} onClick={() => onSort(label)}>정렬: {label}</button>)}
      {hasCompleted && <button type="button" aria-pressed={completed} onClick={onToggleCompleted}>끝난 폴더 보기</button>}
    </div></section></div>;
}
