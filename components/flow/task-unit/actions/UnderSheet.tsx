'use client';
// 묶음 5 (DETAIL-MOVE-v1 6번, mockup detail-move-v1.html ⑥): '다른 할 일 아래로'. A pick sheet (same day and same folder first,
// repeats disabled with the reason) → what changes (날짜·시간, 폴더, 시간표) → one primary button → the shared 5-second notice
// with 되돌리기. The menu's row and the [고르기] bar's 하위로 both open it. A task with subtasks is blocked (결정 #7).
// Loaded with the preview parts (through move-v2-drag's kit or SelectBarV2), never on the first load.
import { useRef, useState, useSyncExternalStore } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import { snack } from '../today/preview-context';
import sheet from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import { UNDER_SHOWN, underCandidates, underCommand, underPreview, underQuestion } from './under-pick';
import { UNDER_BLOCK, UNDER_LABEL, underBlocked } from './under-words';
import u from './UnderSheet.module.css';

export function UnderSheet({ store, ids, currentIds, close, done, escape = false, initialTarget = null }: {
  store: TuStore; ids: readonly string[]; currentIds?: () => string[]; close: () => void;
  /** After the move was saved (the [고르기] bar clears its choice); default: close. */
  done?: () => void;
  /** TaskActions already closes its sheets on Esc. */
  escape?: boolean;
  /** A task already chosen (static render checks). */
  initialTarget?: string | null;
}) {
  const tasks = useSyncExternalStore(store.subscribe, store.getTasks, store.getTasks);
  const [query, setQuery] = useState(''), [target, setTarget] = useState<string | null>(initialTarget);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box, { escape });
  const blocked = underBlocked(tasks, ids);
  const all = blocked ? [] : underCandidates(store, ids, query);
  const enabled = all.filter(c => c.kind === 'task');
  const shown = [...(query.trim() ? enabled : enabled.slice(0, UNDER_SHOWN)), ...all.filter(c => c.kind === 'repeat')];
  const chosen = target && enabled.some(c => c.id === target) ? target : null;
  const preview = chosen ? underPreview(store, ids, chosen) : null;
  async function move() {
    if (!chosen || busy || store.readOnly) return;
    setError('');
    let command;
    const live = currentIds?.() ?? ids;
    if (!live.length) return;
    try { command = underCommand(store, live, chosen, localToday()); } catch (e) { setError(e instanceof RangeError ? e.message : '옮기지 못했어요.'); return; }
    if (!command) { setError('그 할 일 아래로는 넣을 수 없어요.'); return; }
    setBusy(true);
    try {
      await store.commitOps(command.ops);
      snack(command.snack);
      (done ?? close)();
    } catch { setError('저장하지 못했어요. 다시 해 주세요.'); } finally { setBusy(false); }
  }
  return <div className={sheet.overlay} onClick={close}><section ref={box} className={sheet.sheet + ' ' + v4.menu + ' ' + u.sheet} role="dialog" aria-modal="true"
    aria-label={UNDER_LABEL} data-v4-sheet="menu" data-v4-under="" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={UNDER_LABEL} close={close} /></div>
    {blocked ? <p role="alert" className={u.block} data-v4-under-block="">{UNDER_BLOCK}</p> : <>
      <p className={u.lead}>{underQuestion(store, ids)}</p>
      <input type="search" className={u.find} placeholder="할 일 찾기" aria-label="할 일 찾기" value={query} enterKeyHint="search"
        onChange={e => setQuery(e.target.value)}
        // Korean IME: Enter while composing only confirms the word; Enter otherwise sends nothing (there is no form).
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) e.preventDefault(); }} />
      <div className={u.gl}>같은 날 · 같은 폴더 먼저</div>
      <div className={u.list} role="list">
        {shown.map(c => c.kind === 'task'
          ? <button type="button" role="listitem" key={c.id} className={u.row} data-v4-under-pick={c.id} aria-pressed={chosen === c.id}
            onClick={() => { setError(''); setTarget(c.id); }}><b>{c.title}</b><span>{c.meta}</span></button>
          : <button type="button" role="listitem" key={'r' + c.id} className={u.row} data-v4-under-repeat={c.id} disabled><b>↻ {c.title}</b><span>{c.why}</span></button>)}
        {!shown.length && <p className={u.empty}>{query.trim() ? '찾는 할 일이 없어요.' : '옮길 수 있는 할 일이 없어요.'}</p>}
      </div>
      {preview && <div className={u.foot} data-v4-under-preview="">
        <dl className={u.impact}>{preview.rows.map(r => <div key={r.key} data-v4-under-impact={r.key}><dt>{r.label}</dt><dd>{r.value}{r.note && <small data-v4-under-note="">{r.note}</small>}</dd></div>)}</dl>
        <button type="button" className={u.primary} data-v4-under-go="" disabled={busy || store.readOnly} onClick={() => void move()}>{preview.button}</button>
      </div>}
    </>}
    {error && <p role="alert" className={u.error}>{error}</p>}
  </section></div>;
}
