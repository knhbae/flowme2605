'use client';
// 묶음 3 Codex r1 FIX 3 (12/2): the [고르기] bar's 날짜 and 폴더 first show what changes (날짜·시간, 폴더, 시간표) and one
// primary button, the same look as '다른 할 일 아래로' (UnderSheet, 묶음 5 6번). Nothing is saved before the button.
// Loaded with the preview parts (SelectBarV2 · TaskActions' kit), never on the first load.
import { useRef, useState } from 'react';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import sheet from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import type { UnderPreview } from './under-pick';
import u from './UnderSheet.module.css';

export function MoveConfirmSheet({ title, preview, go, close, escape = false }: {
  title: string; preview: UnderPreview;
  /** Saves; resolves false (or throws) when it could not. */
  go: () => Promise<boolean | void> | boolean | void;
  close: () => void;
  escape?: boolean;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const box = useRef<HTMLElement>(null);
  useSheetClose(close, box, { escape });
  async function send() {
    if (busy) return;
    setBusy(true); setError('');
    try { if ((await go()) === false) setError('저장하지 못했어요. 다시 해 주세요.'); }
    catch { setError('저장하지 못했어요. 다시 해 주세요.'); } finally { setBusy(false); }
  }
  return <div className={sheet.overlay} onClick={close}><section ref={box} className={sheet.sheet + ' ' + v4.menu + ' ' + u.sheet} role="dialog" aria-modal="true"
    aria-label={title} data-v4-sheet="menu" data-v4-move-confirm="" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={title} close={close} /></div>
    <div className={u.foot} data-v4-under-preview="">
      <dl className={u.impact}>{preview.rows.map(r => <div key={r.key} data-v4-under-impact={r.key}><dt>{r.label}</dt><dd>{r.value}{r.note && <small data-v4-under-note="">{r.note}</small>}</dd></div>)}</dl>
      <button type="button" className={u.primary} data-v4-move-go="" disabled={busy} onClick={() => void send()}>{preview.button}</button>
    </div>
    {error && <p role="alert" className={u.error}>{error}</p>}
  </section></div>;
}
