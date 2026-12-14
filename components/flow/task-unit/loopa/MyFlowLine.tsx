'use client';
/**
 * 따라 하기 고리 A (c), Fable P0-1·P0-2: my Flow line after the bar has gone.
 * - FlowLineRow: one completion record, including its optional public review (REQ V6).
 * - FlowLineUndoGuard: any way a check goes back on this device (the list's circle, 자세히, 일괄 되돌리기, another device's
 *   change arriving here) takes that task's public line off the page, so a later check does not show it again.
 * Both live only under FlowNotesContext, which TuApp gives only while FLOW_NOTES_WRITE is on.
 */
import { useEffect, useRef, useState } from 'react';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import type { TuOccurrence, TuRepeat } from '../../../../lib/flow/task-unit/model/stage3';
import { canReview, type FirstCut } from '../../../../lib/flow/task-unit/flow/first-cut';
import { isImeComposing } from '../../../../lib/flow/task-unit/compute/line-input';
import { recordLimit } from '../../../../lib/flow/task-unit/model/record-extra';
import {
  applyReview, draftContacts, keepReview, matchesReview, pendingReview, previousReview, readReview, reviewBlocked, reviewBody,
  reviewRecord, REVIEW_LOAD_FAILED, REVIEW_PENDING, REVIEW_UNDO_MS, type ReviewChange, type ReviewLine, type ReviewResult, type ReviewTarget,
} from '../../../../lib/flow/task-unit/flow/review-state';
import { useFirstCut } from '../FirstCut';
import { REVIEW_QUESTION, FLOW_LINE_COPY, FLOW_NOTE_CLEARED, FLOW_NOTE_MAX, FLOW_NOTE_PLACEHOLDER, FLOW_NOTE_SAVE, FLOW_NOTE_SAVE_PUBLIC, FLOW_NOTE_PUBLIC_LABEL, FLOW_NOTE_PUBLIC_WIDE, MAKER_HIDE_COPY, flowStepOf, notesPublicOn } from '../../../../lib/flow/task-unit/flow/loopa';
import { REVIEW_CONTACT_WARNING, stripReviewContacts } from '../../../../lib/flow/task-unit/flow/review-contact';
import { changeFlowLine, myFlowLines, myFlowLinesChanged, onMyFlowLines, rememberFlowNote, useFlowNotesCall, type FlowNotesCall, type MyFlowLine } from './notes-client';
import s from './loopa.module.css';
import { ReviewPrompt } from './ReviewPrompt';

export const MY_LINE_COPY = {
  head: '후기',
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
  delAsk: '이 후기를 지울까요? 내 기록에서도, 다른 사람에게 보이는 곳에서도 사라져요. 공개만 내리려면 [공개 끄기]를 누르세요.',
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
  if (!line.task || line.hidden || line.makerHidden || !reviewBody(line.body) || line.body === FLOW_NOTE_CLEARED) return MY_LINE_COPY.showFailed;
  if (draftContacts(line.body)) return REVIEW_CONTACT_WARNING;
  const reply = await call({ kind: 'put', task: line.task, body: reviewBody(line.body)!, public: true }).catch(() => null);
  if (reply?.reason === 'contact') return REVIEW_CONTACT_WARNING;
  myFlowLinesChanged(call);
  if (reply?.ok === true && reply.public === true) return true;
  if (reply?.ok === true && reply.closed === true) return FLOW_LINE_COPY.closed;
  if (reply?.ok === true && reply.capped === true) return FLOW_LINE_COPY.capped;
  return MY_LINE_COPY.showFailed;
}

export function taskReviewTarget(row: TuTask | undefined, imports: Parameters<typeof flowStepOf>[0], cut: FirstCut): ReviewTarget | null {
  if (!row || row.deleted_at || row.status !== 'done' || !row.done_on || !canReview(cut, flowStepOf(imports, row)?.flowId)) return null;
  return { target: 'task', id: row.id, day: row.done_on };
}

export function repeatReviewTarget(row: TuRepeat | undefined, occurrence: TuOccurrence | undefined,
  imports: Parameters<typeof flowStepOf>[0], cut: FirstCut): ReviewTarget | null {
  if (!row || row.deleted_at || occurrence?.repeat_id !== row.id || occurrence.deleted_at || occurrence.status !== 'done'
    || !canReview(cut, flowStepOf(imports, row)?.flowId)) return null;
  return { target: 'repeat', id: row.id, day: occurrence.day };
}

export function confirmedReviewLine(prior: ReviewLine | null, result: ReviewResult, job: Pick<ReviewChange, 'action' | 'text'>): ReviewLine | null {
  if (!result.ok || job.action !== 'save' || !result.id) return null;
  const same = prior?.id === result.id;
  return {
    id: result.id,
    body: result.body ?? reviewBody(job.text) ?? prior?.body ?? '',
    public: result.public === true,
    hidden: same ? prior.hidden : false,
    ...(same && prior.makerHidden ? { makerHidden: true } : {}),
    ...(same && prior.reason ? { reason: prior.reason } : {}),
  };
}
export function mergeReadReviewLine(read: ReviewLine | null, confirmed: ReviewLine | null): ReviewLine | null {
  return read ?? confirmed;
}
export function reviewHeadState({ loaded, pending, line, text }: {
  loaded: boolean; pending: ReviewChange | null; line: ReviewLine | null; text: string;
}): string {
  if (!loaded) return '';
  if (pending) return REVIEW_PENDING;
  const cleared = line?.body === FLOW_NOTE_CLEARED;
  if (cleared && !text) return MY_LINE_COPY.cleared;
  if (line?.hidden) return MY_LINE_COPY.hidden + (line.reason ? ' · ' + line.reason : '');
  if (line?.makerHidden) return MAKER_HIDE_COPY.mine;
  const visible = !!line && !cleared && line.public && !reviewBlocked(line);
  return visible ? MY_LINE_COPY.shown : MY_LINE_COPY.mine;
}

type RowProps = {
  taskId: string; readOnly?: boolean; initial?: MyFlowLine | null; canPublish?: boolean;
  store?: TuStore; target?: ReviewTarget; startWriting?: boolean;
};

export function FlowLineRow({ taskId, readOnly = false, initial, canPublish = notesPublicOn(), store, target, startWriting }: RowProps) {
  const question = useFirstCut().received.length ? REVIEW_QUESTION : FLOW_NOTE_PLACEHOLDER;
  const call = useFlowNotesCall();
  const [line, setLine] = useState<ReviewLine | null>(initial?.task === taskId ? initial : null);
  const [loaded, setLoaded] = useState(initial !== undefined);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState(() => store && target ? pendingReview(store.owner, target) : null);
  const [undo, setUndo] = useState<{ text: string; until: number } | null>(null);
  const [edit, setEdit] = useState<ReviewChange | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const composing = useRef(false);
  const openNew = useRef(startWriting);
  const confirmed = useRef<ReviewLine | null>(null);
  const day = target?.day, type = target?.target;
  useEffect(() => { confirmed.current = null; }, [taskId, day, type]);
  useEffect(() => {
    if (!call || !taskId) return;
    let revision = 0;
    const load = async () => {
      const request = ++revision;
      const key = { target: type ?? 'task', id: taskId, day: day ?? '' } as const;
      try {
        const row = await readReview(call, key);
        if (request !== revision) return;
        if (row) confirmed.current = null;
        const merged = mergeReadReviewLine(row, confirmed.current);
        setLine(merged); setLoaded(true); setPreview(null);
        if (store) {
          const retry = pendingReview(store.owner, key);
          setPending(retry);
          if (openNew.current && !readOnly && !merged && !retry && !reviewRecord(store, key))
            setEdit({ action: 'save', text: '', before: '', publish: false, prior: null });
          openNew.current = false;
        }
        setMessage(old => old === REVIEW_LOAD_FAILED ? '' : old);
      } catch {
        if (request === revision) { setLoaded(false); setMessage(REVIEW_LOAD_FAILED); }
      }
    };
    void load();
    const off = onMyFlowLines(load);
    return () => { revision++; off(); };
  }, [call, taskId, day, type, store, reload, readOnly]);
  useEffect(() => {
    if (!undo) return;
    const timeout = setTimeout(() => setUndo(null), Math.max(0, undo.until - Date.now()));
    return () => clearTimeout(timeout);
  }, [undo]);

  if (!call || (!target && !line)) return null;
  const record = store && target ? reviewRecord(store, target) : '';
  const cleared = line?.body === FLOW_NOTE_CLEARED;
  const existing = cleared ? null : line;
  const text = pending?.action === 'save' ? pending.text : matchesReview(record, existing) && record ? record : existing?.body ?? record;
  const differentRecord = !!record && !matchesReview(record, existing) && !pending;
  const blocked = reviewBlocked(line);
  const visible = !!existing?.public && !blocked;
  const canShow = !differentRecord && canPublish && !readOnly && !visible && !blocked && !pending;
  const body = edit?.text ?? preview ?? text;
  const contacts = (edit ? edit.publish : canShow) ? draftContacts(body) : null;
  const canSave = !!body.trim() && !contacts && (!edit?.publish || (canPublish && !blocked && !!reviewBody(body)));

  function change(action: ReviewChange['action'], value: string, publish = false): ReviewChange {
    return { action, text: value, before: record, publish, prior: previousReview(line) };
  }
  async function commit(job: ReviewChange) {
    if (readOnly || !loaded || busy || !call || composing.current || (job.publish && (blocked || draftContacts(job.text)))) return;
    setBusy(true); setMessage(''); setAsking(false);
    if (!store || !target) {
      const result = job.action === 'delete' && line ? await changeFlowLine(call, 'delete', line.id)
        : await showFlowLineWhy(call, { task: taskId, body: job.text });
      if (result === true) {
        if (job.action === 'delete') { confirmed.current = null; setLine(null); }
        else if (line) {
          const nextLine = { ...line, body: reviewBody(job.text) ?? line.body, public: true };
          confirmed.current = nextLine; setLine(nextLine);
        }
      } else setMessage(result || MY_LINE_COPY.failed);
      setBusy(false);
      return;
    }
    const result = await applyReview(store, call, target, job, canPublish);
    if (result.ok || result.retry) {
      const retry = result.ok ? null : (job.action === 'delete' && result.deleted ? { ...job, prior: null } : job);
      keepReview(store.owner, target, retry); setPending(retry);
      setEdit(null); setPreview(null);
      if (result.id && type === 'task') rememberFlowNote(store.owner, taskId, result.id);
      if (result.ok && job.action === 'save') {
        const nextLine = confirmedReviewLine(line, result, job);
        if (nextLine) {
          confirmed.current = nextLine;
          setLine(nextLine);
        }
      }
      if (job.action === 'delete' && (result.ok || result.deleted)) {
        confirmed.current = null; setLine(null);
        if (type === 'task') rememberFlowNote(store.owner, taskId, null);
        if (result.ok && (!job.before || job.before === job.text)) setUndo({ text: job.text, until: Date.now() + REVIEW_UNDO_MS });
      }
    }
    setMessage(result.message ?? '');
    await myFlowLinesChanged(call);
    setBusy(false);
  }
  async function withdraw() {
    if (!call || !existing || readOnly || busy) return;
    setBusy(true); setMessage('');
    if (!await changeFlowLine(call, 'unpublish', existing.id)) setMessage(FLOW_LINE_COPY.offFailed);
    else {
      const nextLine = { ...existing, public: false };
      confirmed.current = nextLine;
      setLine(nextLine);
      if (store && target && pending?.publish) {
        const privateJob = { ...pending, publish: false, prior: { ...previousReview(existing)!, public: false } };
        keepReview(store.owner, target, privateJob); setPending(privateJob);
      }
    }
    setBusy(false);
  }
  const state = reviewHeadState({ loaded, pending, line, text });
  const start = () => {
    setMessage(''); setPreview(null); setUndo(null);
    setEdit(change('save', text, visible));
  };
  return (
    <div className={s.myLine} data-loopa-my-line={line?.id ?? ''} data-public={visible ? '' : undefined}
      data-cleared={cleared && !text ? '' : undefined} data-review-day={day} aria-busy={busy}>
      <p className={s.myLineHead}><b>{MY_LINE_COPY.head}</b>{state && <> · <span data-loopa-my-line-state="">{state}</span></>}</p>
      {differentRecord && <p className={s.myLineBody}>내 기록에는 다른 글이 있어요. “{record}”</p>}
      {edit ? (
        <ReviewPrompt>
        <input autoFocus type="text" aria-label="후기" data-review-input="" className={s.field} placeholder={question}
          value={body} readOnly={busy} maxLength={recordLimit('note') * 2} enterKeyHint="done"
          onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
          onChange={e => setEdit({ ...edit, text: e.currentTarget.value })}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.stopPropagation();
              if (isImeComposing(e, composing.current)) return;
              e.preventDefault();
              if (!edit.publish && canSave) void commit(edit);
            } else if (e.key === 'Escape' && !isImeComposing(e, composing.current)) {
              e.stopPropagation(); e.preventDefault(); if (!busy) setEdit(null);
            }
          }} />
        </ReviewPrompt>
      ) : body && <p className={s.myLineBody}>{preview !== null && '공개할 글 '}“{body}”</p>}
      {!readOnly && loaded && <div className={s.myLineAct}>
        {contacts && !asking && <>
          <p className={s.text} role="status" data-loopa-my-line-pii="">{REVIEW_CONTACT_WARNING}{' '}
            {contacts.hits.map(({ start, end }) => <mark key={start}>{contacts.text.slice(start, end)}</mark>)}</p>
          <button type="button" className={s.link} data-loopa-my-line-strip="" disabled={busy} onClick={() => {
            const next = stripReviewContacts(contacts.text, contacts.hits);
            if (edit) setEdit({ ...edit, text: next }); else setPreview(next);
          }}>그 부분 지우기</button>
        </>}
        {edit ? <>
          {canShow && <label><input type="checkbox" role="switch" data-review-public="" checked={edit.publish} disabled={busy}
            onChange={e => setEdit({ ...edit, publish: e.currentTarget.checked })} /> {MY_LINE_COPY.show}</label>}
          {(canShow || edit.publish) && <p className={s.text}>{FLOW_NOTE_PUBLIC_WIDE}</p>}
          {edit.publish && Array.from(body).length > FLOW_NOTE_MAX && <p className={s.text}>앞 80자만 보여요.</p>}
          <button type="button" className={s.chip} data-review-save="" disabled={busy || !canSave}
            onClick={() => { if (canSave) void commit(edit); }}>{edit.publish ? FLOW_NOTE_SAVE_PUBLIC : FLOW_NOTE_SAVE}</button>
          <button type="button" className={s.link} disabled={busy} onClick={() => setEdit(null)}>취소</button>
        </> : asking ? <>
          <p className={s.text}>{differentRecord ? '이 후기를 지울까요? 내용이 다른 내 기록은 그대로 남아요.' : MY_LINE_COPY.delAsk}</p>
          <button type="button" className={s.link} data-loopa-my-line-delete-yes="" disabled={busy}
            onClick={() => void commit(change('delete', text))}>{MY_LINE_COPY.delYes}</button>
          <button type="button" className={s.link} disabled={busy} onClick={() => setAsking(false)}>{MY_LINE_COPY.delNo}</button>
        </> : undo ? <>
          <span role="status">후기를 지웠어요.</span>
          <button type="button" className={s.link} data-review-undo="" disabled={busy} onClick={() => {
            if (Date.now() < undo.until) void commit({ ...change('restore', undo.text), before: '' });
            setUndo(null);
          }}>되돌리기</button>
        </> : <>
          {pending && <>
            <p className={s.text}>{pending.action === 'delete' ? '삭제를 마치지 못했어요.' : pending.publish && !visible
              ? '아직 다른 사람에게 안 보여요.' : '저장을 마치지 못했어요.'}</p>
            <button type="button" className={s.link} data-review-retry="" disabled={busy || (pending.publish && (blocked || !canPublish || !!draftContacts(pending.text)))}
              onClick={() => void commit(pending)}>다시 시도</button>
            {store && target && <button type="button" className={s.link} disabled={busy} onClick={() => {
              keepReview(store.owner, target, null); setPending(null); setMessage(''); setReload(n => n + 1);
            }}>재시도 취소</button>}
          </>}
          {store && !pending && !differentRecord &&
            <button type="button" className={s.link} data-review-edit="" disabled={busy} onClick={start}>{text ? '고치기' : '후기 남기기'}</button>}
          {preview !== null && <button type="button" className={s.link} disabled={busy} onClick={() => setPreview(null)}>취소</button>}
          {canShow && text && <>
            <button type="button" className={s.link} data-loopa-my-line-show="" disabled={busy || !!contacts || !reviewBody(body)}
              onClick={() => void commit(change('save', body, true))}>{MY_LINE_COPY.show}</button>
            <p className={s.text}>{FLOW_NOTE_PUBLIC_WIDE}</p>
          </>}
          {existing?.public && !existing.hidden &&
            <button type="button" className={s.link} data-loopa-my-line-off="" disabled={busy} onClick={() => void withdraw()}>{MY_LINE_COPY.off}</button>}
          {text && pending?.action !== 'delete' &&
            <button type="button" className={s.link} data-loopa-my-line-delete="" disabled={busy} onClick={() => setAsking(true)}>{MY_LINE_COPY.del}</button>}
        </>}
      </div>}
      {message && <p className={s.status} role="alert">{message}</p>}
      {!loaded && message && !readOnly && <button type="button" className={s.link} onClick={() => setReload(n => n + 1)}>다시 시도</button>}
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

export function undoneWithPublicOccurrence(store: Pick<TuStore, 'getOccurrences'>, lines: MyFlowLine[], seen: Set<string>) {
  const out: string[] = [];
  if (!lines.length) return out;
  const rows = store.getOccurrences();
  for (const line of lines) {
    const row = rows.find(o => o.repeat_id === line.repeat && o.day === line.day);
    if (!row) continue;
    if (!row.deleted_at && row.status === 'done') seen.add(line.id);
    else if (seen.delete(line.id)) out.push(line.id);
  }
  return out;
}

export function FlowLineUndoGuard({ store }: { store: Pick<TuStore, 'getTask' | 'getOccurrences' | 'subscribe' | 'owner'> }) {
  const call = useFlowNotesCall();
  const publicTasks = useRef(new Set<string>());
  const seenDone = useRef(new Set<string>());
  useEffect(() => {
    if (!call) return;
    let live = true;
    let ids = new Map<string, string>();
    let occurrences: MyFlowLine[] = [];
    const seenOccurrences = new Set<string>();
    const sweep = () => {
      for (const id of undoneWithPublicOccurrence(store, occurrences, seenOccurrences)) {
        void changeFlowLine(call, 'unpublish', id);
      }
      for (const id of undoneWithPublicLine(store, publicTasks.current, seenDone.current)) {
        publicTasks.current.delete(id);
        const current = ids.get(id);
        if (current) void changeFlowLine(call, 'unpublish', current);
      }
    };
    const load = () => void myFlowLines(call).then(list => {
      if (!live) return;
      // A different device may have deleted and recreated this task's review with a new id.
      ids = new Map(list.flatMap(n => n.public && n.task ? [[n.task, n.id] as const] : []));
      occurrences = list.filter(n => n.public && n.repeat && n.day);
      publicTasks.current = new Set(ids.keys());
      sweep();
    });
    load();
    const offLines = onMyFlowLines(load);
    const offStore = store.subscribe(sweep);
    return () => { live = false; offLines(); offStore(); };
  }, [call, store]);
  return null;
}
