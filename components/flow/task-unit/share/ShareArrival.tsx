'use client';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { askTaskOps } from '../../../../lib/flow/task-unit/actions/ask-task';
import { ASK_MEMO_MAX, ASK_TITLE_MAX, askDayLabel } from '../../../../lib/flow/task-unit/flow/ask';
import type { SharePayload } from '../../../../lib/flow/integrated-poc/share-target/share-payload';
import { shareView } from '../../../../lib/flow/integrated-poc/share-target/share-view';
import { setTitle as setPlanTitle } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { Sheet } from '../authoring/Sheets';
import { useFlows } from '../flows/FlowContext';
import a from '../ask/ask.module.css';
import { closeShareArrival, shareArrivalOnce } from './share-inbox';
import s from './share.module.css';

const AskSheet = lazy(() => import('../ask/AskSheet').then(m => ({ default: m.AskSheet })));
const PlanAuthoring = lazy(() => import('../authoring/PlanAuthoring'));

export const SHARE_FAILED_TITLE = '공유를 받지 못했어요';
export const SHARE_LINK_ONLY = '목록을 골라 공유하면 바로 Flow가 돼요';

type Step = { kind: 'reading' } | { kind: 'failed' } | { kind: 'pick'; payload: SharePayload } | { kind: 'task'; payload: SharePayload }
  | { kind: 'ask'; payload: SharePayload } | { kind: 'flow'; payload: SharePayload } | { kind: 'done' };

/**
 * 공유 입구 받기 (SHARE-ENTRY v1.1 2절 ②~④): opened by TuToday only for /alpha?from=share while SHARE_TARGET_ON. The share
 * is read once (share-inbox.ts), read like a paste (share-view.ts → readIncoming), and the sheet offers [Flow로 만들기]
 * [부탁 만들기] [내 할 일로] with the default filled. Each goes to the screen that already exists: the Flow screen with the
 * words pasted, the 부탁 링크 sheet, or a one-line task. Nothing leaves the device until 저장 / 링크 만들기.
 */
export default function ShareArrival({ store, today, onDone }: { store: TuStore; today: string; onDone?: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'reading' });
  useEffect(() => {
    let live = true;
    const pending = shareArrivalOnce();
    if (!pending) { setStep({ kind: 'done' }); return; }
    void pending.then(taken => {
      if (!live) return;
      if (!taken) setStep({ kind: 'done' });
      else setStep(taken.ok ? { kind: 'pick', payload: taken.payload } : { kind: 'failed' });
    }, () => { if (live) setStep({ kind: 'failed' }); });
    return () => { live = false; };
  }, []);
  const close = () => { closeShareArrival(); setStep({ kind: 'done' }); onDone?.(); };

  if (step.kind === 'reading' || step.kind === 'done') return null;
  if (step.kind === 'failed') {
    return <div className={s.vars} data-share-arrival="failed"><Sheet title={SHARE_FAILED_TITLE} onClose={close}>
      <div className={a.body}>
        <p className={a.note}>다른 앱에서 한 번 더 공유해 주세요. 글을 복사해 할 일 칸에 붙여 넣어도 돼요.</p>
        <button type="button" className={a.primary} onClick={close} data-share-ok="">확인</button>
      </div>
    </Sheet></div>;
  }
  if (step.kind === 'flow') {
    return <Suspense fallback={null}><FlowFromShare store={store} today={today} payload={step.payload} onClose={close} /></Suspense>;
  }
  if (step.kind === 'ask') {
    return <Suspense fallback={null}><AskFromShare store={store} today={today} payload={step.payload} onClose={close} /></Suspense>;
  }
  if (step.kind === 'task') return <TaskFromShare store={store} today={today} payload={step.payload} onClose={close} />;
  return <PickSheet today={today} payload={step.payload} readOnly={store.readOnly} onClose={close}
    onPick={kind => setStep({ kind, payload: step.payload })} />;
}

function PickSheet({ today, payload, readOnly, onClose, onPick }: {
  today: string; payload: SharePayload; readOnly: boolean; onClose: () => void; onPick: (kind: 'flow' | 'ask' | 'task') => void;
}) {
  const flows = useFlows();
  const view = useMemo(() => shareView(payload, today), [payload, today]);
  const def = view.draft.pick;
  const button = (kind: 'flow' | 'ask' | 'task', label: string, disabled = false) => (
    <button type="button" className={s.pick} data-share-pick={kind} data-default={def === kind ? '' : undefined}
      disabled={disabled} onClick={() => onPick(kind)}>{label}</button>
  );
  return <div className={s.vars} data-share-arrival="pick"><Sheet title="무엇으로 만들까요?" onClose={onClose}>
    <div className={a.body}>
      <div className={s.came} data-share-came="">
        {view.preview.map((line, i) => <span key={i}>{line}</span>)}
        {view.link && <small>{view.link}</small>}
      </div>
      <div className={s.picks}>
        {view.linkOnly
          ? <p className={s.linkOnly} data-share-link-only="">
              <span>{SHARE_LINK_ONLY}</span>
              {view.draft.links[0] && <a href={view.draft.links[0]} target="_blank" rel="noopener noreferrer" data-share-open="">글 열기</a>}
            </p>
          : button('flow', 'Flow로 만들기', readOnly)}
        {button('ask', '부탁 만들기', readOnly || !flows?.links)}
        {button('task', '내 할 일로', readOnly)}
      </div>
      {readOnly && <p className={a.note}>지금은 읽기 전용이라 만들 수 없어요.</p>}
      <p className={a.note}>공유된 글은 이 기기에만 있어요. 저장하거나 링크를 만들 때 고른 칸만 보내요.</p>
    </div>
  </Sheet></div>;
}

function TaskFromShare({ store, today, payload, onClose }: { store: TuStore; today: string; payload: SharePayload; onClose: () => void }) {
  const first = useMemo(() => shareView(payload, today).draft.task, [payload, today]);
  const [title, setTitle] = useState(first.title);
  const [due, setDue] = useState<string | null>(first.due);
  const [memo, setMemo] = useState(first.memo);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (busy) return;
    const task = askTaskOps(store.getTasks(), store.deviceId, { title, due, memo });
    if (!task) { setError('할 일 이름을 적어 주세요.'); return; }
    setBusy(true);
    try { await store.commitOps(task.ops); onClose(); }
    catch { setError('저장하지 못했어요. 잠시 뒤 다시 해 주세요.'); }
    finally { setBusy(false); }
  }
  return <div className={s.vars} data-share-arrival="task"><Sheet title="내 할 일로" onClose={onClose}>
    <div className={a.body}>
      <label className={a.field}><span>할 일</span>
        <input value={title} maxLength={ASK_TITLE_MAX} data-share-title="" onChange={e => setTitle(e.target.value)} /></label>
      <div className={a.field}><span>언제까지</span>
        <div className={a.row}>
          <input type="date" value={due ?? ''} aria-label="언제까지" data-share-due="" onChange={e => setDue(e.target.value || null)} />
          {due && <span className={a.dueWords}>{askDayLabel(due)}까지</span>}
          {due && <button type="button" className={a.textBtn} onClick={() => setDue(null)}>없음</button>}
        </div>
      </div>
      <label className={a.field}><span>메모 (선택)</span>
        <textarea rows={2} value={memo} maxLength={ASK_MEMO_MAX} data-share-memo="" onChange={e => setMemo(e.target.value)} /></label>
      {error && <p className={a.error} role="alert">{error}</p>}
      <button type="button" className={a.primary} disabled={busy || !title.trim() || store.readOnly} data-share-save="" onClick={() => void save()}>
        {busy ? '저장하는 중…' : '저장'}
      </button>
    </div>
  </Sheet></div>;
}

function AskFromShare({ store, today, payload, onClose }: { store: TuStore; today: string; payload: SharePayload; onClose: () => void }) {
  const flows = useFlows();
  const original = useMemo(() => shareView(payload, today).draft.original, [payload, today]);
  if (!flows) return null;
  return <div className={s.vars} data-share-arrival="ask"><AskSheet store={store} flows={flows} today={today} onClose={onClose} initialText={original} /></div>;
}

function FlowFromShare({ store, today, payload, onClose }: { store: TuStore; today: string; payload: SharePayload; onClose: () => void }) {
  const flows = useFlows();
  // The shared title (a blog post name) becomes the plan name; the list lines stay as they came.
  const text = useMemo(() => { const v = shareView(payload, today); return v.title ? setPlanTitle(v.listText, v.title) : v.listText; }, [payload, today]);
  return <PlanAuthoring store={store} today={today} flows={flows} initialText={text} onClose={onClose} />;
}
