// 시각 알림 1단계 (12/7): a tapped push opens FlowMe at one place — the morning summary at the top of 오늘, the test at
// 알림 settings, a 시작 전 알림 at that task's (or that round's) 자세히 on its day. It comes as the address (FlowMe was not
// open; the address is cleaned at once so a reload does not open it again) or as the worker's message to an open window
// (answered at once so the worker does not reload it; what is being written stays). 자세히's '설정 ›' opens 알림 settings
// the same way. Lazy (v4-parts, which the preview loads with its snackbar): the first load only keeps a ref to TuToday.
import { alarmArrival } from '../../../../lib/flow/task-unit/alpha-routes';
import { alarmScope } from '../../../../lib/flow/task-unit/compute/alarm-scope';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { openRepeatDetail, snack } from '../today/preview-context';

/** 자세히's '기기 알림이 꺼져 있어요 · 설정 ›' (TaskDetail) asks the workspace to open 알림 settings. */
export const OPEN_NOTIFY_EVENT = 'flowme:v4-open-notify';
/** What TuToday hands over (its own state setters; nothing is computed on the first load). area: its main element;
 *  morning: true when the morning summary opened FlowMe (morning-arrival.ts read the address). */
export type AlarmHost = { store: TuStore; owner: string; today: string; jump: (day: string) => void;
  setSheet: (sheet: 'notifications' | null) => void; setSettings: (open: boolean) => void; openDetail: (id: string) => void; closeDetail: () => void;
  area: { current: HTMLElement | null }; morning: { current: boolean } };
export type ArrivalApi = { store: TuStore; owner: string; today: () => void; settings: () => void; day: (date: string) => void; task: (id: string) => void };
/** Said without the task's title: the link may be another account's, or the task may be gone. */
export const ALARM_MISSING = '알림을 보낸 할 일을 찾지 못했어요. 지웠거나 반복을 바꿨을 수 있어요.';
export const ALARM_OTHER_ACCOUNT = '다른 계정에서 받은 알림이에요. 그 계정으로 들어가면 열 수 있어요.';
/** A task saved on another device may arrive with the first pull after opening: wait this long before saying it is gone. */
export const ARRIVAL_WAIT_MS = 4000;

const found = (store: TuStore, kind: 'task' | 'repeat', id: string) => kind === 'task'
  ? !!store.getTask(id) && !store.getTask(id)!.deleted_at
  : store.getRepeats().some(r => r.id === id && !r.deleted_at);

export function takeAlarmArrival(href: string, api: ArrivalApi, wait = ARRIVAL_WAIT_MS): boolean {
  let url: URL;
  try { url = new URL(href, location.origin); } catch { return false; }
  if (url.origin !== location.origin || url.pathname !== '/alpha') return false;
  const arrival = alarmArrival(url.searchParams);
  if (!arrival) return false;
  // The address it came in by is read once.
  if (arrival.from !== 'morning' && location.pathname === '/alpha' && location.search === url.search)
    try { history.replaceState(history.state, '', '/alpha'); } catch { /* it still opens */ }
  if (arrival.from === 'morning') { api.today(); return true; }
  if (arrival.from === 'push-test') { api.settings(); return true; }
  if (arrival.scope !== alarmScope(api.owner)) { api.today(); snack({ text: ALARM_OTHER_ACCOUNT }); return true; }
  const open = () => {
    if (arrival.kind === 'task') api.task(arrival.id);
    else { api.day(arrival.day); openRepeatDetail({ repeatId: arrival.id, day: arrival.day }); }
  };
  if (found(api.store, arrival.kind, arrival.id)) { open(); return true; }
  api.today();
  let stop = () => {};
  const timer = setTimeout(() => { stop(); snack({ text: ALARM_MISSING }); }, wait);
  stop = api.store.subscribe(() => {
    if (!found(api.store, arrival.kind, arrival.id)) return;
    clearTimeout(timer); stop(); open();
  });
  return true;
}

/** The workspace's moves, as takeAlarmArrival uses them. */
export function arrivalApi(h: AlarmHost): ArrivalApi {
  const leave = () => { h.setSheet(null); h.setSettings(false); };
  return {
    store: h.store, owner: h.owner,
    today: () => { leave(); h.jump(h.today); },
    settings: () => { h.setSettings(false); h.setSheet('notifications'); },
    day: date => { leave(); h.jump(date); },
    task: id => { const t = h.store.getTask(id); leave(); if (t?.do_unit === 'day' && t.do_date) h.jump(t.do_date); h.openDetail(id); },
  };
}
/** Listens while the workspace is open (preview only); the returned function stops it. */
export function wireAlarm(host: { current: AlarmHost | null }): () => void {
  const run = (href: string) => { if (host.current) takeAlarmArrival(href, arrivalApi(host.current)); };
  if (/[?&]from=(timed|push-test)(&|$)/.test(location.search)) run(location.href);
  // The morning summary opened FlowMe (morning-arrival.ts): today's due rows and 밀린 일 glow once.
  let glow: ReturnType<typeof setTimeout> | undefined;
  if (host.current?.morning.current) {
    host.current.morning.current = false;
    glow = setTimeout(() => {
      const h = host.current, root = h?.area.current;
      if (h && root) morningGlow(root, h.store.getTasks().filter(t => t.due_date === h.today && t.status === 'open' && !t.deleted_at).map(t => t.id));
    }, 350);
  }
  const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
  const message = (e: MessageEvent) => {
    if (e.data?.type !== 'flowme-open' || typeof e.data.url !== 'string') return;
    // r5 (Codex r4 P2-19): woke after the worker stopped waiting — the tap already opened another window.
    if (typeof e.data.until === 'number' && Date.now() > e.data.until) return;
    e.ports[0]?.postMessage(true); run(e.data.url);
  };
  sw?.addEventListener('message', message); sw?.startMessages?.();
  const notify = () => { const h = host.current; if (!h) return; h.closeDetail(); arrivalApi(h).settings(); };
  window.addEventListener(OPEN_NOTIFY_EVENT, notify);
  return () => { clearTimeout(glow); sw?.removeEventListener('message', message); window.removeEventListener(OPEN_NOTIFY_EVENT, notify); };
}
export const MORNING_GLOW_MS = 2800;
export function morningTargets(root: ParentNode, dueIds: readonly string[]): HTMLElement[] {
  const due = new Set(dueIds);
  const rows = [...root.querySelectorAll<HTMLElement>('[data-tu-line]')].filter(el => due.has(el.dataset.tuLine ?? ''));
  const overdue = [...root.querySelectorAll<HTMLElement>('[aria-label="밀린 일"], button')]
    .filter(el => el.getAttribute('aria-label') === '밀린 일' || /^밀린 일(\s|$)/.test(el.textContent?.trim() ?? ''));
  return [...new Set([...rows, ...overdue])].filter(el => el.getClientRects().length > 0);
}
/** The morning tint, on what is on screen under root now (r4 G-02: moved here from morning-arrival.ts). */
export function morningGlow(root: ParentNode, dueIds: readonly string[]) {
  for (const el of morningTargets(root, dueIds)) {
    el.setAttribute('data-morning-glow', '');
    const run = el.animate?.([{ backgroundColor: 'var(--v4-accbg, #e1f2ee)' }, { backgroundColor: 'var(--v4-accbg, #e1f2ee)', offset: 0.35 }, { backgroundColor: 'transparent' }],
      { duration: MORNING_GLOW_MS, easing: 'ease-out' });
    if (run) run.onfinish = () => el.removeAttribute('data-morning-glow'); else setTimeout(() => el.removeAttribute('data-morning-glow'), MORNING_GLOW_MS);
  }
}
/** As v4-parts carries it (an object, like its other kits, so v4Part never takes it for a component). */
export const alarmKit = { wire: wireAlarm };
