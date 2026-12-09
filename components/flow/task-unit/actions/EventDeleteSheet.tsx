'use client';
// 일정 줄 2a (Codex FIX 10): 지우기 on a task with 일정 under it asks first — "‘이사 준비’를 지울까요? 아래 일정 2개는 어떻게 할까요?"
// with [모두 지우기] [일정은 남기기] (the default, focused). Both are one command with one 되돌리기 (commands.ts deleteKeepingEvents).
// The same shell as FolderConvertSheet; loaded with the preview parts (move-v2-drag's kit).
import { useEffect, useRef } from 'react';
import { subEventRoots } from '../../../../lib/flow/task-unit/actions/commands';
import { deleteWithSubsText, liveSubCount } from '../../../../lib/flow/task-unit/actions/parent-done';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import sheet from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import u from './UnderSheet.module.css';
// Codex 4차 FIX 5 (G-02): the keep command comes with the sheet, both loaded when it first opens.
export { deleteKeepingEvents } from '../../../../lib/flow/task-unit/actions/event-delete';

type Rows = Pick<TuStore, 'getTask' | 'getTasks'>;
/** The notice after [일정은 남기기]: the kept 일정 take their own 하위 along, so neither is counted as gone. */
export function keptDeleteText(store: Rows, id: string): string {
  const tasks = store.getTasks(), row = store.getTask(id), roots = subEventRoots(tasks, id);
  if (!row) return '지웠습니다.';
  const gone = liveSubCount(tasks, id) - roots.reduce((n, e) => n + 1 + liveSubCount(tasks, e.id), 0);
  return (deleteWithSubsText(row.title, gone) ?? '지웠습니다.') + ' · 일정 ' + roots.length + '개는 남겼어요';
}

/** TaskActions' 지우기 ask for one task: nothing once the task or the 일정 under it are gone. */
export function EventDeleteHost({ store, id, keep, all, close }: { store: Rows; id: string; keep: () => void; all: () => void; close: () => void }) {
  const row = store.getTask(id), events = row && !row.deleted_at ? subEventRoots(store.getTasks(), id).length : 0;
  return events ? <EventDeleteSheet title={row!.title} events={events} close={close} escape keep={keep} all={all} /> : null;
}

export function EventDeleteSheet({ title, count = 1, events, keep, all, close, escape = false }: {
  title: string;
  /** How many tasks go (고르기 지우기: 'N개 지우기'). */
  count?: number;
  /** How many 일정 sit under the task (the topmost ones). */
  events: number;
  keep: () => void;
  all: () => void;
  close: () => void;
  escape?: boolean;
}) {
  const box = useRef<HTMLElement>(null), keepButton = useRef<HTMLButtonElement>(null);
  useSheetClose(close, box, { escape });
  useEffect(() => { keepButton.current?.focus(); }, []);
  const name = count > 1 ? '' : title.trim() || '제목 없음', head = count > 1 ? count + '개 지우기' : '‘' + name + '’ 지우기';
  return <div className={sheet.overlay} onClick={close}><section ref={box} className={sheet.sheet + ' ' + v4.menu + ' ' + u.sheet} role="dialog" aria-modal="true"
    aria-label={head} data-v4-sheet="menu" data-v4-event-delete="" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={head} close={close} /></div>
    <p className={u.lead}>아래에 일정 {events}개가 있어요. 일정은 남겨 둘 수 있어요.</p>
    <div className={u.foot}>
      <div className={u.pair}>
        <button type="button" className={u.secondary} data-v4-event-delete-all="" onClick={all}>모두 지우기</button>
        <button ref={keepButton} type="button" className={u.primary} data-v4-event-delete-keep="" onClick={keep}>일정은 남기기</button>
      </div>
    </div>
  </section></div>;
}
