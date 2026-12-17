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

/* v5.9r: adoption ping — tells the server this login opened the app (installed = opened from the Home Screen). Feeds Admin ▸ App adoption. */
(function () {
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let last = 0;
  async function ping(force) {
    try {
      if (typeof Session === 'undefined' || typeof rpc !== 'function' || Session.isView()) return;
      const tk = Session.token(); if (!tk) return;
      const now = Date.now(); if (!force && now - last < 30 * 60000) return; last = now;
      await rpc('app_seen', { p_token: tk, p_installed: standalone(), p_ua: navigator.userAgent.slice(0, 200) });
    } catch (e) { /* never block the app */ }
  }
  window.addEventListener('load', () => setTimeout(() => ping(true), 2500));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') ping(false); });
  window.addEventListener('appinstalled', () => ping(true));
})();
