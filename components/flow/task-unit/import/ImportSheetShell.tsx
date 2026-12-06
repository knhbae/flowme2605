'use client';
/**
 * v1.4 가져오기·붙여 넣기 시트 뼈대.
 * PARTS-RULES-v1.md 2-1: 손잡이 36×4, 제목(18/26 굵게) + ✕(44×44, 이름 '닫기', 글자 '닫기' 버튼 없음),
 * 몸통만 밀리고(tuImp14-sbody) 주 버튼은 아래에 붙음(tuImp14-sfoot).
 * 닫기: ✕, 덮개 누르기, 머리 아래로 쓸기(72px), Esc(맨 위 시트만, 조합 중 제외).
 * CSS 모듈에 의존하지 않아 단위 테스트에서 로더 없이 바로 렌더할 수 있다.
 */
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { ImportIcon } from './ImportIcons';
import { useSheet } from '../today/sheet-focus';
import { useBackLayer } from '../today/back-layers';

const SWIPE_CLOSE_PX = 72;
const SWIPE_HEAD_PX = 64;
const escStack: symbol[] = [];

function useImportSheetClose(
  close: () => void,
  box: RefObject<HTMLElement | null>,
  escape: boolean,
) {
  const latest = useRef(close);
  latest.current = close;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const id = Symbol('import-sheet');
    if (escape) escStack.push(id);

    const onKey = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.defaultPrevented ||
        escStack[escStack.length - 1] !== id
      ) {
        return;
      }
      e.preventDefault();
      latest.current();
    };

    const el = box.current;
    let start: { x: number; y: number; pointer: number } | null = null;
    const onDown = (e: PointerEvent) => {
      if (!el || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.clientY - el.getBoundingClientRect().top > SWIPE_HEAD_PX && !target?.closest('[data-v4-sheet-head]')) return;
      start = { x: e.clientX, y: e.clientY, pointer: e.pointerId };
    };
    const onMove = (e: PointerEvent) => {
      if (!el || !start || e.pointerId !== start.pointer) return;
      const dy = e.clientY - start.y;
      el.style.transform = dy > 0 && Math.abs(e.clientX - start.x) < dy ? `translateY(${dy}px)` : '';
    };
    const onUp = (e: PointerEvent) => {
      if (!el || !start || e.pointerId !== start.pointer) return;
      const dy = e.clientY - start.y;
      const dx = e.clientX - start.x;
      const shut = dy > SWIPE_CLOSE_PX && Math.abs(dx) < dy;
      start = null;
      el.style.transform = '';
      if (shut) latest.current();
    };

    if (escape) window.addEventListener('keydown', onKey);
    el?.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      el?.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const at = escStack.indexOf(id);
      if (at >= 0) escStack.splice(at, 1);
    };
  }, [box, escape]);
}

export type ImportSheetShellProps = {
  title: ReactNode;
  sub?: ReactNode;
  close: () => void;
  children: ReactNode;
  foot?: ReactNode;
  tall?: boolean;
  /** 'modal'은 덮개 위 아래 시트(기본), 'inline'은 이미 시트/패널 안에 넣을 때. */
  presentation?: 'modal' | 'inline';
  sheetKind?: string;
  label?: string;
};

export function ImportSheetShell({
  title,
  sub,
  close,
  children,
  foot,
  tall = false,
  presentation = 'modal',
  sheetKind = 'import-v14',
  label,
}: ImportSheetShellProps) {
  const box = useRef<HTMLElement>(null);
  useImportSheetClose(close, box, presentation === 'modal');
  // 부품 규칙 시트 (today/sheet-focus): focus as it opens, Tab inside, on the keyboard (a modal only).
  useSheet(box, presentation === 'modal');
  useBackLayer(box, close, presentation === 'modal');

  const sheetClass =
    (presentation === 'modal' ? 'tuImp14-sheet' : 'tuImp14-inlineSheet') +
    (tall ? ' tuImp14-sheet-tall' : '') +
    (foot ? ' tuImp14-hasf' : '');

  if (presentation === 'inline') {
    return (
      <div className="tuImp14-scope" data-v4-sheet-inline={sheetKind}>
        <div className={sheetClass}>
          {sub && <div className="tuImp14-sub">{sub}</div>}
          <div className="tuImp14-sbody" data-v4-sheet-body="">
            {children}
          </div>
          {foot && (
            <div className="tuImp14-sfoot" data-imp14-foot="">
              {foot}
            </div>
          )}
        </div>
      </div>
    );
  }

  const dialog = (
    <section
      ref={box}
      className={sheetClass}
      role="dialog"
      aria-modal="true"
      aria-label={label ?? (typeof title === 'string' ? title : '가져오기 미리 보기')}
      data-v4-sheet={sheetKind}
      onClick={(e) => e.stopPropagation()}
    >
      <div data-v4-sheet-head="">
        <div className="tuImp14-handle" aria-hidden="true" />
        <div className="tuImp14-shh">
          <h2 className="tuImp14-t2">{title}</h2>
          <button
            type="button"
            className="tuImp14-x"
            aria-label="닫기"
            data-v4-sheet-x=""
            onClick={close}
          >
            <ImportIcon name="x" />
          </button>
        </div>
      </div>
      {sub && <div className="tuImp14-sub">{sub}</div>}
      <div className="tuImp14-sbody" data-v4-sheet-body="">
        {children}
      </div>
      {foot && (
        <div className="tuImp14-sfoot" data-imp14-foot="">
          {foot}
        </div>
      )}
    </section>
  );

  return (
    <div className="tuImp14-scope">
      <div className="tuImp14-scrim" data-v4-scrim="" onClick={close}>
        {dialog}
      </div>
    </div>
  );
}
