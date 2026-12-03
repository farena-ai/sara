// The service worker: keeps the app's files so it opens offline. Bump VERSION when FILES change.
const VERSION = 'v1';
export const FILES = ['./', 'index.html', 'app.js', 'lib.js', 'style.css', 'manifest.json', 'icons/icon.svg'];

if (typeof self !== 'undefined' && 'caches' in self) {
  self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES))));
  self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))));
  self.addEventListener('fetch', (e) => {
    if (e.request.method !== 'GET') return;
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
  });
}
