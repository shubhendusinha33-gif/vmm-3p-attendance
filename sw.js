/* 3rd Party Attendance: PWA service worker · web push + app-shell cache. Data (Supabase, other origins) is NEVER cached. */
const CACHE = 'pa-5.10a';
const SHELL = ['offline.html', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/logo.png', 'assets/fonts/sora.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== self.location.origin) return;
  if (r.mode === 'navigate') {   // pages: network first, offline page when there is no network
    e.respondWith(fetch(r).catch(() => caches.match(r).then((m) => m || caches.match('offline.html'))));
    return;
  }
  if (/\.(css|js|png|jpg|svg|webmanifest|json)$/.test(u.pathname)) {   // static files: instant from cache, refreshed in the background
    e.respondWith(caches.open(CACHE).then((c) => c.match(r).then((m) => {
      const f = fetch(r).then((n) => { if (n && n.ok) c.put(r, n.clone()); return n; }).catch(() => m);
      return m || f;
    })));
  }
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: '3rd Party Attendance', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ t: 'push', sound: !!d.sound, sync: true }))));
  e.waitUntil(self.registration.showNotification(d.title || '3rd Party Attendance', {
    body: d.body || '', icon: 'assets/icon-192.png', badge: 'assets/icon-192.png', tag: d.tag || undefined, renotify: !!d.tag,
    vibrate: d.urgent ? [300, 120, 300, 120, 300] : [120, 60, 120], requireInteraction: !!d.urgent, silent: false, data: { url: d.url || 'store.html#td' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || 'store.html#td', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) if (c.url.includes(url.split('/').pop().split('#')[0])) return c.focus();
    return self.clients.openWindow(url);
  }));
});
