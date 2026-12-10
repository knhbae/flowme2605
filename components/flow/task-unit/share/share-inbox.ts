import { shareArrival } from '../../../../lib/flow/task-unit/alpha-routes';
import {
  consumeShareInbox, isEmptyShare, SHARE_INBOX_DB, SHARE_INBOX_STORE, takeShare, type SharePayload,
} from '../../../../lib/flow/integrated-poc/share-target/share-payload';
import { PUSH_SCOPE } from '../settings/push-client';
import { PUSH_WORKER } from '../settings/push-switch';

/**
 * 공유 입구 받기 (docs/share-target/README.md 읽기 측 계약): the share that opened FlowMe is read once and gone.
 * s=<id>: the worker kept it in IndexedDB (flowme-share/inbox) — read that one record, delete it with every stale one.
 * s= (empty): the worker could not keep it — fail without opening the store. No s: the server fallback put it in this
 * tab's sessionStorage (takeShare). The address is cleaned first, so a reload never reads it again.
 */
export type ShareTaken = { ok: true; payload: SharePayload } | { ok: false };

const READ_TIMEOUT_MS = 1500;

function readInbox(id: string, now: number): Promise<SharePayload | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let settled = false, db: IDBDatabase | null = null;
    const finish = (p: SharePayload | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { db?.close(); } catch { /* closed */ }
      resolve(p);
    };
    const timer = setTimeout(() => finish(null), READ_TIMEOUT_MS);
    try {
      const req = indexedDB.open(SHARE_INBOX_DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(SHARE_INBOX_STORE)) req.result.createObjectStore(SHARE_INBOX_STORE); };
      req.onerror = req.onblocked = () => finish(null);
      req.onsuccess = () => {
        db = req.result;
        try {
          const tx = db.transaction(SHARE_INBOX_STORE, 'readwrite');
          const store = tx.objectStore(SHARE_INBOX_STORE);
          const keysReq = store.getAllKeys(), valuesReq = store.getAll();
          let payload: SharePayload | null = null;
          valuesReq.onsuccess = () => {
            const keys = keysReq.result.map(String), values = valuesReq.result;
            const result = consumeShareInbox(id, keys.map((k, i): [string, unknown] => [k, values[i]]), now);
            payload = result.payload;
            for (const key of result.deleteKeys) store.delete(key);
          };
          tx.oncomplete = () => finish(payload);
          tx.onerror = tx.onabort = () => finish(null);
        } catch { finish(null); }
      };
    } catch { finish(null); }
  });
}

/** Reads the share named by the address, once. Null when the address is not a share arrival. */
export async function takeShareArrival(href: string = location.href, now: number = Date.now()): Promise<ShareTaken | null> {
  let url: URL;
  try { url = new URL(href, location.origin); } catch { return null; }
  if (url.origin !== location.origin || url.pathname !== '/alpha') return null;
  const arrival = shareArrival(url.searchParams);
  if (!arrival) return null;
  try { history.replaceState(history.state, '', '/alpha'); } catch { /* it is still read once: the record goes */ }
  let payload: SharePayload | null = null;
  if (arrival.id === null) {
    try { payload = takeShare(sessionStorage, now); } catch { payload = null; }
  } else if (arrival.id) {
    payload = await readInbox(arrival.id, now);
  }
  return payload && !isEmptyShare(payload) ? { ok: true, payload } : { ok: false };
}

/**
 * One read per page load, shared by every mount: 오늘 can mount twice while it starts (the preview wrapper comes after
 * the settings load), and the first mount already cleaned the address. Closing the sheet ends it for this page.
 */
let once: Promise<ShareTaken | null> | null = null, closed = false;
export function shareArrivalOnce(): Promise<ShareTaken | null> | null {
  if (closed) return null;
  if (!once && /[?&]from=share(&|$)/.test(location.search)) once = takeShareArrival();
  return once;
}
export function closeShareArrival(): void { closed = true; }

/**
 * The installed app keeps the worker so the next share is caught on the device (README 순서 1). Only in standalone; the
 * same worker and scope the device notification switch registers, so it is one registration either way.
 */
export function keepShareWorker(): void {
  try {
    if (!('serviceWorker' in navigator) || !matchMedia('(display-mode: standalone)').matches) return;
    void navigator.serviceWorker.register(PUSH_WORKER, { scope: PUSH_SCOPE }).catch(() => {});
  } catch { /* the server fallback still receives the share */ }
}
