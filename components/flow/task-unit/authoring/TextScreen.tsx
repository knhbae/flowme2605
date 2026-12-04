'use client';
/**
 * 글로 쓰기: the plan as plain text. What is typed or pasted (-, •, 1., ☐, ## …) is kept exactly as written; the finished
 * view reads it. Helper buttons put a line of the grammar under the cursor's line (no auto-conversion, no "/" menu).
 */
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { isBlankPlanText } from '../../../../lib/flow/task-unit/authoring/drafts';
import { normalizeText } from '../../../../lib/flow/task-unit/authoring/plan-doc';
import type { SaveState } from './PlanScreen';
import s from './authoring.module.css';

const SAMPLE = ['해외 출장 준비', '기준 날: 출발 날', '2주 전 · 비자와 예약 챙기기', '  전날 짐 싸기'].join('\n');
const GRAMMAR = [
  '첫 줄: 계획 이름',
  '기준 날: 시험 날 / 기준 날: 시작하는 날 / 매년 달력 / 기준 없음',
  '단계: 맨 앞에서 (예: 2주 전 · 자료 모으기, 운영체제 · 12월 14일)',
  '할 일: 두 칸 들여 (예:   전날 짐 싸기,   주 3회 걷기)',
  '세부 정보: 네 칸 들여 "이름: 값" (시각·장소·알림·준비물·비용·주의 …)',
  '[선택] 을 앞에 붙이면 넣을 때 고를 수 있어요.',
].join('\n');

export function TextScreen({ text, paste, saveState, onChange, onDone }: {
  text: string; paste: boolean; saveState: SaveState; onChange: (text: string) => void;
  /** ‹ (no text) or [완성 화면] (the text as written, for the screen to read: Codex next1 r1 FIX 2). */
  onDone: (text?: string) => void;
}) {
  // 적어 둔 글 붙여 넣기 on an empty plan: keep only the name line, so the pasted text (with its own 기준 or ## lines) starts
  // on a line of its own instead of being glued to "기준 없음".
  const [value, setValue] = useState(() => {
    if (!paste || !isBlankPlanText(text)) return text;
    const name = text.split('\n')[0].trim();
    return name ? name + '\n' : '';
  });
  const ref = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const commit = (next: string) => onChange(normalizeText(next));
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (paste) {
      if (el.value !== text) commit(el.value);
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    // Runs once for this screen; `text` and `commit` are the values it opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paste]);
  const insertLine = (line: string, select: [number, number]) => {
    const el = ref.current;
    if (!el) return;
    const v = el.value;
    const caret = el.selectionEnd ?? v.length;
    const lineEnd = v.indexOf('\n', caret);
    const at = lineEnd < 0 ? v.length : lineEnd;
    const prefix = at === 0 && v === '' ? '' : '\n';
    const next = v.slice(0, at) + prefix + line + v.slice(at);
    // Within the tap itself (no timer), so the phone keeps the keyboard and the placeholder words are selected to type over.
    flushSync(() => setValue(next));
    commit(next);
    const startAt = at + prefix.length;
    el.focus();
    el.setSelectionRange(startAt + select[0], startAt + select[1]);
  };
  const keepFocus = (e: ReactMouseEvent) => e.preventDefault();
  return <>
    <header className={s.top}>
      <button type="button" className={s.back} aria-label="완성 화면으로" onClick={() => onDone()}>‹</button>
      <h1>글로 쓰기</h1>
      {saveState !== 'new' && <span className={s.badge} data-state={saveState} role="status">{saveState === 'failed' ? '저장 못 함' : '저장됨'}</span>}
    </header>
    <main className={s.main} data-plan-text="">
      <div className={s.wrap}>
        {paste && <p className={s.note}>노션·메모장 글을 아래에 붙여 넣으세요. -, •, 1., ☐, ## 는 그대로 두어도 돼요.</p>}
        <div className={s.helpers} role="group" aria-label="줄 넣기">
          <button type="button" className={s.tool} onMouseDown={keepFocus} onClick={() => insertLine('새 단계', [0, 4])}>＋ 단계</button>
          <button type="button" className={s.tool} onMouseDown={keepFocus} onClick={() => insertLine('  할 일', [2, 5])}>＋ 할 일</button>
          <button type="button" className={s.tool} onMouseDown={keepFocus} onClick={() => insertLine('    장소: ', [4, 6])}>＋ 항목</button>
        </div>
        <label className={s.sr} htmlFor="plan-raw">계획 글</label>
        <textarea ref={ref} id="plan-raw" className={s.textArea} value={value} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          onChange={(e) => { setValue(e.target.value); if (!composing.current) commit(e.target.value); }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={(e) => { composing.current = false; commit(e.currentTarget.value); }}
          onBlur={(e) => commit(e.currentTarget.value)} />
        <details className={s.howTo}>
          <summary>글 적는 법 · 4줄 예시 보기</summary>
          <pre>{SAMPLE}</pre>
          <pre>{GRAMMAR}</pre>
        </details>
      </div>
    </main>
    <div className={s.bottom}><div className={s.bottomIn}>
      <button type="button" className={s.primary} onClick={() => { const v = ref.current?.value ?? value; commit(v); onDone(normalizeText(v)); }} data-plan-finished="">완성 화면</button>
    </div></div>
  </>;
}
