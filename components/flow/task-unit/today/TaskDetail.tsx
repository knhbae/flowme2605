'use client';
// today-v4 preview (V11-2b): 자세히 보기. Grouped soft cards over the fields the task already has; every change goes
// through the existing paths (task.set due/notify, record.put progress, move/copy/delete via the task actions,
// MemoBox for the memo, line lists for the title and 하위 할 일, the repeat editor). Fields that would need new storage
// (장소, 비용, 준비물, 걸리는 시간) are not shown.
import { useCallback, useState, useSyncExternalStore } from 'react';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import { QUICK_PERCENTS } from '../../../../lib/flow/task-unit/compute/task-detail';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { useTaskActions } from '../actions/TaskActions';
import { DateSheet, dayLabel, whenLabel } from '../line/DateSheet';
import { MemoBox } from '../line/MemoBox';
import { TuLineList } from '../line/TuLineList';
import { RuleEditor } from '../repeat/RuleEditor';
import v4 from './TuTodayV4.module.css';

export function TaskDetail({ store, id, today, backLabel }: { store: TuStore; id: string; today: string; backLabel: string }) {
  const actions = useTaskActions();
  const subscribe = useCallback((notify: () => void) => store.subscribeTask(id, notify), [store, id]);
  const getRow = useCallback(() => store.getTask(id), [store, id]);
  const row = useSyncExternalStore(subscribe, getRow, getRow);
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const [menu, setMenu] = useState(false), [dueOpen, setDueOpen] = useState(false), [drag, setDrag] = useState<number | null>(null);
  const [repeatDraft, setRepeatDraft] = useState<TuRepeatDraft | null>(null), [error, setError] = useState('');
  const back = <button type="button" className={v4.dback} onClick={actions.closeDetail}>‹ {backLabel}</button>;
  if (!row || row.deleted_at) return <section className={v4.detail} aria-label="자세히" data-v4-detail-page=""><header className={v4.dhead}>{back}</header>
    <p className={v4.dnone}>이 할 일은 지워졌습니다.</p></section>;
  const place = { do_unit: row.do_unit, do_date: row.do_date, folder_id: row.folder_id, parent_id: row.parent_id };
  const children = tasks.filter(t => t.parent_id === id && !t.deleted_at).sort((a, b) => a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0);
  const root = !row.parent_id, timed = !!row.do_time && root;
  const folder = folders.find(f => f.id === row.folder_id && !f.deleted_at);
  const save = (op: TuOp) => void store.commitOps([op]).catch(() => setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  const setDue = (due_date: string | null) => { const now = store.getTask(id); if (!now || store.readOnly) return;
    save({ kind: 'task.set', group: 'due', id, opId: newOpId(), at: Date.now(), base: now.seq, value: { due_date } }); };
  const setNotify = (notify_off: boolean) => { const now = store.getTask(id); if (!now || store.readOnly) return;
    save({ kind: 'task.set', group: 'notify', id, opId: newOpId(), at: Date.now(), base: now.seq, value: { notify_off } }); };
  const commitDrag = () => { if (drag !== null && drag !== row.percent) actions.setPercentFor(id, drag); setDrag(null); };
  const percent = drag ?? row.percent;
  const openRepeat = () => {
    try { setRepeatDraft(draftFromLine(store, id, row.title, { ...place, do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key })); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : '반복을 열 수 없습니다.'); }
  };
  return <section className={v4.detail} aria-label="자세히" data-v4-detail-page="">
    <header className={v4.dhead}>{back}
      <button type="button" className={v4.dmenu} aria-label="복사·옮기기·지우기" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
      {menu && <div className={v4.dpop} role="menu">
        <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.transfer(id, 'copy'); }}>복사</button>
        <button type="button" role="menuitem" onClick={() => { setMenu(false); actions.transfer(id, 'move'); }}>옮기기</button>
        <button type="button" role="menuitem" className={v4.dred} onClick={() => { setMenu(false); if (window.confirm('이 할 일을 지울까요?')) actions.remove(id); }}>지우기</button>
      </div>}
    </header>
    <div className={v4.dbody}>
      {/* The title is edited here as on the list (same line). */}
      <div className={v4.dtitle}><TuLineList store={store} ids={[id]} place={place} onMenu={actions.openMenu} /></div>
      <div className={v4.dsec} data-v4-dsec="when">
        <button type="button" className={v4.drow} onClick={() => actions.transfer(id, 'move')}><span className={v4.dl}>언제</span><span className={v4.dval}>{whenLabel(row)}</span><span aria-hidden="true">›</span></button>
        <button type="button" className={v4.drow} aria-expanded={dueOpen} onClick={() => setDueOpen(!dueOpen)}><span className={v4.dl}>마감</span>
          <span className={v4.dval + (row.due_date ? '' : ' ' + v4.dmute)}>{row.due_date ? dayLabel(row.due_date) : '없음'}</span><span aria-hidden="true">›</span></button>
        {dueOpen && <DateSheet due value={row.due_date} choose={value => { setDueOpen(false); setDue(value); }} />}
        <div className={v4.drow}><span className={v4.dl}>진행률</span><span className={v4.dval}><b>{percent}%</b></span></div>
        <input className={v4.dslider} type="range" min={0} max={100} step={5} value={percent} aria-label="진행률" disabled={store.readOnly}
          onChange={e => setDrag(Number(e.target.value))} onPointerUp={commitDrag} onKeyUp={commitDrag} onBlur={commitDrag} />
        <div className={v4.qp} role="group" aria-label="진행률 빠르게">{QUICK_PERCENTS.map(p =>
          <button type="button" key={p} aria-pressed={row.percent === p} disabled={store.readOnly} onClick={() => actions.setPercentFor(id, p)}>{p}</button>)}</div>
      </div>
      <div className={v4.dsec} data-v4-dsec="setup">
        <button type="button" className={v4.drow} disabled={!root || store.readOnly} onClick={openRepeat}><span className={v4.dl}>반복</span>
          <span className={v4.dval + ' ' + v4.dmute}>{row.repeat_from ? '반복에서 만든 일' : '없음'}</span><span aria-hidden="true">›</span></button>
        <div className={v4.drow}><span className={v4.dl}>알림</span>
          {timed ? <button type="button" role="switch" className={v4.dtg} aria-checked={!row.notify_off} aria-label="알림" disabled={store.readOnly}
            onClick={() => setNotify(!row.notify_off)}><i /></button>
            : <span className={v4.dval + ' ' + v4.dmute}>시간을 정한 일만</span>}</div>
        <button type="button" className={v4.drow} onClick={() => actions.transfer(id, 'move')}><span className={v4.dl}>폴더</span>
          <span className={v4.dval + (folder ? '' : ' ' + v4.dmute)}>{folder?.title ?? '폴더 없음'}</span><span aria-hidden="true">›</span></button>
      </div>
      <div className={v4.dsec} data-v4-dsec="notes">
        <div className={v4.drow}><span className={v4.dl}>메모</span></div>
        <div className={v4.dmemo}><MemoBox id={id} store={store} memo={row.memo} open={false} close={() => {}} place={() => ({ ...place, do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key })} onEditing={() => {}} /></div>
        {root && <><div className={v4.drow}><span className={v4.dl}>하위 할 일</span>
          <span className={v4.dval + ' ' + v4.dmute}>{children.filter(c => c.status === 'done').length}/{children.length}</span></div>
          <div className={v4.dsub}><TuLineList store={store} ids={children.map(c => c.id)} place={{ ...place, parent_id: id }} showBlank onMenu={actions.openMenu} /></div></>}
      </div>
      {error && <p role="alert" className={v4.derr}>{error}</p>}
    </div>
    {repeatDraft && <RuleEditor draft={repeatDraft} minDay={today} close={() => setRepeatDraft(null)}
      save={draft => Promise.resolve(createFromLine(store, id, draft)).then(() => setRepeatDraft(null))} />}
  </section>;
}
