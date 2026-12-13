'use client';
import { useEffect, useRef, useState } from 'react';
import { baseDateChoice, keepBaseDateOps } from '../../../../lib/flow/task-unit/compute/base-date-choice';
import type { TuOp } from '../../../../lib/flow/task-unit/model/ops';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { submitI3 } from '../i3-command';
import { D4Sheet } from '../today/D4Parts';
import { snack } from '../today/preview-context';
import { dayLabel } from './DateSheet';
import w from './WhenSheet.module.css';

export type BaseDateEdit = { rows: readonly TuTask[]; ops: TuOp[]; ids: readonly string[] };

/** The same pending command for the 언제 chips, calendar, and clearing a base day. */
export default function BaseDateChange({ store, edit, close }: { store: TuStore; edit: BaseDateEdit; close: () => void }) {
  const [plan] = useState(() => baseDateChoice(edit.rows, edit.ops));
  const started = useRef(false);
  const [saving, setSaving] = useState(false);
  async function save(keep: boolean) {
    if (started.current) return;
    started.current = true;
    setSaving(true);
    try {
      const ops = keep ? [...edit.ops, ...keepBaseDateOps(plan.rows, plan.direct)] : edit.ops;
      const rows = edit.rows.filter(row => edit.ids.includes(row.id) || plan.rows.includes(row));
      await submitI3(store, {
        ops, rows,
        validate: () => baseDateChoice(store.getTasks(), edit.ops).membership === plan.membership,
        text: keep ? '기준 날을 바꾸고 따라가기를 풀었어요.' : '기준 날을 바꿨어요.',
      });
    } catch (err) {
      snack({ text: err instanceof RangeError ? err.message : '기준 날을 저장하지 못했어요. 다시 시도해 주세요.' });
    } finally { close(); }
  }
  useEffect(() => {
    if (!plan.followers.length) void save(false);
  }, [plan]); // Each choice has its own key and is submitted once, including during Strict Mode's effect replay.
  if (!plan.followers.length) return null;
  const first = plan.bases[0];
  const move = edit.ops.find(op => op.kind === 'task.move' && op.id === first.id);
  return <D4Sheet title={plan.bases.length === 1 ? first.title + ' · 날짜 바꾸기' : '기준 날 바꾸기'} close={close}>
    <div className={w.box} data-i3-base-confirm="">
      {plan.bases.length === 1 && move?.kind === 'task.move' && <p>{dayLabel(first.do_date)} → <b>{dayLabel(move.to.do_date)}</b></p>}
      <div><b>따라오는 할 일 {plan.followers.length}개</b>
        <ul className={w.followList}>{plan.followers.map(row => {
          const changes = plan.changes.filter(change => change.id === row.id);
          return <li key={row.id}><span>{row.title || '제목 없음'}</span>
            {changes.map(change => <small key={change.field}>{change.field === 'due' ? '마감 ' : ''}{dayLabel(change.field === 'due' ? row.due_date : row.do_date)} → {change.date ? dayLabel(change.date) : '날짜 기다림'}</small>)}
          </li>;
        })}</ul>
      </div>
      <p className={w.note}>그대로 두면 할 일과 마감은 지금 날짜에 남고, 이 기준 날과의 연결이 풀려요.</p>
      <button type="button" className={w.chip} disabled={saving} onClick={() => void save(false)}>같이 옮기기</button>
      <button type="button" className={w.chip} disabled={saving} onClick={() => void save(true)}>할 일은 그대로 두기</button>
    </div>
  </D4Sheet>;
}
