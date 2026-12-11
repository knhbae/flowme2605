'use client';
/**
 * 따라 하기 고리 A (c), Fable P0-1·P0-2: my Flow line after the bar has gone.
 * - FlowLineRow: in 할 일 자세히, the line this task left on its Flow step, whether it shows there, and
 *   [공개 끄기]·[지우기] (POLICIES 4절, REQ (c) "언제든 끄기·지우기"). Nothing without a line or with the switches off.
 * - FlowLineUndoGuard: any way a check goes back on this device (the list's circle, 자세히, 일괄 되돌리기, another device's
 *   change arriving here) takes that task's public line off the page, so a later check does not show it again.
 * Both live only under FlowNotesContext, which TuApp gives only while FLOW_NOTES_WRITE is on.
 */
import { useEffect, useRef, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { changeFlowLine, myFlowLines, onMyFlowLines, unpublishAfterUndo, useFlowNotesCall, type MyFlowLine } from './notes-client';
import s from './loopa.module.css';

export const MY_LINE_COPY = {
  head: 'Flow 페이지 한 줄',
  shown: '이름 없이 Flow 페이지에 보여요',
  mine: '나만 보여요',
  hidden: '운영자가 Flow 페이지에서 숨겼어요',
  off: '공개 끄기',
  del: '지우기',
  delAsk: 'Flow 페이지의 이 한 줄을 지울까요? 내 기록의 한 줄은 그대로예요.',
  delYes: '지우기',
  delNo: '그대로 두기',
  failed: '바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;

export function FlowLineRow({ taskId, readOnly = false, initial }: { taskId: string; readOnly?: boolean; initial?: MyFlowLine | null }) {
  const call = useFlowNotesCall();
  const [line, setLine] = useState<MyFlowLine | null>(initial ?? null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!call || !taskId) return;
    let live = true;
    const load = () => void myFlowLines(call).then(list => { if (live) setLine(list.find(n => n.task === taskId) ?? null); });
    load();
    const off = onMyFlowLines(load);
    return () => { live = false; off(); };
  }, [call, taskId]);
  if (!call || !line) return null;
  async function act(kind: 'unpublish' | 'delete') {
    if (!call || !line || busy) return;
    setBusy(true); setFailed(false);
    const ok = await changeFlowLine(call, kind, line.id);
    setBusy(false); setAsking(false);
    if (!ok) setFailed(true);
  }
  const state = line.hidden ? MY_LINE_COPY.hidden : line.public ? MY_LINE_COPY.shown : MY_LINE_COPY.mine;
  return (
    <div className={s.myLine} data-loopa-my-line={line.id} data-public={line.public && !line.hidden ? '' : undefined}>
      <p className={s.myLineHead}><b>{MY_LINE_COPY.head}</b> · <span data-loopa-my-line-state="">{state}</span></p>
      <p className={s.myLineBody}>“{line.body}”</p>
      {asking ? (
        <div className={s.myLineAct} role="group" aria-label={MY_LINE_COPY.delAsk}>
          <p className={s.text}>{MY_LINE_COPY.delAsk}</p>
          <button type="button" className={s.link} data-loopa-my-line-delete-yes="" disabled={busy} onClick={() => void act('delete')}>{MY_LINE_COPY.delYes}</button>
          <button type="button" className={s.link} disabled={busy} onClick={() => setAsking(false)}>{MY_LINE_COPY.delNo}</button>
        </div>
      ) : !readOnly && (
        <div className={s.myLineAct}>
          {line.public && !line.hidden && (
            <button type="button" className={s.link} data-loopa-my-line-off="" disabled={busy} onClick={() => void act('unpublish')}>{MY_LINE_COPY.off}</button>
          )}
          <button type="button" className={s.link} data-loopa-my-line-delete="" disabled={busy} onClick={() => setAsking(true)}>{MY_LINE_COPY.del}</button>
        </div>
      )}
      {failed && <p className={s.status} role="alert">{MY_LINE_COPY.failed}</p>}
    </div>
  );
}

/** Tasks whose line is public, and the ones that are no longer done (deleted, gone, or unchecked). */
export function undoneWithPublicLine(store: Pick<TuStore, 'getTask'>, publicTasks: Iterable<string>): string[] {
  const out: string[] = [];
  for (const id of publicTasks) {
    const t = store.getTask(id);
    if (!t || t.deleted_at || t.status !== 'done') out.push(id);
  }
  return out;
}

export function FlowLineUndoGuard({ store }: { store: Pick<TuStore, 'getTask' | 'subscribe' | 'owner'> }) {
  const call = useFlowNotesCall();
  const publicTasks = useRef(new Set<string>());
  useEffect(() => {
    if (!call) return;
    let live = true;
    const sweep = () => {
      for (const id of undoneWithPublicLine(store, publicTasks.current)) {
        publicTasks.current.delete(id);
        void unpublishAfterUndo(call, store.owner, id);
      }
    };
    const load = () => void myFlowLines(call).then(list => {
      if (!live) return;
      publicTasks.current = new Set(list.filter(n => n.public && n.task).map(n => n.task!));
      sweep();
    });
    load();
    const offLines = onMyFlowLines(load);
    const offStore = store.subscribe(sweep);
    return () => { live = false; offLines(); offStore(); };
  }, [call, store]);
  return null;
}
