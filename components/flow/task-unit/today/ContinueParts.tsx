'use client';
// 정리 v1 (preview accounts only, loaded inside the v4-parts chunk):
// - ContinueSheet: "다른 날 이어 하기" date picker sheet (moved out of TaskActions.tsx)
// - ContinuedTrace: "↪ 제목 · M/D(요일)에 이어서 · …" row on today (moved out of TuToday.tsx)
// - FolderViewSheet: the folder tab's [보기] sheet (moved out of FoldersView.tsx)
import { useRef, useState } from 'react';
import { addDays, localToday } from '../../../../lib/flow/task-unit/compute/dates';
import { continueDay, continueDays, continueOps, continuedCommand } from '../../../../lib/flow/task-unit/compute/continue-day';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuWhen } from '../../../../lib/flow/task-unit/model/types';
import { DateSheet, whenLabel } from '../line/DateSheet';
import { SheetHead, useSheetClose } from './SheetShell';
import sheet from './TuToday.module.css';
import v4 from './TuTodayV4.module.css';
export { ContinuedTrace } from './ContinuedTrace';

export function ContinueSheet({ store, id, note, close, run }: {
  store: TuStore; id: string; note: string | null; close: () => void;
  run: (make: () => TuOp[], success: string) => void;
}) {
  const [pick, setPick] = useState(false);
  const chosen = useRef(false);
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box);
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
    const ops = continueOps(current, when, localToday(), recorded, Date.now(), store.getTimeBlocks?.());
    continuedCommand.set(current.id, ops[0].opId);
    run(() => ops, note + ' 했어요. ' + (when.do_unit === 'day' && when.do_date ? continueDay(when.do_date) : whenLabel(when)) + '에 이어 해요.');
  }
  return <div className={sheet.overlay} data-v4-scrim="" onClick={close}><section ref={box} className={sheet.sheet + ' ' + v4.contSheet} role="dialog" aria-modal="true"
    aria-label="다른 날 이어 하기" data-v4-continue-sheet="" data-v4-sheet="box" onClick={e => e.stopPropagation()}><SheetHead title="다른 날 이어 하기" close={close} />
    <p>{row.title} · {note} 했어요. 이어 할 날을 고르세요.</p>
    {/* 정리 v1: 내일 · 모레 · 다음 주 월 · 날짜 고르기 (the date sheet). */}
    {!pick ? <div className={v4.contDays} role="group" aria-label="이어 할 날">{continueDays(today).map(d =>
      <button type="button" key={d.key} data-v4-continue-day={d.key} onClick={() => choose(d.when)}>{d.label}<small>{continueDay(d.when.do_date!)}</small></button>)}
      <button type="button" data-v4-continue-day="pick" onClick={() => setPick(true)}>날짜 고르기</button></div> :
    <DateSheet startTomorrow value={addDays(today, 1)} when={{ do_unit: 'day', do_date: addDays(today, 1), do_time: null }}
      chooseWhen={choose} />}
    </section></div>;
}

/** 정리 v1: the folder tab's [보기] sheet (정리하기 · 정렬 · 끝난 폴더 보기). 메뉴 2차 (G17, 12/11): it opens from the list's ⋯
 * as 보기·되돌리기, with '최근 변경 되돌리기' first as on 오늘 (the top bar's 되돌리기 button is gone). */
export function FolderViewSheet({ readOnly, sort, completed, hasCompleted, undoLabel = null, onUndo, onOrganize, onSort, onToggleCompleted, close }: {
  readOnly: boolean; sort: string; completed: boolean; hasCompleted: boolean;
  /** What the last change was ('' when it has no name); null: nothing to undo. */
  undoLabel?: string | null; onUndo?: () => void;
  onOrganize: () => void; onSort: (label: string) => void; onToggleCompleted: () => void; close: () => void;
}) {
  const canUndo = !readOnly && undoLabel !== null && !!onUndo;
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box);
  return <div className={sheet.overlay} data-v4-scrim="" onClick={close}><section ref={box} className={sheet.sheet + ' ' + v4.menu} role="dialog" aria-modal="true"
    aria-label="보기·되돌리기" data-v4-folder-view="" data-v4-sheet="menu" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title="보기·되돌리기" close={close} /></div>
    <div className={v4.ls}>
      {onUndo && <button type="button" disabled={!canUndo} data-v4-folder-undo="" onClick={onUndo}>최근 변경 되돌리기{undoLabel ? ' · ' + undoLabel : ''}
        {!canUndo && <span className={v4.sub}> 변경 없음</span>}</button>}
      <button type="button" disabled={readOnly} data-v4-organize="" onClick={onOrganize}>정리하기<span className={v4.sub}> 합치기 · 다른 폴더로 · 하위로</span></button>
      {['순서', '이름', '최근 고침'].map(label => <button type="button" key={label} aria-pressed={sort === label} onClick={() => onSort(label)}>정렬: {label}</button>)}
      {hasCompleted && <button type="button" aria-pressed={completed} onClick={onToggleCompleted}>끝난 폴더 보기</button>}
    </div></section></div>;
}
