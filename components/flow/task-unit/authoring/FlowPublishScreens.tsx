'use client';
/**
 * Flow 흐름 v1 (12/1, FLOW-FLOW-v1.md 1·3·7번, style-mockup/flow-flow-v1.html): the 내 Flow 미리보기 (a card's ›) and 공개 전
 * 확인. Both show the Flow the way someone else will read it (FlowMe bar, title, one line, 내 날짜 넣어 보기 asked by the
 * anchor's name, the steps). 공개 전 확인 adds the public facts in two columns and [돌아가기] [확인하고 공개하기] fixed at the
 * bottom; on a wide screen it is one box in the middle (preview left, facts right).
 */
import { useRef, useState } from 'react';
import { useSheet } from '../today/sheet-focus';
import { composingKey } from './ime';
import type { PublishModel } from './publish-model';
import s from './authoring.module.css';

/** "준호가 정리" / "민준이 정리". */
function byLine(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  const hangul = last >= 0xac00 && last <= 0xd7a3;
  return name + (hangul && (last - 0xac00) % 28 !== 0 ? '이' : '가') + ' 정리';
}

/** The reader's first screen in small: `limit` steps, then 나머지 N단계 펼치기. */
export function ReaderPreview({ model, limit = 0, note }: { model: PublishModel; limit?: number; note?: string }) {
  const [all, setAll] = useState(false);
  const shown = !limit || all ? model.rows : model.rows.slice(0, limit);
  const hidden = model.rows.length - shown.length;
  return <div className={s.rprev} data-flow-reader-preview="">
    <div className={s.rbar} aria-hidden="true">FlowMe</div>
    <div className={s.rtitle}>
      <b>{model.title || '제목 없는 Flow'}</b>
      {model.summary && <p>{model.summary}</p>}
      <span className={s.rmeta}>{model.meta}</span>
      {model.author && <span className={s.rmeta}>{byLine(model.author)}</span>}
    </div>
    {model.anchorName && <div className={s.rdate} data-flow-reader-date="">
      <span>내 날짜 넣어 보기{note ? ' · ' + note : ''}</span>
      <div><b>{model.anchorName}</b><span className={s.rdateIn}>날짜 고르기</span></div>
    </div>}
    <ol className={s.rtl}>
      {shown.map((r, i) => <li key={r.key}>
        <span className={s.rnum} aria-hidden="true">{i + 1}</span>
        <div>{r.when && <span className={s.rwhen}>{r.when}</span>}<b>{r.title}</b>{r.count > 0 && <small>할 일 {r.count}개</small>}</div>
      </li>)}
    </ol>
    {hidden > 0 && <button type="button" className={s.rmore} onClick={() => setAll(true)} data-flow-reader-more={hidden}>나머지 {hidden}단계 펼치기 ›</button>}
  </div>;
}

export type MyFlowActions = {
  /** null while the Flow link list has not answered or failed: hide the 공개/비공개 label. */
  published: boolean | null;
  /** Why [공개하기] cannot go on; null when it can. */
  publishBlocked: string | null;
  onPublish: () => void;
  onCopyLink: () => void;
  onEdit: () => void;
  editDisabled: boolean;
  editLabel?: string;
  /** Public pages closed for this account (draft-only, or FLOWME_ALPHA_TU_PUBLIC_LISTING off): [공개하기] is disabled and this
   *  line stays under it (Codex next8 r1 FIX 7: no click-then-toast). */
  closedLine?: string | null;
  /** Listing is off while link publishing (link.create) is open: offer [링크 보내기] instead of disabled [공개하기]. */
  linkOnly?: boolean;
};

/** A 내 Flow card's ›: the Flow as others will see it, with the card's own buttons below. */
export function FlowPreviewScreen({ model, actions, onBack }: { model: PublishModel; actions: MyFlowActions; onBack: () => void }) {
  return <>
    <header className={s.top + ' ' + s.hubTop}>
      <button type="button" className={s.hubBack} onClick={onBack}>‹ Flow</button>
      <h1 className={s.hubTitle}>미리보기</h1>
      {actions.published !== null && (
        <span className={s.pubStatus} data-flow-status={actions.published ? 'published' : 'private'}>{actions.published ? actions.linkOnly ? '링크 공유 중' : '공개 중' : '비공개'}</span>
      )}
    </header>
    <main className={s.main + ' ' + s.hubMain} data-flow-preview="">
      <div className={s.wrap}>
        <p className={s.prevLab}>남에게는 이렇게 보여요</p>
        <ReaderPreview model={model} />
      </div>
    </main>
    <div className={s.bottom}><div className={s.bottomIn + ' ' + s.two}>
      <button type="button" className={s.secBtn} disabled={actions.editDisabled} onClick={actions.onEdit} data-flow-preview-edit="">{actions.editLabel ?? '고치기'}</button>
      {actions.published
        ? <button type="button" className={s.primary} onClick={actions.onCopyLink} data-flow-preview-link="">링크 복사</button>
        : actions.linkOnly
          ? <button type="button" className={s.primary} disabled={!!actions.publishBlocked} onClick={actions.onPublish} data-flow-preview-link-send="">링크 보내기</button>
          : actions.closedLine
            ? <button type="button" className={s.primary} disabled aria-describedby="flow-preview-publish-closed" data-flow-preview-publish="">공개하기</button>
            : <button type="button" className={s.primary} onClick={actions.onPublish} data-flow-preview-publish="">공개하기</button>}
    </div>
    {!actions.published && !actions.linkOnly && actions.closedLine && <p id="flow-preview-publish-closed" className={s.bottomSub} data-flow-publish-closed="">{actions.closedLine}</p>}
    </div>
  </>;
}

function AnchorField({ name, editable, onRename }: { name: string; editable: boolean; onRename: (name: string) => Promise<string | null> }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    const next = value.replace(/\s+/g, ' ').trim();
    if (!next || next === name) { setEditing(false); setError(''); return; }
    setSaving(true);
    const failed = await onRename(next);
    setSaving(false);
    if (failed) setError(failed);
    else { setEditing(false); setError(''); }
  };
  if (!editing) return <dd>{name}{editable && <button type="button" className={s.kvEdit} onClick={() => { setValue(name); setEditing(true); }}
    aria-label="기준일 이름 고치기" data-flow-publish-anchor-edit="">고치기</button>}</dd>;
  return <dd className={s.kvField}>
    <span className={s.kvRow}>
      <input type="text" value={value} maxLength={30} aria-label="기준일 이름" autoFocus enterKeyHint="done"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (composingKey(e)) return;
          if (e.key === 'Enter') { e.preventDefault(); void save(); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(false); setError(''); }
        }} />
      <button type="button" className={s.kvSave} disabled={saving} onClick={() => { void save(); }} data-flow-publish-anchor-save="">{saving ? '저장 중…' : '저장'}</button>
    </span>
    <small>보는 사람에게 "{anchorAsk(value.trim() || name)}"라고 물어요.</small>
    {error && <small role="alert" className={s.kvError}>{error}</small>}
  </dd>;
}

/** "대회 날이 언제인가요?" (the same words as the public page's anchor-name). */
function anchorAsk(name: string): string {
  const last = name.charCodeAt(name.length - 1);
  const hangul = last >= 0xac00 && last <= 0xd7a3;
  return name + (hangul ? ((last - 0xac00) % 28 !== 0 ? '이' : '가') : '은(는)') + ' 언제인가요?';
}

export type PublishConfirmProps = {
  model: PublishModel;
  busy: boolean;
  /** Why it cannot be published now (read only, public pages closed, no draft); null when it can. */
  blocked: string | null;
  onBack: () => void;
  onConfirm: () => void;
  /** The one 고치기 for the words (title, summary, steps): the Flow sheet. */
  onEditWords: (() => void) | null;
  /** Renames the anchor in the draft's plan text; resolves to a message when it could not. */
  onRenameAnchor: (name: string) => Promise<string | null>;
  /** Listing is off while link publishing (link.create) is open: confirm sends a link only, never listing/search. */
  linkOnly?: boolean;
  pastedPlan?: boolean;
};

/** 공개 전 확인: phone = full screen (preview on top, facts below); wide = a box in the middle (preview left, facts right). */
export function PublishConfirm({ model, busy, blocked, onBack, onConfirm, onEditWords, onRenameAnchor, linkOnly = false, pastedPlan = false }: PublishConfirmProps) {
  const box = useRef<HTMLElement>(null);
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside (full screen on a phone: no lift).
  useSheet(box, true, true);
  return <div className={s.pubLayer} data-flow-publish-confirm="" data-flow-publish-link-only={linkOnly ? '' : undefined}>
    <section ref={box} className={s.pubDialog} role="dialog" aria-modal="true" aria-labelledby="flow-publish-title"
      onKeyDown={(e) => { if (e.key === 'Escape' && !composingKey(e)) { e.preventDefault(); onBack(); } }}>
      <header className={s.pubHead}><h1 id="flow-publish-title">{linkOnly ? '링크 보내기' : '공개 전 확인'}</h1>
        <button type="button" className={s.pubX} aria-label="닫기" onClick={onBack}>✕</button></header>
      <div className={s.pubBody}>
        <div className={s.pubLeft}>
          <p className={s.prevLab}>남에게는 이렇게 보여요</p>
          <div className={s.pubPhonePrev}><ReaderPreview model={model} limit={2} note="보는 사람이 넣는 칸" /></div>
          <div className={s.pubWidePrev}><ReaderPreview model={model} note="보는 사람이 넣는 칸" /></div>
        </div>
        <div className={s.pubRight}>
          <p className={s.prevLab}>{linkOnly ? '보내는 정보' : '공개 정보'}</p>
          <dl className={s.kv} data-flow-publish-fields="">
            <dt>제목</dt><dd>{model.title || '제목 없는 Flow'}{onEditWords && <button type="button" className={s.kvEdit} onClick={onEditWords}
              aria-label="제목과 내용 고치기" data-flow-publish-edit="">고치기</button>}</dd>
            <dt>보이는 이름</dt><dd>{model.author || '표시 안 함'}</dd>
            {model.anchorName && <><dt>기준일 이름</dt><AnchorField key={model.anchorName} name={model.anchorName} editable={model.anchorEditable} onRename={onRenameAnchor} /></>}
            <dt>단계·할 일</dt><dd>{model.stepCount}단계 · 할 일 {model.taskCount}개</dd>
            <dt>반복</dt><dd>{model.repeatCount ? model.repeatCount + '개' : '없음'}</dd>
            {pastedPlan ? <><dt>함께 보내는 내용</dt><dd>계획에 적은 메모, 하위 할 일, 주의 사항, 출처</dd></> : <><dt>출처</dt><dd>{model.links.length ? <>고른 링크 {model.links.length}개
              <ul className={s.kvLinks}>{model.links.map((l) => <li key={l.url}>{l.label}</li>)}</ul></> : '없음'}</dd></>}
            <dt>보는 사람</dt><dd>{linkOnly ? '링크를 아는 사람만 (검색 비노출)' : '링크가 있는 누구나'}</dd>
            <dt>안 보이는 것</dt><dd>{pastedPlan ? '내가 고른 기준 날, 기록, 끝낸 날' : '내 메모, 기록, 끝낸 날'}</dd>
          </dl>
          <p className={s.pubNote}>{linkOnly ? '링크를 아는 사람만 볼 수 있어요. 검색에는 안 나와요.' : '공개하면 지금 모습으로 굳어요. 고친 뒤 다시 내면 새 판이 돼요.'}</p>
          {blocked && <p className={s.pubNote} role="status" data-flow-publish-blocked="">{blocked}</p>}
        </div>
      </div>
      <footer className={s.pubFoot}>
        <button type="button" className={s.secBtn} onClick={onBack}>돌아가기</button>
        <button type="button" className={s.primary} disabled={busy || !!blocked} onClick={onConfirm} data-flow-publish-confirm-go=""
          data-flow-publish-link-go={linkOnly ? '' : undefined}>
          {linkOnly ? (busy ? '링크를 만드는 중…' : '링크 보내기') : (busy ? '공개하는 중…' : '확인하고 공개하기')}</button>
      </footer>
    </section>
  </div>;
}
