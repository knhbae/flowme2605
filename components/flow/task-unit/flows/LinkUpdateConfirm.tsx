'use client';
import { useRef, useState, type ButtonHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { LINK_UPDATE_COPY, type LinkPending } from '../../../../lib/flow/task-unit/flow/link-update';
import { Sheet } from '../authoring/Sheets';
import s from '../authoring/authoring.module.css';

type Tap = { clientX: number; clientY: number; timeStamp: number };

export function LinkUpdateConfirm({ changed, send, close, openedBy }: {
  changed: number; send: () => void; close: () => void; openedBy?: Tap;
}) {
  // The first answer wins even before React unmounts the sheet. Only the latch survives a re-render.
  const answered = useRef(false);
  const answer = (yes: boolean) => {
    if (answered.current) return;
    answered.current = true;
    close();
    if (yes) send();
  };
  const cancel = () => answer(false);
  const confirm = (event: React.MouseEvent<HTMLButtonElement>) => {
    // On a phone the saved draft button can sit exactly under Send. Ignore the second tap of the
    // opening gesture, without delaying keyboard, assistive or distinct pointer activations.
    if (openedBy && event.detail > 0 && event.timeStamp - openedBy.timeStamp < 400
      && Math.hypot(event.clientX - openedBy.clientX, event.clientY - openedBy.clientY) < 24) return;
    answer(true);
  };
  if (!Number.isSafeInteger(changed) || changed <= 0) return null;
  // Keep Escape and the scrim click from dismissing a second sheet underneath. Sheet owns focus, Tab and back.
  const content = <div className={s.root} style={{ background: 'transparent', zIndex: 200 }}
    onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
    <Sheet title={LINK_UPDATE_COPY.confirm(changed)} onClose={cancel}>
      <div className={s.two}>
        <button type="button" className={s.primary} data-flow-link-confirm="" onClick={confirm}>보내기</button>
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
  const [asked, setAsked] = useState<{ comparison: string; tap?: Tap } | null>(null);
  const allowed = !!pending && !pending.stepsChanged && !pending.unsupportedChange && Number.isSafeInteger(pending.changed)
    && pending.changed > 0 && !button.disabled;
  if (asked && (!allowed || asked.comparison !== JSON.stringify(pending))) setAsked(null);
  return <>
    <button {...button} type="button" aria-haspopup="dialog" disabled={!allowed} onClick={({ detail, clientX, clientY, timeStamp }) =>
      setAsked({ comparison: JSON.stringify(pending), tap: detail ? { clientX, clientY, timeStamp } : undefined })} />
    {asked && allowed && <LinkUpdateConfirm changed={pending.changed} openedBy={asked.tap} send={send} close={() => setAsked(null)} />}
  </>;
}
