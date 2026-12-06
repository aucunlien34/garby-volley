// Service worker : appli disponible hors ligne ; tout est rechargé en priorité depuis le réseau
// (sans le cache HTTP de 10 min de GitHub Pages), le cache ne sert qu'hors connexion.
// Changer CACHE à chaque version : l'appli installée se met à jour seule à la réouverture.
const CACHE = 'garby-volley-v12';
const COQUILLE = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/core.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(COQUILLE.map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const cle = url.pathname.includes('/data/') ? url.origin + url.pathname : e.request;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' }).then(r => {
    if (r.ok) { const copie = r.clone(); caches.open(CACHE).then(c => c.put(cle, copie)); }
    return r;
  }).catch(() => caches.match(cle).then(r => r || (e.request.mode === 'navigate' ? caches.match('index.html') : undefined))));
});
