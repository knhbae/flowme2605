'use client';
// 12/4 rule A (mockup subtask-rule-a-v2 s7): 폴더로 만들기 asks first — "‘이사 준비’를 폴더로 만들까요?", what changes (하위 · 날짜 ·
// 마감) and [취소] [폴더로 만들기]. The same shell as MoveConfirmSheet (useSheetClose: focus held inside, Tab stays in, the
// opener gets focus back). Nothing is saved before the button. Loaded with the preview parts (move-v2-drag's kit).
import { useRef, useState } from 'react';
import type { FolderPreview } from '../../../../lib/flow/task-unit/actions/folder-preview';
import { SheetHead, useSheetClose } from '../today/SheetShell';
import sheet from '../today/TuToday.module.css';
import v4 from '../today/TuTodayV4.module.css';
import u from './UnderSheet.module.css';

export function FolderConvertSheet({ preview, go, close, escape = false }: {
  preview: FolderPreview;
  /** Saves; resolves false (or throws) when it could not. */
  go: () => Promise<boolean | void> | boolean | void;
  close: () => void;
  /** TaskActions already closes its sheets on Esc. */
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
    aria-label={preview.title} data-v4-sheet="menu" data-v4-folder-convert="" onClick={e => e.stopPropagation()}>
    <div className={v4.menuTop}><SheetHead title={preview.title} close={close} /></div>
    {preview.lead && <p className={u.lead}>{preview.lead}</p>}
    <div className={u.foot} data-v4-folder-convert-preview="">
      {preview.rows.length > 0 && <dl className={u.impact}>{preview.rows.map(r => <div key={r.key} data-v4-folder-convert-row={r.key}><dt>{r.label}</dt>
        <dd>{r.value}{r.note && <small>{r.note}</small>}</dd></div>)}</dl>}
      <div className={u.pair}>
        <button type="button" className={u.secondary} data-v4-folder-convert-cancel="" onClick={close}>취소</button>
        <button type="button" className={u.primary} data-v4-folder-convert-go="" disabled={busy} onClick={() => void send()}>{preview.button}</button>
      </div>
    </div>
    {error && <p role="alert" className={u.error}>{error}</p>}
  </section></div>;
}
