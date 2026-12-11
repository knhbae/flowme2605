'use client';
// 따라 하기 고리 A (e): '무엇이 공개되나' 한 쪽. Opened from the finish bar's ⓘ, the send sheet's note and the page's foot.
import { WHAT_IS_PUBLIC, WHAT_IS_PUBLIC_TITLE } from '../../../../lib/flow/task-unit/flow/loopa';
import { SheetHead, SheetSection } from '../today/SheetShell';
import s from './loopa.module.css';

export function WhatIsPublicSheet({ close }: { close: () => void }) {
  return (
    <div className={s.scrim} data-v4-scrim="" onClick={close}>
      <SheetSection close={close} className={s.sheet} role="dialog" aria-modal="true" aria-label={WHAT_IS_PUBLIC_TITLE} data-loopa-what-sheet=""
        onClick={e => e.stopPropagation()}>
        <SheetHead title={WHAT_IS_PUBLIC_TITLE} close={close} />
        <div className={s.body}>
          <div className={s.group}><h3>보이는 것</h3><ul>{WHAT_IS_PUBLIC.shown.map(t => <li key={t}>{t}</li>)}</ul></div>
          <div className={s.group}><h3>보이지 않는 것</h3><ul>{WHAT_IS_PUBLIC.hidden.map(t => <li key={t}>{t}</li>)}</ul></div>
          <div className={s.group}><h3>언제든 할 수 있는 것</h3><ul>{WHAT_IS_PUBLIC.anytime.map(t => <li key={t}>{t}</li>)}</ul></div>
          <div className={s.group}><h3>신고는 이렇게 처리해요</h3><ul>{WHAT_IS_PUBLIC.handling.map(t => <li key={t}>{t}</li>)}</ul></div>
          <p className={s.text}>{WHAT_IS_PUBLIC.guess}</p>
          <p className={s.text}>{WHAT_IS_PUBLIC.maker}</p>
          <button type="button" className={s.secondary} onClick={close}>닫기</button>
        </div>
      </SheetSection>
    </div>
  );
}
