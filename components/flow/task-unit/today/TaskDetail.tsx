'use client';
// today-v4 preview (V11-2b): 자세히 보기. Grouped soft cards over the fields the task already has; every change goes
// through the existing paths (task.set due/notify, record.put progress, move/copy/delete via the task actions,
// MemoBox for the memo, line lists for the title and 하위 할 일, the repeat editor). 장소 · 비용 · 준비물 · 걸리는 시간 are
// the task's own extra values (task.set group "extra", own_values; owner-approved 2026-11-22).
import { lazy, Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { checkCommand } from '../../../../lib/flow/task-unit/actions/commands';
import { newOpId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import { buildUncheckTaskOp, whenLockedInDetail } from '../../../../lib/flow/task-unit/compute/task-detail';
import { doneText } from '../../../../lib/flow/task-unit/compute/today-d4';
// 기록 종류 v3: [체크 | 진행률 | 목표], the goal and 기록 바꾸기 (the old slider moved to the record sheet), loaded lazily.
const RecordDetail = lazy(() => import('./record/RecordSlots').then(m => ({ default: m.RecordDetail })));
import { openOverdue, snack } from './preview-context';
import { createFromLine, draftFromLine } from '../../../../lib/flow/task-unit/repeat/commands';
import { useTaskActions } from '../actions/TaskActions';
import { DateSheet, dayLabel, whenLabel } from '../line/DateSheet';
import { MemoBox } from '../line/MemoBox';
import { returnToLine } from '../line/line-return';
import { recordTask } from '../line/TuLine';
import { TuLineList } from '../line/TuLineList';
import { RuleEditor } from '../repeat/RuleEditor';
import { nextExtra, readExtra, TU_EXTRA_LABELS, TU_EXTRA_LIMIT, type TuExtraKey } from '../../../../lib/flow/task-unit/model/task-extra';

/** One extra value: shown as a row, edited in place; saved on blur or Enter (never in the middle of a composition). */
function ExtraRow({ label, value, editing, setEditing, save, readOnly }: { label: string; value: string | undefined; editing: boolean;
  setEditing: (on: boolean) => void; save: (text: string) => void; readOnly: boolean }) {
  const [composing, setComposing] = useState(false);
  if (editing) return <label className={v4.drow + ' ' + v4.dedit}><span className={v4.dl}>{label}</span>
    <input autoFocus defaultValue={value ?? ''} maxLength={TU_EXTRA_LIMIT} aria-label={label} enterKeyHint="done"
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
      onKeyDown={e => { if (e.key === 'Enter' && !composing && !e.nativeEvent.isComposing) { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { e.preventDefault(); setEditing(false); } }}
      onBlur={e => { save(e.currentTarget.value); setEditing(false); }} /></label>;
  return <button type="button" className={v4.drow} disabled={readOnly} onClick={() => setEditing(true)} data-v4-extra={label}>
    <span className={v4.dl}>{label}</span><span className={v4.dval + (value ? '' : ' ' + v4.dmute)}>{value ?? '없음'}</span><span aria-hidden="true">›</span></button>;
}
import v4 from './TuTodayV4.module.css';

/** pane: inside the wide screens' right column (V10-8/V10-10), where [달력 | 자세히] replaces the back button. */
export function TaskDetail({ store, id, today, backLabel, pane = false }: { store: TuStore; id: string; today: string; backLabel: string; pane?: boolean }) {
  // 줄 쓰기 v2.1 더 보기 (11/24 19:5x): when 자세히 opened from a line closes, the caret goes back to that line.
  useEffect(() => () => returnToLine(id), [id]);
  const actions = useTaskActions();
  const subscribe = useCallback((notify: () => void) => store.subscribeTask(id, notify), [store, id]);
  const getRow = useCallback(() => store.getTask(id), [store, id]);
  const row = useSyncExternalStore(subscribe, getRow, getRow);
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const folders = useSyncExternalStore(store.subscribe, store.getFolders, store.getFolders);
  const [menu, setMenu] = useState(false), [dueOpen, setDueOpen] = useState(false);
  const [repeatDraft, setRepeatDraft] = useState<TuRepeatDraft | null>(null), [error, setError] = useState('');
  const [editingExtra, setEditingExtra] = useState<TuExtraKey | null>(null);
  const back = pane ? null : <button type="button" className={v4.dback} onClick={actions.closeDetail}>‹ {backLabel}</button>;
  const cls = v4.detail + (pane ? ' ' + v4.dpane : '');
  if (!row || row.deleted_at) return <section className={cls} aria-label="자세히" data-v4-detail-page=""><header className={v4.dhead}>{back}</header>
    <p className={v4.dnone}>이 할 일은 지워졌습니다.</p></section>;
  const place = { do_unit: row.do_unit, do_date: row.do_date, folder_id: row.folder_id, parent_id: row.parent_id };
  const children = tasks.filter(t => t.parent_id === id && !t.deleted_at).sort((a, b) => a.sort_key < b.sort_key ? -1 : a.sort_key > b.sort_key ? 1 : 0);
  const root = !row.parent_id, timed = !!row.do_time && root;
  const folder = folders.find(f => f.id === row.folder_id && !f.deleted_at);
  const extra = readExtra(row.own_values);
  const more: TuExtraKey[] = ['cost', 'supplies', 'duration'];
  const shownExtra = more.filter(k => extra[k] || editingExtra === k), chipExtra = more.filter(k => !shownExtra.includes(k));
  const save = (op: TuOp) => void store.commitOps([op]).catch(() => setError('저장하지 못했습니다. 다시 시도해 주세요.'));
  const setDue = (due_date: string | null) => { const now = store.getTask(id); if (!now || store.readOnly) return;
    save({ kind: 'task.set', group: 'due', id, opId: newOpId(), at: Date.now(), base: now.seq, value: { due_date } }); };
  const setExtra = (key: TuExtraKey, text: string) => { const now = store.getTask(id); if (!now || store.readOnly) return;
    const next = nextExtra(now.own_values, key, text);
    if (JSON.stringify(next) === JSON.stringify(Object.keys(readExtra(now.own_values)).length ? readExtra(now.own_values) : null)) return;
    save({ kind: 'task.set', group: 'extra', id, opId: newOpId(), at: Date.now(), base: now.seq, value: { own_values: next } }); };
  const setNotify = (notify_off: boolean) => { const now = store.getTask(id); if (!now || store.readOnly) return;
    save({ kind: 'task.set', group: 'notify', id, opId: newOpId(), at: Date.now(), base: now.seq, value: { notify_off } }); };
  const openRepeat = () => {
    try { setRepeatDraft(draftFromLine(store, id, row.title, { ...place, do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key })); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message : '반복을 열 수 없습니다.'); }
  };
  const uncheckDone = async () => {
    const now = store.getTask(id);
    if (!now || now.status !== 'done' || store.readOnly) return;
    setError('');
    if (recordTask(now)) {
      try {
        const mod = await import('./record/RecordSlots');
        await mod.ringTask(store, id);
      } catch {
        setError('저장하지 못했습니다. 다시 시도해 주세요.');
      }
      return;
    }
    try {
      const ops = checkCommand([buildUncheckTaskOp(now)]);
      await store.commitOps(ops);
      snack({ text: doneText(now.title.trim() || '할 일', false), undo: { firstOpId: ops[0].opId } });
    } catch {
      setError('저장하지 못했습니다. 다시 시도해 주세요.');
    }
  };
  return <section className={cls} aria-label="자세히" data-v4-detail-page="">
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
      {row.status === 'done' && <div className={v4.dsec} data-v4-dsec="done">
        <button type="button" className={v4.drow + ' ' + v4.duncheck} data-v4-uncheck="" disabled={store.readOnly} onClick={() => void uncheckDone()}>
          <span className={v4.dl}>상태</span>
          <span className={v4.dval}>끝냄{row.done_on ? ' · ' + dayLabel(row.done_on) : ''}</span>
          <span className={v4.duncheckBtn}>끝냄 취소</span>
        </button>
      </div>}
      <div className={v4.dsec} data-v4-dsec="when">
        {whenLockedInDetail(row, today) ? <>
          <div className={v4.drow} data-v4-when-locked=""><span className={v4.dl}>언제</span><span className={v4.dval + ' ' + v4.dmute}>{whenLabel(row)} · 지난 날</span><span aria-hidden="true">🔒</span></div>
          <p className={v4.pastNote}>날짜는 밀린 일에서 바꿉니다. <button type="button" onClick={() => { actions.closeDetail(); openOverdue(); }}>밀린 일 열기 ›</button></p></>
        : <button type="button" className={v4.drow} onClick={() => actions.transfer(id, 'move')}><span className={v4.dl}>언제</span><span className={v4.dval}>{whenLabel(row)}</span><span aria-hidden="true">›</span></button>}
        <button type="button" className={v4.drow} aria-expanded={dueOpen} onClick={() => setDueOpen(!dueOpen)}><span className={v4.dl}>마감</span>
          <span className={v4.dval + (row.due_date ? '' : ' ' + v4.dmute)}>{row.due_date ? dayLabel(row.due_date) : '없음'}</span><span aria-hidden="true">›</span></button>
        {dueOpen && <DateSheet due value={row.due_date} choose={value => { setDueOpen(false); setDue(value); }} />}
        <Suspense fallback={null}><RecordDetail store={store} id={id} rowClass={v4.drow} labelClass={v4.dl} /></Suspense>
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
        <ExtraRow label={TU_EXTRA_LABELS.place} value={extra.place} editing={editingExtra === 'place'} readOnly={store.readOnly}
          setEditing={on => setEditingExtra(on ? 'place' : null)} save={text => setExtra('place', text)} />
      </div>
      <div className={v4.dsec} data-v4-dsec="notes">
        <div className={v4.drow}><span className={v4.dl}>메모</span></div>
        <div className={v4.dmemo}><MemoBox id={id} store={store} memo={row.memo} open={false} close={() => {}} place={() => ({ ...place, do_time: row.do_time, due_date: row.due_date, sort_key: row.sort_key })} onEditing={() => {}} /></div>
        {root && <><div className={v4.drow}><span className={v4.dl}>하위 할 일</span>
          <span className={v4.dval + ' ' + v4.dmute}>{children.filter(c => c.status === 'done').length}/{children.length}</span></div>
          <div className={v4.dsub}><TuLineList store={store} ids={children.map(c => c.id)} place={{ ...place, parent_id: id }} showBlank onMenu={actions.openMenu} /></div></>}
      </div>
      {/* 비용 · 준비물 · 걸리는 시간: rows once they hold something (or while being written); chips for the rest. */}
      {shownExtra.length > 0 && <div className={v4.dsec} data-v4-dsec="extra">{shownExtra.map(key =>
        <ExtraRow key={key} label={TU_EXTRA_LABELS[key]} value={extra[key]} editing={editingExtra === key} readOnly={store.readOnly}
          setEditing={on => setEditingExtra(on ? key : null)} save={text => setExtra(key, text)} />)}</div>}
      {chipExtra.length > 0 && !store.readOnly && <div className={v4.addf} data-v4-addf="">{chipExtra.map(key =>
        <button type="button" key={key} onClick={() => setEditingExtra(key)}>+ {TU_EXTRA_LABELS[key]}</button>)}</div>}
      {error && <p role="alert" className={v4.derr}>{error}</p>}
    </div>
    {repeatDraft && <RuleEditor draft={repeatDraft} minDay={today} close={() => setRepeatDraft(null)}
      save={draft => Promise.resolve(createFromLine(store, id, draft)).then(() => setRepeatDraft(null))} />}
  </section>;
}
