'use client';
/**
 * Shared clipboard helper and manual copy fallback dialog (F2 FlowSendSheet + F4 PublicV14Page).
 * Never imported on the app's first load (only from lazy FlowSendSheet and /f PublicV14Page).
 */
import { useEffect, useRef } from 'react';
import { SheetHead, SheetSection } from '../today/SheetShell';
import s from './PlanCopyFallback.module.css';

export async function defaultCopyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback.
  }
  try {
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export type PlanCopyFallbackProps = {
  text: string;
  onClose: () => void;
  onRetry: () => void;
  /** Optional data-attribute tag so F2 and F4 sheets can identify themselves cleanly. */
  sheetId?: string;
};

export function PlanCopyFallback({
  text,
  onClose,
  onRetry,
  sheetId = 'flow-send-copy-fallback',
}: PlanCopyFallbackProps) {
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (areaRef.current) {
      areaRef.current.focus();
      areaRef.current.select();
    }
  }, []);

  return (
    <div className={s.scrim} data-v4-scrim="" onClick={onClose}>
      <SheetSection
        close={onClose}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-label="계획 글 직접 복사"
        data-flow-send-copy-fallback=""
        data-v4-sheet={sheetId}
        onClick={e => e.stopPropagation()}
      >
        <SheetHead title="계획 글 복사" close={onClose} />
        <p className={s.sub}>자동 복사에 실패했어요. 아래 글을 그대로 복사해 주세요.</p>
        <div className={s.sbody}>
          <textarea
            ref={areaRef}
            className={s.area}
            readOnly
            aria-label="복사할 계획 글"
            value={text}
            onFocus={e => e.currentTarget.select()}
            onClick={e => e.currentTarget.select()}
          />
        </div>
        <div className={s.sfoot}>
          <div className={s.frow}>
            <button type="button" className={`${s.btn} ${s.btnS}`} onClick={onClose}>
              돌아가기
            </button>
            <button type="button" className={`${s.btn} ${s.btnP}`} onClick={onRetry}>
              다시 복사
            </button>
          </div>
        </div>
      </SheetSection>
    </div>
  );
}
