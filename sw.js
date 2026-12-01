/* Offline gyorsítótár a terepi apphoz.
   Fontos: csak a felvételi app fájljait tároljuk, és azokat is úgy, hogy a
   friss változat mindig lejöjjön, amikor van net. Az importáló felület
   (import.html, import.js) SOHA nem kerül gyorsítótárba — az asztali gépen
   fut, mindig van hálózat, és a bennragadt régi verzió több kárt okoz,
   mint amennyi hasznot az offline működés ott hozna. */
const CACHE = 'terep-v10';
const FILES = ['./', './index.html', './data.js', './app.js', './ui.js', './manifest.json', './icon.svg'];
const KIHAGY = ['import.html', 'import.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (KIHAGY.some(n => url.pathname.endsWith(n))) return;   // egyenesen a hálózatra

  /* Gyorsítótár előbb, de a háttérben mindig frissítünk: a felhasználó
     azonnal kap képernyőt, és a következő indításkor már az új verziót. */
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => {
      const halo = fetch(e.request).then(res => {
        if (res && res.ok && res.type === 'basic') {
          const masolat = res.clone();
          caches.open(CACHE).then(c => c.put(e.request, masolat));
        }
        return res;
      }).catch(() => hit || caches.match('./index.html'));
      return hit || halo;
    })
  );
});
