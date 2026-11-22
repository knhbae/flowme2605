'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TuTask } from '../../../../lib/flow/task-unit/model/types';
import { doneLine, doneRecord, foldedLine, periodLine, recordKey, showsDoneRecord } from '../../../../lib/flow/task-unit/compute/done-record';
import styles from './DoneRecordCard.module.css';

const foldKey = (folderId: string) => 'flowme:tu:done-record-folded:v1:' + folderId;
function readFold(folderId: string): string | null {
  try { return globalThis.localStorage?.getItem(foldKey(folderId)) ?? null; } catch { return null; }
}
function writeFold(folderId: string, value: string | null) {
  try { if (value === null) globalThis.localStorage?.removeItem(foldKey(folderId)); else globalThis.localStorage?.setItem(foldKey(folderId), value); } catch { /* fold stays for this view only */ }
}

/**
 * today-v4 (V12-4): 끝낸 기록 at the top of a folder page once nothing in it is open. While tasks are still open it
 * shows only when 폴더 메뉴 › Flow로 내기 asks for it (`ask` counts those presses), right before the Flow sheet.
 */
export function DoneRecordCard({ folderId, tasks, readOnly, startDraft, ask }: {
  folderId: string; tasks: readonly TuTask[]; readOnly: boolean; startDraft?: (folderId: string) => void; ask: number;
}) {
  const record = useMemo(() => doneRecord(tasks, folderId), [tasks, folderId]);
  const key = recordKey(record);
  const [folded, setFolded] = useState<string | null>(() => readFold(folderId));
  const [asked, setAsked] = useState(false);
  const card = useRef<HTMLElement>(null), seen = useRef(ask);
  useEffect(() => { setFolded(readFold(folderId)); setAsked(false); }, [folderId]);
  useEffect(() => {
    if (ask === seen.current) return;
    seen.current = ask; setAsked(true);
    requestAnimationFrame(() => card.current?.scrollIntoView({ block: 'nearest' }));
  }, [ask]);
  const finished = showsDoneRecord(record);
  // An open task hides the card; the asked view is only for the Flow로 내기 press it came from.
  if (record.total === 0 || (!finished && !asked)) return null;
  const fold = (value: string | null) => { setFolded(value); writeFold(folderId, value); };
  if (finished && folded === key) return <section ref={card} className={styles.card + ' ' + styles.folded} aria-label="끝낸 기록" data-v12-done-record="folded">
    <button type="button" className={styles.foldRow} aria-expanded={false} onClick={() => fold(null)}>
      <span className={styles.mark} aria-hidden="true">✓</span><b>끝낸 기록</b><span className={styles.sum}>· {foldedLine(record)}</span><span aria-hidden="true" className={styles.chev}>▾</span>
    </button></section>;
  const period = periodLine(record), [count, rest] = doneLine(record);
  return <section ref={card} className={styles.card} aria-label="끝낸 기록" data-v12-done-record={finished ? 'open' : 'asked'}>
    <h3 className={styles.head}><span className={styles.mark} aria-hidden="true">✓</span>끝낸 기록</h3>
    {period && <p className={styles.line}><span className={styles.k}>기간</span><span>{period}</span></p>}
    <p className={styles.line}><span className={styles.k}>끝냄</span><span><b>{count}</b>{rest}</span></p>
    <div className={styles.actions}>
      {startDraft && <button type="button" className={styles.pri} disabled={readOnly} onClick={() => { setAsked(false); startDraft(folderId); }}>Flow로 내기</button>}
      <button type="button" className={styles.sec} onClick={() => { setAsked(false); if (finished) fold(key); }}>접어 두기</button>
    </div>
  </section>;
}
