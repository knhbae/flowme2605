// FlowMe push worker (morning summary step 1, 11/23; 시각 알림 1단계, 12/7). Registered only after the person turns
// "이 기기 알림" on. It shows the pushed notice and opens FlowMe when the notice is tapped. It caches nothing and does not
// handle fetch, so pages load exactly as without it.
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

// The addresses a notice may open (lib/flow/task-unit/alpha-routes.ts alarmArrival reads the same shapes).
const HOME = '/alpha?from=morning';
// Any id the store accepts (model/wire.ts id: 1-160 code points, no NUL or lone surrogate, not blank).
const idOk = id => typeof id === 'string' && !/[\0\uD800-\uDFFF]/u.test(id) && id.length <= 320 && [...id].length <= 160 && /\S/.test(id);
function safePath(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/alpha')) return HOME;
  let url;
  try { url = new URL(raw, self.location.origin); } catch { return HOME; }
  if (url.origin !== self.location.origin || url.pathname !== '/alpha') return HOME;
  const p = url.searchParams, keys = [...p.keys()], from = p.getAll('from');
  if (from.length !== 1) return HOME;
  if (from[0] === 'morning') return HOME;
  if (from[0] === 'push-test') return keys.length === 1 ? '/alpha?from=push-test' : HOME;
  if (from[0] !== 'timed' || keys.length !== 5) return HOME;
  const one = k => (p.getAll(k).length === 1 ? p.get(k) : null);
  const kind = one('kind'), id = one('id'), day = one('day'), scope = one('scope');
  if ((kind !== 'task' && kind !== 'repeat') || !idOk(id) || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')
    || !/^[0-9a-f]{8}$/.test(scope || '')) return HOME;
  return '/alpha?' + new URLSearchParams({ from: 'timed', kind, id, day, scope }).toString();
}

// Each kind keeps its own tag: two 14:00 tasks stay two notices; a new test or a timed notice pops up again (renotify);
// the morning summary of a new day replaces the last one quietly. An older payload (no kind) shows as before.
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 60) : 'FlowMe';
  const body = typeof data.body === 'string' ? data.body.slice(0, 160) : '';
  const url = safePath(data.url);
  const kind = data.kind === 'timed' || data.kind === 'test' || data.kind === 'morning' ? data.kind : null;
  const tag = typeof data.tag === 'string' && data.tag ? data.tag.slice(0, 120) : 'morning';
  const eventId = typeof data.eventId === 'string' ? data.eventId.slice(0, 120) : '';
  const loud = kind === 'timed' || kind === 'test';
  event.waitUntil((async () => {
    // The same delivery again (a push service retry): replace it silently instead of ringing twice.
    let again = false;
    if (eventId && self.registration.getNotifications) {
      const shown = await self.registration.getNotifications({ tag }).catch(() => []);
      again = shown.some(n => n.data && n.data.eventId === eventId);
    }
    return self.registration.showNotification(title, {
      body, tag, renotify: loud && !again, silent: again || undefined,
      icon: '/alpha/icon-192.png', badge: '/alpha/icon-192.png', data: eventId ? { url, eventId } : { url },
    });
  })());
});

// An open FlowMe window is focused and asked to go there itself (what is being written stays); it answers within 1.5 s.
// r3 (Codex r2 P2-7): a window that does not answer (the old screen, a tab without the listener) is never moved — it may
// hold unsaved typing — and a new window opens instead. At most 3 windows are asked.
function ask(client, url) {
  if (typeof MessageChannel !== 'function') return Promise.resolve(false);
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const done = answered => { clearTimeout(timer); try { channel.port1.close(); } catch { /* closed */ } resolve(answered); };
    const timer = setTimeout(() => done(false), 1500);
    channel.port1.onmessage = () => done(true);
    try { client.postMessage({ type: 'flowme-open', url }, [channel.port2]); } catch { done(false); }
  });
}
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  const url = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const ours = open.filter(client => new URL(client.url).pathname.startsWith('/alpha')).slice(0, 3);
    for (const client of ours) {
      await client.focus().catch(() => undefined);
      if (await ask(client, path)) return;
    }
    return self.clients.openWindow(url);
  })());
});
