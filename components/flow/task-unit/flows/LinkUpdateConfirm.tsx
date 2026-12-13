'use client';
import { useRef, useState, type ButtonHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { LINK_UPDATE_COPY, type LinkPending } from '../../../../lib/flow/task-unit/flow/link-update';
import { Sheet } from '../authoring/Sheets';
import s from '../authoring/authoring.module.css';

export function LinkUpdateConfirm({ changed, send, close }: { changed: number; send: () => void; close: () => void }) {
  // The first answer wins even before React unmounts the sheet. Only the latch survives a re-render.
  const answered = useRef(false);
  const answer = (yes: boolean) => {
    if (answered.current) return;
    answered.current = true;
    close();
    if (yes) send();
  };
  const cancel = () => answer(false);
  if (!Number.isSafeInteger(changed) || changed <= 0) return null;
  // Keep Escape and the scrim click from dismissing a second sheet underneath. Sheet owns focus, Tab and back.
  const content = <div className={s.root} style={{ background: 'transparent', zIndex: 200 }}
    onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <Sheet title={LINK_UPDATE_COPY.confirm(changed)} onClose={cancel}>
      <div className={s.two}>
        <button type="button" className={s.primary} data-flow-link-confirm="" onClick={() => answer(true)}>보내기</button>
        <button type="button" className={s.secBtn} data-flow-link-cancel="" data-sheet-start="" onClick={cancel}>취소</button>
      </div>
    </Sheet>
  </div>;
  return typeof document === 'undefined' ? content : createPortal(content, document.body);
}

/** Keep the comparison mounted behind the question. A changed comparison needs a fresh tap. */
export function LinkUpdateButton({ pending, send, ...button }: ButtonHTMLAttributes<HTMLButtonElement> & {
  pending: LinkPending | null; send: () => void;
}) {
  const [asked, setAsked] = useState<string | null>(null);
  const allowed = !!pending && !pending.stepsChanged && !pending.nonTextChanged && Number.isSafeInteger(pending.changed)
    && pending.changed > 0 && !button.disabled;
  if (asked && (!allowed || asked !== JSON.stringify(pending))) setAsked(null);
  return <>
    <button {...button} type="button" aria-haspopup="dialog" disabled={!allowed} onClick={() => setAsked(JSON.stringify(pending))} />
    {asked && allowed && <LinkUpdateConfirm changed={pending.changed} send={send} close={() => setAsked(null)} />}
  </>;
}
