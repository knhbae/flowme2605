'use client';
// 시각 알림 1단계 (12/7 승인, 시안 alarm-mockup-v2 1·2·5장): 나 → 알림 for preview accounts. This device's switch first (the
// browser's push subscription; the server keeps one row per device), then the account's kinds, each saved at once:
// 아침 요약 and its time, 시각 있는 할 일 and how long before, 알리지 않는 시간 and its hours. 저녁 is 준비 중. The test goes to
// this device only. The pickers open in place under their row (no sheet over the sheet). Lazy: inside NotificationSettings
// (v4-parts), so nothing here is on the first load.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clockLabel, hourLabel, LEAD_CHOICES, leadLabel, MORNING_CHOICES, QUIET_FROM_CHOICES, QUIET_TO_CHOICES } from '../../../../lib/flow/task-unit/compute/alarm-plan';
import { notificationDefaults, notificationPreferences, type NotificationPreferences } from '../../../../lib/flow/task-unit/compute/notification-plan';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import v4 from '../today/TuTodayV4.module.css';
import { deviceKind, deviceState, enableTimed, sendTest } from './alarm-device';
import a from './AlarmSettings.module.css';
import { pushSupported, type PushCall } from './push-client';
import { turnOff, turnOn } from './push-switch';
import { settleCommand } from './settings-receipt';

/** 약관·개인정보 안내 (12/7 승인): what leaves FlowMe with a push, and how long its record stays. */
export const ALARM_PRIVACY = '할 일 제목과 시각이 브라우저 푸시 서비스(Google·Apple)를 거쳐 잠금 화면에 보일 수 있어요. 보낸 기록은 30일 동안 두고, 계정을 지우면 함께 지워요.';
export const ALARM_MORNING_SUB = '오늘 할 일과 어제 못 한 일을 아침에 모아 알려 드려요';
export const ALARM_QUIET_SUB = '이 시간 할 일은 보내지 않고 다음 아침 요약에 함께 들어가요';
const TURN_ON_NOTE: Record<string, string> = {
  unsupported: '이 브라우저는 알림을 받을 수 없어요. 폰에서는 FlowMe를 홈 화면에 추가한 뒤 켜 주세요.',
  denied: '알림이 허용되지 않았어요. 설정에서 FlowMe 알림을 허용한 뒤 다시 켜 주세요.',
  'no-key': '아직 서버 준비가 끝나지 않았어요. 잠시 뒤 다시 켜 주세요.',
  server: '서버에 저장하지 못했어요. 다시 켜 주세요.',
  worker: '알림을 받을 준비를 마치지 못했어요. 화면을 새로 고친 뒤 다시 켜 주세요.',
};
const TEST_NOTE: Record<string, string> = {
  'no-subscription': '이 기기 알림을 먼저 켜 주세요.', 'device-required': '이 기기 알림을 먼저 켜 주세요.',
  'not-configured': '아직 서버 준비가 끝나지 않았어요.', 'not-ready': '아직 서버 준비가 끝나지 않았어요.',
  unauthenticated: '다시 로그인한 뒤 보내 주세요.',
};
const SAVE_FAILED = '알림 설정을 저장하지 못했어요. 다시 시도해 주세요.';
/** r4 원칙 4 (Codex r3 P1-10): a change kept on this device but not yet on the server (offline, sign-in). The switches keep
 * the server's value meanwhile. */
export const SAVE_WAITING = '저장 대기 중이에요. 연결되면 저장하고, 그 전까지는 이전 설정으로 알려요.';
const SAVE_SENDING = '저장하는 중이에요.';
const SAVE_UNKNOWN = '저장됐는지 확인하지 못했어요. 잠시 뒤 이 화면을 다시 열어 확인해 주세요.';
/** r5 원칙 1 (Codex r4 P0-1): one send path. Before the switch is on nothing is sent from here (no 08:00-only mode); every
 * choice is kept and used once it is on. */
export const ALARM_SOON = '알림 보내기를 준비하고 있어요. 준비가 끝나면 이 설정대로 알려 드려요.';

/** r3 (Codex r2 P1-9): the device lookup failed — its own state, never shown as "off" (the server may still send here). */
export const DEVICE_UNKNOWN = '이 기기 알림 상태를 확인하지 못했어요. 다시 확인해 주세요.';
/** r3 (Codex r2 P1-8): before the new schedule is on, a change is kept but nothing is sent yet. */
const soonNote = (text: string) => text + ' ' + ALARM_SOON;

type Device = { on: boolean; timed: boolean; publicKey: string | null; live: boolean };
const withCurrent = <T,>(choices: readonly T[], current: T, order: (x: T, y: T) => number) =>
  choices.includes(current) ? choices : [...choices, current].sort(order);
const byText = (x: string, y: string) => x.localeCompare(y), byNumber = (x: number, y: number) => x - y;
/** 22:00 → 07:00 type ranges: the start list reads from the evening (20, 21, …, 23, 00), not from midnight. */
const byEvening = (x: string, y: string) => ((x < '12:00' ? '1' : '0') + x).localeCompare((y < '12:00' ? '1' : '0') + y);
const requestId = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 12);

export function AlarmSettings({ store, owner, call }: { store: TuStore; owner: string; call: PushCall }) {
  // r4 원칙 4 (Codex r3 P1-10): the switches show only what the server confirmed, read again on every store change (a reply,
  // a pull, a refusal that comes late, a reopen). This device's change on the way is never laid over; it shows 저장 대기.
  const confirmed = () => store.getConfirmedSettings?.() ?? store.getSettings?.();
  const saved = useSyncExternalStore(store.subscribe, confirmed, confirmed);
  const prefs = notificationPreferences(saved?.notifications as Parameters<typeof notificationPreferences>[0]);
  const waiting = useSyncExternalStore(store.subscribeStatus, () => store.sendState?.(['account']) === 'waiting', () => false);
  // r6 원칙 2 (Codex r5 2): the account version the screen shows now. A switch or chip tapped here goes with it; a picker that
  // opens (아침 시각, 알리지 않는 시간) keeps the one it opened on.
  const version = () => store.settingsBase?.() ?? 0;
  const shown = useSyncExternalStore(store.subscribe, version, version);
  const morningSeen = useRef(0);
  const life = useRef<AbortController | null>(null);
  useEffect(() => { const c = new AbortController(); life.current = c; return () => c.abort(); }, []);
  const [device, setDevice] = useState<Device | null>(null);
  // r3 규칙 4 (Codex r2 P1-9): a lookup that failed is its own state; the switch is not shown as off and can be checked again.
  const [lookupFailed, setLookupFailed] = useState(false);
  const [busy, setBusy] = useState(false), [note, setNote] = useState('');
  const [picker, setPicker] = useState<'morning' | 'quiet' | null>(null);
  // r5 원칙 2 (Codex r4 P1-4): the quiet-hours editor keeps what it showed when it opened and the settings version then.
  const [draft, setDraft] = useState<{ from: string; to: string; seen: { from: string; to: string; base: number } }>(() =>
    ({ from: prefs.quietFrom, to: prefs.quietTo, seen: { from: prefs.quietFrom, to: prefs.quietTo, base: shown } }));
  /** r5 (Codex r4 P2-17): the latest choice on this device, a change on its way included, so tapping back to the server's
   * value while the first tap waits is still sent (the switches and chips show the server's value). */
  const latest = () => notificationPreferences(store.getSettings?.()?.notifications as Parameters<typeof notificationPreferences>[0]);
  const [kind] = useState(deviceKind);
  const job = useRef<AbortController | null>(null);
  const lookup = (signal: AbortSignal) => deviceState(call, signal, owner).then(d => {
    if (!signal.aborted) { setDevice(d); setLookupFailed(false); }
  }, () => { if (!signal.aborted) { setDevice(null); setLookupFailed(true); } });
  useEffect(() => {
    const controller = new AbortController();
    void lookup(controller.signal);
    return () => { controller.abort(); job.current?.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [call, owner]);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (busy) return;
    const controller = new AbortController(); job.current = controller;
    setBusy(true); setNote('');
    try { await work(controller.signal); } catch { if (!controller.signal.aborted) setNote('요청을 마치지 못했어요. 다시 시도해 주세요.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  const toggleDevice = () => run(async signal => {
    if (device?.on) {
      if (await turnOff(call, signal, owner)) { setDevice(d => ({ on: false, timed: false, publicKey: d?.publicKey ?? null, live: d?.live ?? false })); setNote('이 기기에서 알림을 껐어요.'); }
      else setNote('끄지 못했어요. 다시 시도해 주세요.');
      return;
    }
    const result = await turnOn(call, device?.publicKey ?? null, signal, owner);
    if (!result.ok) { setNote(TURN_ON_NOTE[result.reason]); return; }
    setDevice(d => ({ on: true, timed: result.timed, publicKey: d?.publicKey ?? null, live: result.live }));
    setNote(result.live ? '이 기기에서 알림을 받아요.' : soonNote('이 기기에서 알림을 받아요.'));
  });
  const consent = () => run(async signal => {
    if (await enableTimed(call, signal, owner)) {
      setDevice(d => d && { ...d, timed: true });
      setNote(soon ? soonNote('이 기기에서도 시각 있는 할 일 알림을 받기로 했어요.') : '이 기기에서 시각 있는 할 일 알림도 받아요.');
    }
    else setNote('바꾸지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  });
  const recheck = () => run(async signal => { await lookup(signal); });
  const test = () => run(async signal => {
    const reply = await sendTest(call, signal, requestId());
    setNote(reply.ok ? '시험 알림을 보냈어요. 잠시 뒤 이 기기에 도착해요.' : TEST_NOTE[reply.reason] ?? '보내지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  });
  /** Sent at once; the switches change only when the server took this very command (r4 원칙 4: its own receipt, read through
   * the confirmed settings). Until then the note says it is on the way; offline it says 저장 대기 and keeps listening, so a
   * refusal that comes later still shows (the switches simply stay on the server's value). */
  function save(patch: Partial<NotificationPreferences>, said: string, base: number) {
    const signal = life.current?.signal;
    if (store.readOnly || !signal) return;
    setNote(SAVE_SENDING);
    const answered = store.updateSettingsTracked
      ? store.updateSettingsTracked({ notifications: patch }, base).then(id => settleCommand(store, id, undefined, signal))
      : store.updateSettings({ notifications: patch }, base).then(() => 'unknown' as const);
    answered.then(out => { if (!signal.aborted) setNote(out === 'sent' ? said : out === 'refused' ? SAVE_FAILED : SAVE_UNKNOWN); },
      () => { if (!signal.aborted) setNote(SAVE_FAILED); });
  }

  const supported = typeof window !== 'undefined' && pushSupported();
  const denied = supported && Notification.permission === 'denied';
  const on = !!device?.on;
  const help = !supported ? (kind === 'ios-browser' ? '아이폰은 홈 화면에 추가해야 알림을 받을 수 있어요' : '이 브라우저는 알림을 받을 수 없어요')
    : denied && !on ? (kind === 'pc' ? '브라우저 설정에서 FlowMe 알림을 허용해야 받을 수 있어요' : '폰 설정에서 FlowMe 알림을 켜야 받을 수 있어요')
    : lookupFailed ? DEVICE_UNKNOWN
    : device === null ? '알림 상태를 확인하고 있어요'
    : !on ? '이 기기에서 알림을 받지 않아요'
    : kind === 'pc' ? '브라우저가 켜져 있어야 알림이 제때 와요' : '';
  const sw = (checked: boolean, label: string, flip: () => void, disabled = false) =>
    <button type="button" role="switch" className={v4.dtg} aria-checked={checked} aria-label={label} disabled={disabled} onClick={flip}><i /></button>;
  const quietText = prefs.quietFrom === prefs.quietTo ? '하루 종일' : hourLabel(prefs.quietFrom) + '~' + hourLabel(prefs.quietTo);
  // The switch is not on yet (r5 원칙 1): nothing is sent; the choices are kept.
  const soon = device !== null && !device.live;
  const mornings = withCurrent(MORNING_CHOICES, prefs.morningTime, byText);
  const leads = withCurrent(LEAD_CHOICES, prefs.leadMinutes, byNumber);
  const froms = withCurrent(QUIET_FROM_CHOICES, draft.from, byEvening), tos = withCurrent(QUIET_TO_CHOICES, draft.to, byText);
  const openQuiet = () => {
    const seen = { from: prefs.quietFrom, to: prefs.quietTo, base: shown };
    setDraft({ from: seen.from, to: seen.to, seen }); setPicker(p => p === 'quiet' ? null : 'quiet');
  };
  const quietUnchanged = draft.from === draft.seen.from && draft.to === draft.seen.to;
  /** r5 원칙 2 (Codex r4 P1-4): only the ends changed here, on the version seen at open; an end changed elsewhere meanwhile
   * stays (the server marks a clash on the same end instead of overwriting it). */
  const applyQuiet = () => {
    setPicker(null);
    const { from, to, seen } = draft;
    if (from === to || quietUnchanged) return;
    save({ ...(from !== seen.from ? { quietFrom: from } : {}), ...(to !== seen.to ? { quietTo: to } : {}) },
      '알리지 않는 시간을 바꿨어요 · ' + hourLabel(from) + '~' + hourLabel(to), seen.base);
  };

  return <div className={a.box} data-alarm-settings="">
    <div className={a.row} data-alarm-row="device">
      <span className={a.name}>이 기기 알림</span>
      {lookupFailed
        ? <button type="button" className={a.change} disabled={busy} onClick={() => void recheck()} data-alarm-recheck="">다시 확인</button>
        : sw(on, '이 기기 알림', () => void toggleDevice(), busy || device === null || store.readOnly || (!supported && !on))}
    </div>
    {help && <p className={a.sub} data-alarm-device-help="">{help}</p>}
    {soon && <p className={a.sub} data-alarm-soon="">{ALARM_SOON}</p>}
    {on && device && !device.timed && <div className={a.consent} data-alarm-consent="">
      <p>이 기기는 지금 아침 요약만 받아요. 시각 있는 할 일 알림도 이 기기에서 받을까요?</p>
      <button type="button" disabled={busy} onClick={() => void consent()}>이 기기에서 받기</button>
    </div>}
    <fieldset className={a.group} disabled={!on || store.readOnly} data-alarm-group="">
      <legend className={a.hidden}>받을 알림</legend>
      <div className={a.row} data-alarm-row="morning">
        <span className={a.name}>아침 요약 · {prefs.morning ? clockLabel(prefs.morningTime) : '꺼짐'}</span>
        <button type="button" className={a.change} disabled={!prefs.morning} aria-expanded={picker === 'morning'}
          onClick={() => { morningSeen.current = shown; setPicker(p => p === 'morning' ? null : 'morning'); }}>바꾸기 ›</button>
        {sw(prefs.morning, '아침 요약', () => save({ morning: !prefs.morning }, prefs.morning ? '아침 요약을 껐어요.' : '아침 요약을 켰어요 · ' + clockLabel(prefs.morningTime), shown))}
      </div>
      <p className={a.sub}>{ALARM_MORNING_SUB}</p>
      {picker === 'morning' && prefs.morning && <div className={a.pick} role="group" aria-label="아침 요약 시각 고르기" data-alarm-pick="morning">
        <p className={a.cap}>오전 6:00~11:00 · 30분 단위</p>
        <div className={a.chips}>{mornings.map(t => <button type="button" key={t} aria-pressed={prefs.morningTime === t} onClick={() => {
          setPicker(null);
          if (t !== latest().morningTime) save({ morningTime: t }, '아침 요약 시각을 바꿨어요 · ' + clockLabel(t), morningSeen.current);
        }}>{clockLabel(t)}{t === notificationDefaults.morningTime ? ' · 기본' : ''}</button>)}</div>
      </div>}
      <div className={a.row} data-alarm-row="timed">
        <span className={a.name}>시각 있는 할 일 · {prefs.timed ? leadLabel(prefs.leadMinutes) : '꺼짐'}</span>
        {sw(prefs.timed, '시각 있는 할 일', () => save({ timed: !prefs.timed }, prefs.timed ? '시각 있는 할 일 알림을 껐어요.'
          : soon ? soonNote('시각 있는 할 일 알림을 켰어요 · ' + leadLabel(prefs.leadMinutes) + '.') : '시각 있는 할 일을 ' + leadLabel(prefs.leadMinutes) + '에 알려 드려요.', shown))}
      </div>
      <div className={a.chips} role="group" aria-label="몇 분 전에 알릴지" data-alarm-pick="lead">
        {leads.map(m => <button type="button" key={m} aria-pressed={prefs.leadMinutes === m} disabled={!prefs.timed}
          onClick={() => { if (m !== latest().leadMinutes) save({ leadMinutes: m }, soon ? soonNote('시각 있는 할 일 알림을 ' + leadLabel(m) + '으로 바꿨어요.') : '시각 있는 할 일은 ' + leadLabel(m) + '에 알려 드려요.', shown); }}>{leadLabel(m)}</button>)}
      </div>
      <div className={a.row} data-alarm-row="quiet">
        <span className={a.name}>알리지 않는 시간 · {prefs.quiet ? quietText : '꺼짐'}</span>
        <button type="button" className={a.change} disabled={!prefs.quiet} aria-expanded={picker === 'quiet'} onClick={openQuiet}>바꾸기 ›</button>
        {sw(prefs.quiet, '알리지 않는 시간', () => save({ quiet: !prefs.quiet }, prefs.quiet ? '알리지 않는 시간을 껐어요.' : '알리지 않는 시간을 켰어요 · ' + quietText, shown))}
      </div>
      <p className={a.sub}>{ALARM_QUIET_SUB}</p>
      {picker === 'quiet' && prefs.quiet && <div className={a.pick} role="group" aria-label="알리지 않는 시간 고르기" data-alarm-pick="quiet">
        <p className={a.cap}>시작 시각</p>
        <div className={a.chips}>{froms.map(t => <button type="button" key={t} aria-pressed={draft.from === t} onClick={() => setDraft(d => ({ ...d, from: t }))}>{hourLabel(t)}</button>)}</div>
        <p className={a.cap}>끝 시각</p>
        <div className={a.chips}>{tos.map(t => <button type="button" key={t} aria-pressed={draft.to === t} onClick={() => setDraft(d => ({ ...d, to: t }))}>{hourLabel(t)}</button>)}</div>
        <p className={a.cap}>선택한 시간 · {hourLabel(draft.from)}~{hourLabel(draft.to)}</p>
        <button type="button" className={a.apply} disabled={draft.from === draft.to || quietUnchanged} onClick={applyQuiet}>적용</button>
      </div>}
      <div className={a.row + ' ' + a.later} data-alarm-row="evening"><span className={a.name}>저녁 알림 · 준비 중</span></div>
    </fieldset>
    <button type="button" className={a.test} disabled={busy || !on} onClick={() => void test()} data-alarm-test="">
      {kind === 'pc' ? '이 기기로 시험 알림 보내기' : '내 폰으로 시험 알림 보내기'}</button>
    {waiting && <p role="status" className={a.note} data-alarm-waiting="">{SAVE_WAITING}</p>}
    {note && !(waiting && note === SAVE_SENDING) && <p role="status" className={a.note}>{note}</p>}
    <p className={a.privacy} data-alarm-privacy="">{ALARM_PRIVACY}</p>
  </div>;
}
