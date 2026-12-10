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
  // r4 원칙 6 (Codex r3 새 위험 5): exp is the notice's absolute end (ms since 1970: a round's start, the summary's 5 minutes).
  // The push service may hand it over late whatever the TTL said, so a notice past it is dropped right before it would show.
  const exp = typeof data.exp === 'number' && Number.isFinite(data.exp) ? data.exp : null;
  const over = () => exp !== null && Date.now() >= exp;
  event.waitUntil((async () => {
    if (over()) return;
    // The same delivery again (a push service retry): replace it silently instead of ringing twice.
    let again = false;
    if (eventId && self.registration.getNotifications) {
      const shown = await self.registration.getNotifications({ tag }).catch(() => []);
      again = shown.some(n => n.data && n.data.eventId === eventId);
    }
    if (over()) return;
    return self.registration.showNotification(title, {
      body, tag, renotify: loud && !again, silent: again || undefined,
      icon: '/alpha/icon-192.png', badge: '/alpha/icon-192.png', data: eventId ? { url, eventId } : { url },
    });
  })());
});

// An open FlowMe window is asked to go there itself (what is being written stays); it answers within 1.5 s.
// r3 (Codex r2 P2-7): a window that does not answer (the old screen, a tab without the listener) is never moved — it may
// hold unsaved typing — and a new window opens instead. At most 3 windows are asked.
// r4 원칙 10 (Codex r3 P2-7): the tap allows one window action, and the first focus() uses it up (Chromium), so the windows
// are asked first, without focusing; then the one that answered is focused, or else one new window opens. Asking stops after
// 3 s in all, well inside the few seconds the tap's allowance lasts. r5 (Codex r4 P2-19): the message says until when it may
// be taken; a window that wakes later ignores it (the tap already went elsewhere).
const ASK_MS = 1500, ASK_ALL_MS = 3000;
function ask(client, url, waitMs) {
  if (typeof MessageChannel !== 'function' || !(waitMs > 0)) return Promise.resolve(false);
  return new Promise(resolve => {
    const channel = new MessageChannel();
    const done = answered => { clearTimeout(timer); try { channel.port1.close(); } catch { /* closed */ } resolve(answered); };
    const timer = setTimeout(() => done(false), waitMs);
    channel.port1.onmessage = () => done(true);
    try { client.postMessage({ type: 'flowme-open', url, until: Date.now() + waitMs }, [channel.port2]); } catch { done(false); }
  });
}
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  const url = new URL(path, self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const ours = open.filter(client => new URL(client.url).pathname.startsWith('/alpha')).slice(0, 3);
    const end = Date.now() + ASK_ALL_MS;
    for (const client of ours) {
      if (await ask(client, path, Math.min(ASK_MS, end - Date.now()))) return client.focus().catch(() => undefined);
    }
    return self.clients.openWindow(url);
  })());
});

// Android Web Share Target (behind flag: manifest does not declare share_target yet).
// Handles only same-origin POST /alpha/share; every other request falls through untouched.
const SHARE_DB = 'flowme-share', SHARE_STORE = 'inbox', SHARE_SAVE_TIMEOUT_MS = 1500;
function shareUrl(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s || s.length > 2000 || /[\s\u0000-\u001f\u007f]/.test(s) || !/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.host && u.href.length <= 2000 ? u.href : null;
  } catch { return null; }
}
function trimShareUrl(raw) {
  let s = raw;
  while (s.length > 0 && /[.,;:!?'"\]}>]$/.test(s)) s = s.slice(0, -1);
  while (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
  return s;
}
function normalizeShare(rawTitle, rawText, rawUrl) {
  const title = (typeof rawTitle === 'string' ? rawTitle : '').replace(/\r\n?/g, '\n').trim().slice(0, 200);
  let text = (typeof rawText === 'string' ? rawText : '').replace(/\r\n?/g, '\n').trim();
  const urlIn = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  let url = shareUrl(urlIn);
  if (!urlIn && text) {
    const hits = [];
    for (const m of text.matchAll(/https?:\/\/[^\s<>]+/gi)) {
      const candidate = trimShareUrl(m[0]);
      hits.push({ candidate, start: m.index, end: m.index + candidate.length, rawEnd: m.index + m[0].length });
    }
    const target = hits.length === 1 ? hits[0] : (hits.length > 1 && hits[hits.length - 1].rawEnd === text.length ? hits[hits.length - 1] : null);
    const extracted = target ? shareUrl(target.candidate) : null;
    if (target && extracted) {
      url = extracted;
      const before = text.slice(0, target.start), after = text.slice(target.end);
      if (!after) text = before.trimEnd();
      else if (!before) text = after.trimStart();
      else if (/(?:^|\n)[ \t]*$/.test(before) && /^[ \t]*\n/.test(after)) text = (before.replace(/[ \t]+$/, '') + after.replace(/^[ \t]*\n/, '')).trim();
      else if (/[^\s][ \t]+$/.test(before) && /^[ \t]+[^\s]/.test(after)) text = (before.replace(/[ \t]+$/, '') + ' ' + after.replace(/^[ \t]+/, '')).trim();
      else text = (before.replace(/[ \t]+$/, '') + after.replace(/^[ \t]+/, '')).trim();
    }
  }
  return { title, text: text.slice(0, 8000), url };
}
function newShareId() {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
  }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}
function saveShareInbox(id, record) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(false);
  return new Promise(resolve => {
    let settled = false, db = null, tx = null;
    const finish = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok && tx) { try { tx.abort(); } catch { /* already finished */ } }
      if (db) { try { db.close(); } catch { /* closed */ } }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), SHARE_SAVE_TIMEOUT_MS);
    try {
      const req = indexedDB.open(SHARE_DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(SHARE_STORE)) req.result.createObjectStore(SHARE_STORE); };
      req.onerror = () => finish(false);
      req.onblocked = () => finish(false);
      req.onsuccess = () => {
        if (settled) { try { req.result.close(); } catch { /* closed */ } return; }
        db = req.result;
        db.onversionchange = () => { try { db.close(); } catch { /* closed */ } };
        try {
          tx = db.transaction(SHARE_STORE, 'readwrite');
          tx.oncomplete = () => finish(true);
          tx.onerror = tx.onabort = () => finish(false);
          tx.objectStore(SHARE_STORE).put(record, id);
        } catch { finish(false); }
      };
    } catch { finish(false); }
  });
}
self.addEventListener('fetch', event => {
  if (event.request.method !== 'POST') return;
  let reqUrl;
  try { reqUrl = new URL(event.request.url); } catch { return; }
  if (reqUrl.origin !== self.location.origin || reqUrl.pathname !== '/alpha/share') return;
  event.respondWith((async () => {
    let savedId = '';
    try {
      const fd = await event.request.formData();
      const get = k => { const v = fd.get(k); return typeof v === 'string' ? v : ''; };
      const id = newShareId();
      const share = normalizeShare(get('title'), get('text'), get('url'));
      // Nothing arrived (all three empty): keep nothing, the app shows '공유를 받지 못했어요'.
      if (share.title || share.text || share.url) {
        const saved = await saveShareInbox(id, { ...share, savedAt: Date.now() });
        if (saved) savedId = id;
      }
    } catch { /* keep redirect even if body or storage fails */ }
    return Response.redirect('/alpha?from=share&s=' + encodeURIComponent(savedId), 303);
  })());
});
