// 시각 알림 1단계 (12/7): a tapped push opens FlowMe at one place — the morning summary at the top of 오늘, the test at
// 알림 settings, a 시작 전 알림 at that task's (or that round's) 자세히 on its day. It comes as the address (FlowMe was not
// open; the address is cleaned at once so a reload does not open it again) or as the worker's message to an open window
// (what is being written stays). Lazy (v4-parts): the first load only checks the address and listens for the message.
import { alarmArrival } from '../../../../lib/flow/task-unit/alpha-routes';
import { alarmScope } from '../../../../lib/flow/task-unit/compute/alarm-scope';
import type { TuStore } from '../../../../lib/flow/task-unit/model/store-port';
import { openRepeatDetail, snack } from '../today/preview-context';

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
