'use client';
// 알림 › 아침 요약 받기 (preview accounts, step 1): one switch and "지금 시험 보내기". The summary comes at 08:00 from the
// server (Supabase), so it arrives even when this PC is off. Nothing is registered until the switch is turned on.
import { useEffect, useRef, useState } from 'react';
import { currentSubscription, pushSupported, turnOff, turnOn, type PushCall } from './push-client';

const NOTE: Record<string, string> = {
  unsupported: '이 브라우저는 알림을 받을 수 없습니다. 폰에서는 FlowMe를 홈 화면에 추가한 뒤 켜 주세요.',
  denied: '알림이 허용되지 않았습니다. 브라우저의 사이트 설정에서 알림을 허용한 뒤 다시 켜 주세요.',
  'no-key': '아직 서버 준비가 끝나지 않았습니다. 잠시 뒤 다시 켜 주세요.',
  server: '서버에 저장하지 못했습니다. 다시 켜 주세요.',
  worker: '알림을 받을 준비를 마치지 못했습니다. 화면을 새로 고친 뒤 다시 켜 주세요.',
  'no-subscription': '먼저 아침 요약 받기를 켜 주세요.',
  'not-configured': '아직 서버 준비가 끝나지 않았습니다.',
  'not-ready': '아직 서버 준비가 끝나지 않았습니다.',
};

export function MorningPush({ call, readOnly }: { call: PushCall; readOnly: boolean }) {
  const [on, setOn] = useState<boolean | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const job = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const sub = await currentSubscription().catch(() => null);
      const reply = await call(sub ? { kind: 'state', endpoint: sub.endpoint } : { kind: 'state' }, controller.signal);
      if (controller.signal.aborted) return;
      if (reply.ok) { setPublicKey(reply.value.publicKey); setOn(!!sub && reply.value.on); } else setOn(false);
    })().catch(() => { if (!controller.signal.aborted) { setOn(false); setNote('알림 상태를 확인하지 못했습니다.'); } });
    return () => { controller.abort(); job.current?.abort(); };
  }, [call]);
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (busy) return;
    const controller = new AbortController(); job.current = controller;
    setBusy(true); setNote('');
    try { await work(controller.signal); } catch { if (!controller.signal.aborted) setNote('요청을 마치지 못했습니다. 다시 시도해 주세요.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  const toggle = () => run(async signal => {
    if (on) { if (await turnOff(call, signal)) { setOn(false); setNote('이 기기의 아침 요약을 껐습니다. 이 기기로는 알림이 오지 않습니다.'); } else setNote('끄지 못했습니다. 다시 시도해 주세요.'); return; }
    const result = await turnOn(call, publicKey, signal);
    if (result.ok) { setOn(true); setNote('켰습니다. 할 일이나 마감이 있는 날 오전 8시에 이 기기로 보냅니다.'); } else setNote(NOTE[result.reason]);
  });
  const test = () => run(async signal => {
    const reply = await call({ kind: 'test' }, signal);
    setNote(reply.ok ? '시험 알림을 보냈습니다. 잠시 뒤 이 기기에 도착합니다.' : NOTE[reply.reason] ?? '보내지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  });
  const supported = typeof window !== 'undefined' && pushSupported();
  return <fieldset data-v12-morning-push="" disabled={readOnly || on === null}>
    <legend>이 기기로 받는 알림</legend>
    <label><input type="checkbox" role="switch" aria-checked={!!on} checked={!!on} disabled={busy || (!supported && !on)} onChange={() => void toggle()}/>이 기기에서 아침 요약 받기</label>
    <p>오전 8시에 오늘 할 일과 마감을 두 줄로 알려 줍니다. 할 일도 마감도 없는 날에는 보내지 않습니다.</p>
    <button type="button" disabled={busy || !on} onClick={() => void test()}>지금 시험 보내기</button>
    {!supported && on === false && <p>{NOTE.unsupported}</p>}
    {note && <p role="status">{note}</p>}
  </fieldset>;
}
