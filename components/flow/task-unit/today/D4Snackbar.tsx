'use client';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { localToday } from '../../../../lib/flow/task-unit/compute/dates';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { SNACK_EVENT, type RecordSubmission, type Snack } from './preview-context';
import d4 from './TodayD4.module.css';

/** "되돌리기" for 5 s after a change; 보기 goes to the day it touched. Undoing a done tick offers 다시 끝내기. */
type Shown = Snack & { n: number };
export function D4Snackbar({ store, view }: { store: TuStore; view: (day: string) => void }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [expired,setExpired]=useState(0);
  const n = useRef(0);
  useEffect(() => {
    const on = (e: Event) => { const s = (e as CustomEvent<Snack>).detail; if (s) setShown({ ...s, n: ++n.current }); };
    window.addEventListener(SNACK_EVENT, on);
    return () => window.removeEventListener(SNACK_EVENT, on);
  }, []);
  const records = shown?.record?.parts;
  const readReceipts = () => records?.map(p => p.cmdId ? store.getCommandReceipt(p.cmdId) ?? 'pending' : 'rejected').join(',') ?? '';
  const receipts = useSyncExternalStore(store.subscribeStatus, readReceipts, readReceipts);
  const waiting=receipts.split(',').includes('pending');
  useEffect(()=>{
    if(!shown || !waiting)return;
    const timer=setTimeout(()=>setExpired(shown.n),15000);
    return ()=>clearTimeout(timer);
  },[shown,waiting]);
  const results = receipts ? receipts.split(',').map(r=>r==='pending' && expired===shown?.n?'unknown':r) : [];
  const pending = results.includes('pending');
  useEffect(() => {
    if (!shown || pending) return;
    const ms = shown.duration ?? 5000;
    const t = setTimeout(() => setShown(old => old?.n === shown.n ? null : old), ms);
    return () => clearTimeout(t);
  }, [shown, pending, receipts]);
  if (!shown) return null;
  const s = shown;
  const undo = () => {
    setShown(null);
    const target = s.undo === 'last' ? undefined : s.undo;
    if (s.record) {
      const parts = s.record.parts.map((part, i) => ({ part, result: results[i] })).reverse();
      void (async () => {
        const inverses: RecordSubmission[] = [];
        for (const { part, result } of parts) {
          if (result !== 'applied') continue;
          let cmdId: string | undefined;
          try { await store.undo({ firstOpId: part.firstOpId }, id => { cmdId = id; }); }
          catch { /* A later local change can make this command unavailable. */ }
          inverses.push({ ...part, cmdId });
        }
        setShown({ n: ++n.current, text: '', record: { undo: true, parts: inverses } });
      })();
      return;
    }
    void store.undo(target).then(() => {
      const redo = s.redoDone;
      setShown({ text: '되돌렸어요', n: ++n.current, ...(redo ? { action: { label: '다시 끝내기', run: () => { void store.setDone(redo, true, localToday()); } } } : {}) });
    }, () => setShown({ text: '되돌리지 못했어요', n: ++n.current }));
  };
  const action = s.action;
  const canUndo = s.record ? !s.record.undo && !pending && results.includes('applied') : !!s.undo;
  const text = s.record ? recordReceiptText(s.record.parts, results, s.record.undo) : s.text;
  return <div className={d4.snack} role="status" aria-live="polite" data-v4-snack="" data-record-receipts={s.record ? '' : undefined} key={s.n}>
    <div className={d4.snackBody}>
      <div className={d4.snackMain}><span>{text}</span>
        {s.view && <><span aria-hidden="true"> · </span><button type="button" onClick={() => { setShown(null); view(s.view!); }}>보기</button></>}
        {action && <><span aria-hidden="true"> · </span><button type="button" onClick={() => { setShown(null); action.run(); }}>{action.label}</button></>}</div>
      {s.sub && <div className={d4.snackSub}>{s.sub}</div>}
      {s.subLink && <div className={d4.snackSub}>{s.subLink.prefix}<button type="button" className={d4.snackSubLink} onClick={() => { setShown(null); s.subLink!.run(); }}>{s.subLink.label}</button></div>}
    </div>
    {canUndo && !store.readOnly && <button type="button" className={d4.snackUndo} onClick={undo}>되돌리기</button>}
    {canUndo && <span className={d4.snackBar} aria-hidden="true" />}
  </div>;
}

export function recordReceiptText(parts: readonly RecordSubmission[], results: readonly string[], undo: boolean) {
  if (results.includes('pending')) return undo ? '되돌리기 결과를 기다리고 있어요' : '기기에 보관했어요. 저장 결과를 기다리고 있어요';
  if (undo && parts.length > 1 && results.every(r => r === 'applied')) return '되돌렸어요';
  return parts.map((part, i) => {
    const field = part.note ? '메모' : '수치';
    if (results[i] === 'unknown') return field + (undo ? ' 되돌리기 결과 확인 못 함' : ' 저장 결과 확인 못 함');
    if (results[i] === 'applied') return field + (undo ? '를 되돌렸어요' : '를 저장했어요');
    if (!undo && results[i] === 'noop') return field + '는 이미 같은 내용이에요';
    return field + (undo ? '를 되돌리지 못했어요' : '를 저장하지 못했어요');
  }).join('. ');
}
