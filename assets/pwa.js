/* v5.9e: registers the service worker on every page (installable PWA + offline page). Push alerts reuse the same worker. */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {}); });
}

/* v5.9e: the worker tells the open page about a push → refresh (all MOD phones stay in sync) and ring for alerts */
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
  const d = e.data || {}; if (d.t !== 'push') return;
  if (d.sound && typeof Live !== 'undefined' && Live.sound()) { Live.ding(); setTimeout(() => Live.ding(), 700); setTimeout(() => Live.ding(), 1400); }
  window.dispatchEvent(new CustomEvent('pa-sync'));
});
