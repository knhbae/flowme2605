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
import { FLOW_LINE_COPY, FLOW_NOTE_CLEARED, FLOW_NOTE_PUBLIC_LABEL, FLOW_NOTE_PUBLIC_WIDE, MAKER_HIDE_COPY, notesPublicOn } from '../../../../lib/flow/task-unit/flow/loopa';
import { REVIEW_CONTACT_WARNING, hasReviewContact, reviewContacts, stripReviewContacts } from '../../../../lib/flow/task-unit/flow/review-contact';
import { changeFlowLine, myFlowLines, myFlowLinesChanged, onMyFlowLines, unpublishAfterUndo, useFlowNotesCall, type FlowNotesCall, type MyFlowLine } from './notes-client';
import s from './loopa.module.css';

export const MY_LINE_COPY = {
  head: '막힌 곳·바꾼 점',
  shown: '다른 사람에게도 보여요 (이름 없이)',
  mine: '나만 보여요',
  /** QA mvp-first #12: deleted, kept only as a row; nothing left to show or delete. */
  cleared: '지운 후기예요',
  hidden: '운영자가 숨겼어요',
  off: '공개 끄기',
  /** v1.3 V6: a line saved 나만 보여요 (the bar closed, or the switch left off) can be shown later from here. */
  show: FLOW_NOTE_PUBLIC_LABEL,
  showFailed: '공개하지 못했어요. 끝낸 상태인지 보고 다시 눌러 주세요.',
  del: '지우기',
  delAsk: '이 후기를 지울까요? 다른 사람에게 보이는 곳에서 사라져요. 내 기록의 글은 그대로예요.',
  delYes: '지우기',
  delNo: '그대로 두기',
  failed: '바꾸지 못했어요. 잠시 뒤 다시 눌러 주세요.',
} as const;

/** [다른 사람에게도 보이기] from 할 일 자세히: the same put the bar sends, now public; the server takes it only while the task is done. */
type PublishLine = Pick<MyFlowLine, 'task' | 'body'> & Partial<Pick<MyFlowLine, 'hidden' | 'makerHidden'>>;
export async function showFlowLine(call: FlowNotesCall, line: PublishLine): Promise<boolean> {
  return (await showFlowLineWhy(call, line)) === true;
}
/** true when shown; otherwise what to say: 첫 판 5 saved 나만 보여요 (not an invited maker, or the day's cap), or not sent. */
export async function showFlowLineWhy(call: FlowNotesCall, line: PublishLine): Promise<true | string> {
  if (!line.task || line.hidden || line.makerHidden || !line.body.trim() || line.body === FLOW_NOTE_CLEARED) return MY_LINE_COPY.showFailed;
  if (hasReviewContact(line.body)) return REVIEW_CONTACT_WARNING;
  const reply = await call({ kind: 'put', task: line.task, body: line.body, public: true }).catch(() => null);
  if (reply?.reason === 'contact') return REVIEW_CONTACT_WARNING;
  myFlowLinesChanged(call);
  if (reply?.ok === true && reply.public === true) return true;
  if (reply?.ok === true && reply.closed === true) return FLOW_LINE_COPY.closed;
  if (reply?.ok === true && reply.capped === true) return FLOW_LINE_COPY.capped;
  return MY_LINE_COPY.showFailed;
}

export function FlowLineRow({ taskId, readOnly = false, initial, canPublish = notesPublicOn() }: { taskId: string; readOnly?: boolean; initial?: MyFlowLine | null; canPublish?: boolean }) {
  const call = useFlowNotesCall();
  const [line, setLine] = useState<MyFlowLine | null>(initial ?? null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Removing a match previews the public copy only. A different saved row invalidates the preview.
  const [preview, setPreview] = useState<{ line: MyFlowLine; body: string } | null>(null);
  useEffect(() => {
    if (!call || !taskId) return;
    let live = true;
    const load = () => void myFlowLines(call).then(list => { if (live) setLine(list.find(n => n.task === taskId) ?? null); });
    load();
    const off = onMyFlowLines(load);
    return () => { live = false; off(); };
  }, [call, taskId]);
  if (!call || !line || line.task !== taskId) return null;
  const canShow = canPublish && !readOnly && !line.public && !line.hidden && !line.makerHidden;
  const previewing = canShow && preview?.line === line;
  const body = previewing ? preview.body : line.body;
  const contacts = canShow ? reviewContacts(body) : [];
  async function act(kind: 'unpublish' | 'delete') {
    if (!call || !line || busy) return;
    setBusy(true); setFailed(null);
    const ok = await changeFlowLine(call, kind, line.id);
    setBusy(false); setAsking(false);
    if (!ok) setFailed(MY_LINE_COPY.failed);
  }
  async function show() {
    if (!call || !line || busy || !canShow || contacts.length) return;
    setBusy(true); setFailed(null);
    const shown = await showFlowLineWhy(call, { ...line, body });
    setBusy(false);
    if (shown !== true) setFailed(shown);
  }
  // QA mvp-first #12: a deleted 후기 whose row stays (the maker had hidden it) offers nothing more.
  if (line.body === FLOW_NOTE_CLEARED) return (
    <div className={s.myLine} data-loopa-my-line={line.id} data-cleared="">
      <p className={s.myLineHead}><b>{MY_LINE_COPY.head}</b> · <span data-loopa-my-line-state="">{MY_LINE_COPY.cleared}</span></p>
    </div>
  );
  // 첫 판 6: the maker hid it on their page; the writer's own record stays.
  const state = line.hidden ? MY_LINE_COPY.hidden : line.makerHidden ? MAKER_HIDE_COPY.mine : line.public ? MY_LINE_COPY.shown : MY_LINE_COPY.mine;
  return (
    <div className={s.myLine} data-loopa-my-line={line.id} data-public={line.public && !line.hidden ? '' : undefined}>
      <p className={s.myLineHead}><b>{MY_LINE_COPY.head}</b> · <span data-loopa-my-line-state="">{state}</span></p>
      <p className={s.myLineBody}>{previewing && '공개할 글 '}“{contacts.flatMap(({ start, end }, i) => [
        body.slice(i ? contacts[i - 1].end : 0, start), <mark key={start}>{body.slice(start, end)}</mark>,
      ])}{body.slice(contacts.at(-1)?.end ?? 0)}”</p>
      {asking ? (
        <div className={s.myLineAct} role="group" aria-label={MY_LINE_COPY.delAsk}>
          <p className={s.text}>{MY_LINE_COPY.delAsk}</p>
          <button type="button" className={s.link} data-loopa-my-line-delete-yes="" disabled={busy} onClick={() => void act('delete')}>{MY_LINE_COPY.delYes}</button>
          <button type="button" className={s.link} disabled={busy} onClick={() => setAsking(false)}>{MY_LINE_COPY.delNo}</button>
        </div>
      ) : !readOnly && (
        <div className={s.myLineAct}>
          {contacts.length > 0 && <>
            <p className={s.text} role="status" data-loopa-my-line-pii="">{REVIEW_CONTACT_WARNING}</p>
            <button type="button" className={s.link} data-loopa-my-line-strip="" disabled={busy} onClick={() => {
              setPreview({ line, body: stripReviewContacts(body, contacts) }); setFailed(null);
            }}>그 부분 지우기</button>
          </>}
          {previewing && <button type="button" className={s.link} disabled={busy} onClick={() => setPreview(null)}>취소</button>}
          {canShow && (
            <button type="button" className={s.link} data-loopa-my-line-show="" disabled={busy || !!contacts.length || !body.trim()} onClick={() => void show()}>{MY_LINE_COPY.show}</button>
          )}
          {line.public && !line.hidden && (
            <button type="button" className={s.link} data-loopa-my-line-off="" disabled={busy} onClick={() => void act('unpublish')}>{MY_LINE_COPY.off}</button>
          )}
          <button type="button" className={s.link} data-loopa-my-line-delete="" disabled={busy} onClick={() => setAsking(true)}>{MY_LINE_COPY.del}</button>
        </div>
      )}
      {canShow && !asking && <p className={s.text}>{FLOW_NOTE_PUBLIC_WIDE}</p>}
      {failed && <p className={s.status} role="alert">{failed}</p>}
    </div>
  );
}

/**
 * Tasks whose line is public and whose check went back on this device (QA mvp-first #3, 총괄 12/12): only a task this
 * device saw done and then sees unchecked (or deleted). Not known here — a new device before its tasks arrive, a task out
 * of this account's copy — is never a reason: the line stays as it is. seenDone is kept by the caller across reads.
 */
export function undoneWithPublicLine(store: Pick<TuStore, 'getTask'>, publicTasks: Iterable<string>, seenDone: Set<string>): string[] {
  const out: string[] = [];
  for (const id of publicTasks) {
    const t = store.getTask(id);
    if (!t) continue;
    if (t.status === 'done' && !t.deleted_at) { seenDone.add(id); continue; }
    if (seenDone.delete(id)) out.push(id);
  }
  return out;
}

export function FlowLineUndoGuard({ store }: { store: Pick<TuStore, 'getTask' | 'subscribe' | 'owner'> }) {
  const call = useFlowNotesCall();
  const publicTasks = useRef(new Set<string>());
  const seenDone = useRef(new Set<string>());
  useEffect(() => {
    if (!call) return;
    let live = true;
    const sweep = () => {
      for (const id of undoneWithPublicLine(store, publicTasks.current, seenDone.current)) {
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
