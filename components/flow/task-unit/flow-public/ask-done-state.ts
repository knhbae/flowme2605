'use client';
import { useCallback, useEffect, useState } from 'react';
import {
  askPressMessage, pressAskDone, readAskMark, writeAskMark, type AskMark, type AskPressAction, type AskPressReply,
} from '../../../../lib/flow/task-unit/flow/ask-done';

/** What the receiving page's [했어요] box shows and does. */
export type AskDoneView = { mark: AskMark | null; busy: boolean; message: string | null; press: () => void; undo: () => void };
type Press = (flowId: string, action: AskPressAction, undo: string | null) => Promise<AskPressReply>;

function markStore(): Storage | null {
  try { return typeof window === 'undefined' ? null : window.localStorage; } catch { return null; }
}

/**
 * [했어요] on the receiving page (누른 수 세기): this browser's own mark says it pressed (and holds the undo token); [되돌리기]
 * removes only that one press. Null while `on` is false (ASK_DONE_WRITE, or not an ask): the page then shows nothing.
 */
export function useAskDone(flowId: string, on: boolean, press: Press = pressAskDone): AskDoneView | null {
  const [mark, setMark] = useState<AskMark | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { if (on) setMark(readAskMark(markStore(), flowId)); }, [on, flowId]);

  const pressDone = useCallback(async () => {
    if (busy || mark) return;
    setBusy(true); setMessage(null);
    const reply = await press(flowId, 'done', null);
    setBusy(false);
    if (!reply.ok) { setMessage(askPressMessage(reply.reason)); return; }
    if (!('undo' in reply)) { setMessage(askPressMessage('unavailable')); return; }
    const next = { undo: reply.undo, at: reply.at };
    setMark(next);
    // Without storage the undo still works until this page closes.
    if (!writeAskMark(markStore(), flowId, next)) setMessage('이 브라우저에 표시를 남기지 못했어요. 되돌리기는 이 화면을 닫기 전에만 돼요.');
  }, [busy, mark, press, flowId]);

  const undo = useCallback(async () => {
    if (busy || !mark) return;
    setBusy(true); setMessage(null);
    const reply = await press(flowId, 'undo', mark.undo);
    setBusy(false);
    if (!reply.ok) { setMessage(askPressMessage(reply.reason)); return; }
    // Undone, or already gone (the sender's list no longer counts it): either way this browser's mark goes.
    writeAskMark(markStore(), flowId, null);
    setMark(null);
    setMessage('되돌렸어요.');
  }, [busy, mark, press, flowId]);

  return on ? { mark, busy, message, press: () => void pressDone(), undo: () => void undo() } : null;
}
