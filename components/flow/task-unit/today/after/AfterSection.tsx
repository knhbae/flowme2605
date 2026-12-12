'use client';
// 이어진 일 (DETAIL-MOVE-v1.md 7행, 사용자 승인) in 자세히, with the detail rows' look (TaskDetail's head · dsec · drow).
// 다음 할 일 v1 (12/5, mockup next-task-link-v1 ⑧): the same words as the list tails, [끊기] on every row, and
// '→ 끝난 뒤 할 일 잇기' (다음 묶음 A①: the ⋯ menu's name; was '다음 할 일 넣기') for an open task as well as a done one:
//   이어진 일
//   ← 이전: 서류 출력                    [끊기]
//   → 다음: 제출하기 · 12/8                   [끊기]
//   [→ 끝난 뒤 할 일 잇기] [앞 할 일 고르기]
// `after` is stored on this task; the followers are found from the others (followersOf). Lazy: TaskDetail's chunk.
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { hasAfterContent, recentDoneCandidates } from '../../../../../lib/flow/task-unit/actions/next-task';
import { taskAfterOp } from '../../../../../lib/flow/task-unit/actions/after-commands';
import { afterNextWhen } from '../../../../../lib/flow/task-unit/compute/after-tail';
import { isImeComposing } from '../../../../../lib/flow/task-unit/compute/line-input';
import { AFTER_WRITE, followersOf, readAfter } from '../../../../../lib/flow/task-unit/model/task-after';
import type { TuOp } from '../../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../../lib/flow/task-unit/model/types';
import { snack } from '../preview-context';
import v4 from '../TuTodayV4.module.css';
import dd from '../TaskDetail.module.css';
import a from './After.module.css';
import { openNextTask } from './next-task-event';

export const AFTER_SAVE_FAILED = '저장하지 못했습니다. 다시 시도해 주세요.';
const titleOf = (t: { title: string }) => t.title.trim() || '할 일';
const shortDay = (d: string | null, today: string) => !d ? '' : d === today ? '오늘' : Number(d.slice(5, 7)) + '/' + Number(d.slice(8));

/** The section has something to show (an `after`, a follower, or a done task that can get a next one); otherwise 자세히 shows
 * the '+ 이어진 일' chip. `writeAfter` (default AFTER_WRITE): a done task counts only while new links can be written. */
export function afterShown(task: TuTask, tasks: readonly TuTask[], writeAfter = AFTER_WRITE): boolean {
  return hasAfterContent(task, tasks, writeAfter);
}

function AfterIcon({ back }: { back?: boolean }) {
  return <svg className={a.icon} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-v4-dicon={back ? 'after-back' : 'after-next'}>
    <path d={back ? 'M19 12H6M11 7l-5 5 5 5' : 'M5 12h13M13 7l5 5-5 5'} /></svg>;
}

export function AfterSection({ store, task, tasks, today, readOnly, open, onOpenTask, writeAfter = AFTER_WRITE }: {
  store: TuStore; task: TuTask; tasks: readonly TuTask[]; today: string; readOnly: boolean; open: boolean;
  onOpenTask?: (id: string) => void; writeAfter?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const composing = useRef(false);
  const canWrite = writeAfter && !readOnly && !store.readOnly && !task.deleted_at;
  const afterId = readAfter(task.own_values);
  const prev = afterId ? tasks.find(t => t.id === afterId) ?? store.getTask(afterId) : undefined;
  const prevLive = !!prev && !prev.deleted_at;
  const followers = useMemo(() => followersOf(tasks, task.id), [tasks, task.id]);
  const candidates = useMemo(() => picking ? recentDoneCandidates(tasks, task, query) : [], [picking, tasks, task, query]);
  const anyDone = useMemo(() => picking && recentDoneCandidates(tasks, task, '', 1).length > 0, [picking, tasks, task]);

  /** Links `target` (this task, or a follower's [끊기]) to `after`; null unlinks. */
  async function write(after: string | null, target: TuTask = task) {
    if (!canWrite || busy) return;
    const now = store.getTask(target.id) ?? target;
    const op: TuOp | null = taskAfterOp(now, after, writeAfter);
    if (!op) return;
    setBusy(true); setError('');
    try { await store.commitOps([op]); }
    catch { setBusy(false); setError(AFTER_SAVE_FAILED); return; }
    setBusy(false); setPicking(false); setQuery('');
    snack({ text: after ? '이어진 일을 연결했어요' : '연결을 끊었어요', undo: { firstOpId: op.opId } });
  }

  const rows: ReactNode[] = [];
  if (afterId) rows.push(
    <div key="prev" className={v4.drow + ' ' + a.line} data-v4-detail-row="after">
      <button type="button" className={a.open} disabled={!prevLive || !onOpenTask} data-v4-after-prev={prevLive ? afterId : 'gone'}
        onClick={() => { if (prevLive) onOpenTask?.(afterId); }}>
        <AfterIcon back />
        <span className={a.name + (prevLive ? '' : ' ' + a.gone)}>{prevLive ? '이전: ' + titleOf(prev!) : '지워진 할 일에서'}</span>
      </button>
      {canWrite && <button type="button" className={a.cut} disabled={busy} data-v4-after-cut="" onClick={() => void write(null)}>끊기</button>}
    </div>);
  for (const f of followers) {
    const when = afterNextWhen(f, task);
    rows.push(
      <div key={'next-' + f.id} className={v4.drow + ' ' + a.line} data-v4-detail-row="after-next">
        <button type="button" className={a.open} disabled={!onOpenTask} data-v4-after-next={f.id} onClick={() => onOpenTask?.(f.id)}>
          <AfterIcon />
          <span className={a.name}>다음: {titleOf(f)}{when ? ' · ' + when : ''}</span>
        </button>
        {canWrite && !f.deleted_at && <button type="button" className={a.cut} disabled={busy} data-v4-after-cut-next={f.id}
          onClick={() => void write(null, f)}>끊기</button>}
      </div>);
  }
  const canPick = canWrite && !afterId && open;
  // A done task always offers its next one; an open one does whenever the section shows (a link, or opened by its chip).
  const canNext = canWrite && task.parent_id === null && (task.status === 'done' || (task.status === 'open' && (open || rows.length > 0)));
  if (!rows.length && !canPick && !canNext && !error) return null;

  return <>
    <div className={dd.ghead} data-v4-detail-group="after">이어진 일</div>
    <div className={v4.dsec} data-v4-dsec="after">
      {rows}
      {(canPick || canNext) && <div className={a.acts}>
        {canNext && <button type="button" className={a.act} disabled={busy} data-v4-after-write-next=""
          onClick={() => openNextTask(task.id)}>→ 끝난 뒤 할 일 잇기</button>}
        {canPick && <button type="button" className={a.act} aria-expanded={picking} disabled={busy} data-v4-after-pick=""
          onClick={() => { setPicking(!picking); setQuery(''); }}>앞 할 일 고르기</button>}
      </div>}
      {canPick && picking && <div className={a.picker} data-v4-after-picker="">
        <input className={a.find} value={query} placeholder="찾기" aria-label="앞 할 일 찾기" autoComplete="off" enterKeyHint="search"
          onChange={e => setQuery(e.currentTarget.value)}
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={e => {
            if (isImeComposing(e, composing.current)) { if (e.key === 'Enter' || e.key === 'Escape' || e.key === 'Tab') e.preventDefault(); return; }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPicking(false); setQuery(''); }
            else if (e.key === 'Enter') e.preventDefault();
          }} />
        {candidates.length > 0
          ? <ul className={a.list} aria-label="끝낸 할 일">
              {candidates.map(c => <li key={c.id}><button type="button" className={a.pick} disabled={busy} data-v4-after-choose={c.id}
                onClick={() => void write(c.id)}><span className={a.name}>{titleOf(c)}</span>
                <span className={a.when}>{shortDay(c.done_on, today)}</span></button></li>)}
            </ul>
          : <p className={a.empty} data-v4-after-empty="">{anyDone ? '찾는 할 일이 없어요' : '끝낸 할 일이 아직 없어요'}</p>}
      </div>}
      {error && <p role="alert" className={v4.derr} data-v4-after-error="">{error}</p>}
    </div>
  </>;
}
