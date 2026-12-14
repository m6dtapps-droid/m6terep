/* Offline gyorsítótár a terepi apphoz.

   Két tanulság épült bele, mindkettő fájdalmas úton:

   1. Az importáló felület (import.html, import.js) SOHA nem kerül
      gyorsítótárba — asztali gépen fut, ott mindig van hálózat, és a
      bennragadt régi verzió több kárt okoz, mint amennyi hasznot hoz.

   2. A cache.addAll() a böngésző HTTP-gyorsítótárából is kiszolgálhat.
      Így a friss nevű tároló megtelhet régi fájlokkal: a név v10, a
      tartalom v9 — és akkor fél app frissül, ami rosszabb, mint ha
      semmi. Ezért itt minden kérés cache:'reload'-dal megy.

   A programkód ezentúl hálózat-először: ha van net, a friss verzió jön,
   és a gyorsítótár csak tartalék. Terepen, hálózat nélkül ugyanúgy
   elindul, csak a tárolóból. A szelvényadat marad tár-először, mert
   200 kB, és soha nem változik. */
const CACHE = 'terep-beta-v23';
const FILES = ['./', './index.html', './data.js', './app.js', './terkep.js', './ui.js', './manifest.json', './icon.svg'];
const KIHAGY = ['import.html', 'import.js'];
const HALO_ELOSZOR = ['/', 'index.html', 'app.js', 'ui.js', 'manifest.json'];
const HALO_TURELEM = 2500;   // ennyit várunk a hálózatra, aztán a tárolóból adjuk

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(FILES.map(f =>
      fetch(new Request(f, { cache: 'reload' }))
        .then(res => (res && res.ok) ? c.put(f, res) : null)
        .catch(() => null)   // egy hiányzó fájl ne akassza meg a telepítést
    ))).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function tarba(req, res) {
  if (res && res.ok && res.type === 'basic') {
    const masolat = res.clone();
    caches.open(CACHE).then(c => c.put(req, masolat));
  }
  return res;
}

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (KIHAGY.some(n => url.pathname.endsWith(n))) return;   // egyenesen a hálózatra

  const utolso = url.pathname.replace(/.*\//, '') || '/';
  const haloElsobb = HALO_ELOSZOR.indexOf(utolso) >= 0 || url.pathname.endsWith('/');

  if (haloElsobb) {
    /* Hálózat először, de türelemmel: ha lassú a net, a tárolóból indulunk,
       és a friss változat a következő indításra kerül be. */
    e.respondWith(
      Promise.race([
        fetch(new Request(e.request, { cache: 'no-cache' })).then(r => tarba(e.request, r)),
        new Promise(jo => setTimeout(() => jo(null), HALO_TURELEM)),
      ]).then(r => r || caches.match(e.request, { ignoreSearch: true })
        .then(hit => hit || fetch(e.request)))
        .catch(() => caches.match(e.request, { ignoreSearch: true })
          .then(hit => hit || caches.match('./index.html')))
    );
    return;
  }

  // minden más (szelvényadat, ikon): tárolóból, háttérben frissítve
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then(hit => {
      const halo = fetch(e.request).then(r => tarba(e.request, r))
        .catch(() => hit || caches.match('./index.html'));
      return hit || halo;
    })
  );
});
