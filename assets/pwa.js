/* v5.9e: registers the service worker on every page (installable PWA + offline page). Push alerts reuse the same worker. */
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => { navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {}); });
}
