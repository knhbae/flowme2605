'use client';
import { useMemo, useRef, useState } from 'react';
import { readIncoming } from '../../../../lib/flow/task-unit/flow/incoming';
import {
  ASK_MEMO_HINT, ASK_NAME_MAX, ASK_TITLE_MAX, askCopyText, askDayLabel, askDraft, askMemo, askPath, type AskFields,
} from '../../../../lib/flow/task-unit/flow/ask';
import { askIntoTaskOps, askTaskOps } from '../../../../lib/flow/task-unit/actions/ask-task';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { publicFlowPath, type FlowAccess } from '../flows/FlowContext';
import { Sheet } from '../authoring/Sheets';
import { copyAskText } from './copy';
import s from './ask.module.css';

/**
 * [부탁 링크 만들기] (ASK-LINK v1.1 2절 ②③④): pasted words become the ask through readIncoming (the one 들어온 글 → 초안
 * place), every field can be changed, 보낼 이름 starts on with the display name, and the words that will be copied show
 * before the link is made. [링크 만들기] keeps the ask as a task in my list and sends that task as a one-step link.
 */
export function AskSheet({ store, flows, today, onClose, initialText = '', intoTask }: {
  store: TuStore; flows: FlowAccess; today: string; onClose: () => void; initialText?: string;
  /** 할 일 칸 붙여 넣기: the task the pasted line already made; [링크 만들기] turns that task into the ask (else a new one). */
  intoTask?: string;
}) {
  const displayName = useMemo(() => {
    try { return (store.getSettings?.().displayName ?? '').trim(); } catch { return ''; }
  }, [store]);
  const [pasted, setPasted] = useState(initialText);
  const first = useMemo(() => (initialText ? readIncoming({ text: initialText, from: 'paste' }, today).task : null), [initialText, today]);
  const [title, setTitle] = useState(first?.title ?? '');
  const [due, setDue] = useState<string | null>(first?.due ?? null);
  const [memo, setMemo] = useState(first?.memo ?? '');
  const [nameOn, setNameOn] = useState(true);
  const [name, setName] = useState(displayName.slice(0, ASK_NAME_MAX));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ url: string; fields: AskFields } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // A retry after a failed link (not saved yet, no connection) sends the task already made, not a second one.
  const madeTask = useRef<string | null>(null);

  const fields: AskFields = { title, due, memo, name: nameOn ? name : '' };
  const preview = askCopyText(fields, '(링크)', today);
  const canMake = !!flows.links && !store.readOnly && !!title.trim() && !busy;

  function readPasted(text: string) {
    setPasted(text);
    if (!text.trim()) return;
    const t = readIncoming({ text, from: 'paste' }, today).task;
    setTitle(t.title);
    setDue(t.due);
    setMemo(t.memo);
  }

  async function make() {
    if (!canMake || !flows.links) return;
    setBusy(true);
    setError(null);
    try {
      const into = !madeTask.current && intoTask ? askIntoTaskOps(store.getTask(intoTask), fields) : null;
      if (into) {
        if (into.length) await store.commitOps(into);
        madeTask.current = intoTask!;
      } else if (!madeTask.current) {
        const task = askTaskOps(store.getTasks(), store.deviceId, fields);
        if (!task) { setError('할 일 이름을 적어 주세요.'); return; }
        await store.commitOps(task.ops);
        madeTask.current = task.id;
      }
      const reply = await flows.links.create(madeTask.current, askDraft(fields), true);
      if (!reply.ok) { setError(reply.message); return; }
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      setMade({ url: origin + askPath(publicFlowPath(flows.base, reply.link.flowId)), fields: { ...fields } });
    } catch {
      setError('링크를 만들지 못했어요. 잠시 뒤 다시 해 주세요.');
    } finally {
      setBusy(false);
    }
  }

  if (made) {
    const text = askCopyText(made.fields, made.url, today);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    return (
      <Sheet title="부탁 링크를 만들었어요" onClose={onClose}>
        <div className={s.body} data-ask-made="">
          <pre className={s.copyBox} data-ask-copy-text="">{text}</pre>
          <button type="button" className={s.primary} data-ask-copy="" onClick={async () => {
            const ok = await copyAskText(text);
            setCopied(ok ? '복사했어요. 카톡에 붙여 넣으면 미리 보기 카드도 떠요.' : '복사하지 못했어요. 위 글을 길게 눌러 복사해 주세요.');
          }}>글과 링크 복사</button>
          {canShare && (
            <button type="button" className={s.secondary} data-ask-share="" onClick={() => { void navigator.share({ text }).catch(() => undefined); }}>
              바로 보내기
            </button>
          )}
          {copied && <p className={s.note} role="status">{copied}</p>}
          <p className={s.note}>보낸 부탁은 Flow 탭 ‘내 Flow’의 ‘보낸 부탁’에 모여요. 거기서 다시 복사하거나 끌 수 있어요.</p>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title="부탁 링크 만들기" onClose={onClose}>
      <div className={s.body} data-ask-sheet="">
        <label className={s.field}>
          <span>붙여 넣기</span>
          <textarea className={s.paste} rows={3} value={pasted} placeholder="카톡이나 메모에서 복사한 부탁을 붙여 넣어 주세요"
            data-ask-paste="" onChange={e => readPasted(e.target.value)} />
          <small className={s.hint}>붙여 넣은 글은 이 기기에만 있어요. 아래 칸만 링크로 가요.</small>
        </label>
        <label className={s.field}>
          <span>할 일</span>
          <input value={title} maxLength={ASK_TITLE_MAX} data-ask-title="" onChange={e => setTitle(e.target.value)} />
        </label>
        <div className={s.field}>
          <span>언제까지</span>
          <div className={s.row}>
            <input type="date" value={due ?? ''} data-ask-due="" aria-label="언제까지" onChange={e => setDue(e.target.value || null)} />
            {due && <span className={s.dueWords}>{askDayLabel(due)}까지</span>}
            {due && <button type="button" className={s.textBtn} data-ask-due-clear="" onClick={() => setDue(null)}>없음</button>}
          </div>
        </div>
        <label className={s.field}>
          <span>메모 (선택)</span>
          <textarea rows={2} value={memo} data-ask-memo="" onChange={e => setMemo(askMemo(e.target.value, true))} />
          <small className={s.hint}>{ASK_MEMO_HINT}</small>
        </label>
        <div className={s.field}>
          <label className={s.check}>
            <input type="checkbox" checked={nameOn} data-ask-name-on="" onChange={e => setNameOn(e.target.checked)} />
            <span>보낼 이름 같이 보내기</span>
          </label>
          {nameOn && (
            <input value={name} maxLength={ASK_NAME_MAX} placeholder="받는 사람이 볼 이름" aria-label="보낼 이름" data-ask-name=""
              onChange={e => setName(e.target.value)} />
          )}
          <small className={s.hint}>{nameOn && name.trim() ? `받는 사람 화면에 “${name.trim()}님이 부탁한 일”로 보여요.` : '받는 사람 화면에 “부탁받은 일”로만 보여요.'}</small>
        </div>
        <div className={s.field}>
          <span>복사될 글</span>
          <pre className={s.copyBox} data-ask-preview="">{preview}</pre>
        </div>
        {error && <p className={s.error} role="alert">{error}</p>}
        <button type="button" className={s.primary} disabled={!canMake} data-ask-make="" onClick={() => void make()}>
          {busy ? '만드는 중…' : '링크 만들기'}
        </button>
        {!flows.links && <p className={s.note}>지금은 링크를 만들 수 없어요.</p>}
      </div>
    </Sheet>
  );
}
