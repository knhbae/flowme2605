import { lazy, Suspense, useState } from 'react';
import type { SentFlowItem } from '../../../../lib/flow/task-unit/compute/sent-list';
import type { OwnedFlow } from '../../../../lib/flow/task-unit/flow/api';
import { planTextOf } from '../../../../lib/flow/task-unit/flow/folder-to-flow';
import type { FlowDraft, FlowDraftV14 } from '../../../../lib/flow/task-unit/flow/types';
import { linkPending } from '../../../../lib/flow/task-unit/flow/link-update';
import { LinkUpdateButton } from '../flows/LinkUpdateConfirm';
import { Sheet } from '../authoring/Sheets';
import author from '../authoring/authoring.module.css';
import { FlowContext, type FlowAccess, type FlowLinks } from '../flows/FlowContext';
import { sameAddressBlock, type SentSource } from './sent-source';
import s from './SentList.module.css';

const FlowSendSheet = lazy(() => import('../flows/FlowSendSheet'));
export type FlowAction = 'edit' | 'choose' | 'source' | 'saved';

function savedPayload(draft: NonNullable<OwnedFlow['draft']>) {
  // Keep the complete v1.4 shape (anchors, section keys, fixed days). Never send version metadata.
  const { versionId, number, savedAt, ...data } = draft;
  return data;
}

type Props = {
  item: SentFlowItem; mode: FlowAction; source?: SentSource; flows: FlowAccess; today: string;
  toast: (message: string) => void; openSource: (id: string, task?: boolean) => void; close: () => void;
};

export function SentFlowDialog({ item, mode, source, flows, today, toast, openSource, close }: Props) {
  const [step, setStep] = useState(mode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const head = flows.state?.flows.find(f => f.id === item.flowId);
  const saved = flows.state?.flows.find(f => f.id === item.savedId);
  const [base] = useState(saved);
  const [draft, setDraft] = useState(() => base?.draft && savedPayload(base.draft));
  const links = flows.links;
  const stale = !head || head.seq !== item.seq || base?.seq !== saved?.seq;
  const quit = () => { if (!busy) close(); };
  const message = '다른 기기에서 내용이 바뀌었어요. 목록에서 다시 확인해 주세요.';
  if (!source || !head?.published || !links || stale && step !== 'edit') {
    return <Sheet title="다시 확인해 주세요" onClose={quit}>{source ? message : '원본을 찾지 못했어요.'}</Sheet>;
  }
  const was = head.published;
  const onLinkSent = (text: string) => { close(); toast(text); };
  const fail = (message: string) => ({ ok: false as const, message });
  const update = async (id: string, next: FlowDraftV14) => {
    if (!links.update || id !== item.flowId || stale || item.archived) return fail(message);
    const block = sameAddressBlock(was, next);
    if (block) return fail(block);
    return links.update(id, next);
  };
  const create: FlowLinks['create'] = async (id, next) => {
    if (!item.archived || id !== item.source || links.find(id)) return fail(message);
    const reply = await links.create(id, next);
    if (reply.ok && (reply.link.flowId === item.flowId || reply.link.ask)) return fail(message);
    return reply;
  };

  if (step === 'source' && source.draft) {
    // The existing sheet owns preview, exclusion switches, the change screen and all outgoing fields.
    // The sheet calls sendLinkUpdate once, including confirmation and reply validation.
    return <div className={author.flowSheetHost}>
      <FlowContext.Provider value={{ ...flows, links: { ...links, update, create } }}>
        <Suspense fallback={<p role="status">보낼 내용을 불러오고 있어요.</p>}>
          <FlowSendSheet {...source.props} today={today} close={close} onOpenFolder={openSource} onLinkSent={onLinkSent}
            initialSubSheet={item.archived ? 'none' : 'link-done'} />
        </Suspense>
      </FlowContext.Provider>
    </div>;
  }
  if (step === 'choose' || !draft || !base || step === 'source') {
    return <Sheet title="고친 곳 보기" onClose={quit}>
      <p>{!source.draft ? '원본과 비교하지 못했어요. 저장한 내용은 그대로 남아 있어요.' :
        '어떤 내용을 보낼까요? 선택하지 않은 내용은 그대로 남아요.'}</p>
      <div className={s.choices}>
        {source.draft && <button type="button" onClick={() => setStep('source')}>원본 확인 · {source.draft.title}</button>}
        {draft && <button type="button" onClick={() => setStep('saved')}>저장한 초안 확인 · {draft.title}</button>}
        {draft && <button type="button" onClick={() => setStep('edit')}>이어서 고치기</button>}
        <button type="button" onClick={() => openSource(item.source, !!source.props.taskId)}>원본 열기</button>
      </div>
    </Sheet>;
  }

  async function persist(data: FlowDraft) {
    if (!flows.saveDraft || busy || stale) return;
    setBusy(true);
    try {
      const result = await flows.saveDraft!(item.source, data, base, () => {});
      if (result) { close(); toast('초안을 저장했어요'); }
      else setError('저장하지 못했어요. 쓴 내용과 연결 상태를 확인해 주세요.');
    } finally { setBusy(false); }
  }
  async function sendSaved(data: FlowDraft) {
    if (busy) return;
    setBusy(true);
    try {
      const result = item.archived ? await create(item.source, data)
        : await (await import('../flows/FlowSendSheet')).sendLinkUpdate(was, data, update, onLinkSent);
      if (!result) return;
      if (!result.ok) setError(result.message);
      else if (item.archived) { close(); toast('새 주소를 만들었어요. 링크를 복사해 보내 주세요.'); }
    } catch { setError('보내지 못했어요. 연결을 확인해 주세요.'); }
    finally { setBusy(false); }
  }
  const editing = step === 'edit';
  const block = !editing && !item.archived && sameAddressBlock(was, draft);
  return <Sheet title={editing ? '이어서 고치기' : '저장한 초안 확인'} onClose={quit}>
    <div className={s.draft}>
      {editing ? <label>제목<input value={draft.title} maxLength={100} onChange={e => setDraft({ ...draft, title: e.target.value })} /></label> : <b>{draft.title}</b>}
      {editing ? draft.steps.map((line, i) => <div key={line.id}>
        <label>{i + 1}단계<input value={line.title} onChange={e => setDraft({ ...draft,
          steps: draft.steps.map((l, n) => n === i ? { ...l, title: e.target.value } : l) })} /></label>
        {line.description && <p>{line.description}</p>}
        {line.subchecks.map(c => <p key={c.id}>· {c.title}</p>)}
      </div>) : <>
        <p>{[draft.summary, draft.authorLabel, draft.source.label, draft.source.url].filter(Boolean).join(' · ')}</p>
        <p>{planTextOf(draft)}</p>
        {draft.planText && <p>{draft.planText}</p>}
        {draft.page && <p>{[draft.page.check, draft.page.warn, draft.page.where, draft.page.left, draft.page.checkedOn,
          draft.page.cover?.label].filter(Boolean).join(' · ')}</p>}
      </>}
      {block && <p>{block}</p>}
      {(error || stale) && <p role="alert">{stale ? message : error}</p>}
      <div className={s.actions}>
        {editing ? <button type="button" className={s.primary} disabled={busy || stale || !flows.saveDraft ||
          !draft.title.trim() || draft.steps.some(l => !l.title.trim())} onClick={() => void persist(draft)}>초안 저장</button> :
          item.archived ? <button type="button" className={s.primary} disabled={busy || stale} onClick={() => void sendSaved(draft)}>
            새 주소로 다시 보내기</button> :
          <LinkUpdateButton key={was.versionId} className={s.primary} disabled={busy || !!block || stale || !links.update}
            pending={linkPending(was, draft)} send={() => void sendSaved(draft)}>고친 내용 보내기</LinkUpdateButton>}
      </div>
    </div>
  </Sheet>;
}
