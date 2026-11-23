// FlowMe morning summary worker (step 1, 11/23). Registered only after the person turns "아침 요약 받기" on.
// It shows the pushed summary and opens FlowMe when the notification is tapped. It caches nothing and does not
// handle fetch, so pages load exactly as without it.
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = typeof data.title === 'string' && data.title ? data.title.slice(0, 60) : 'FlowMe';
  const body = typeof data.body === 'string' ? data.body.slice(0, 160) : '';
  const url = typeof data.url === 'string' && data.url.startsWith('/alpha') ? data.url : '/alpha?from=morning';
  event.waitUntil(self.registration.showNotification(title, {
    body, tag: typeof data.tag === 'string' ? data.tag : 'morning', renotify: false,
    icon: '/alpha/icon-192.png', badge: '/alpha/icon-192.png', data: { url },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || '/alpha?from=morning', self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of open) {
      if (new URL(client.url).pathname.startsWith('/alpha') && 'navigate' in client) {
        await client.focus();
        return client.navigate(url);
      }
    }
    return self.clients.openWindow(url);
  })());
});
