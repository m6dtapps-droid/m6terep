/* A verzió a beállítások alján és a fejlécben is látszik. Ha kérdés, hogy
   frissült-e a telefon, ezt kell megnézni — ne a viselkedésből következtessünk. */
const VERZIO = 'v23 béta';

/* M6 Terepi rögzítő — felület, kamera, tárolás, Drive-feltöltés.
   Saját hatókörben fut: az index.html az app.js-t is betölti, és a közös
   globális térben egy névütközés némán megölné ezt a fájlt. */
'use strict';
(function () {

const G = window.TerepGeo;
G.decodeData(window.SZELVENY_DATA);
const $ = id => document.getElementById(id);

/* Megosztott beállítás a cím hash részéből: #u=<cím>&t=<jelszó>.
   Hash-t használunk, mert azt a böngésző nem küldi el a kiszolgálónak,
   így a jelszó nem kerül bele a GitHub Pages naplóiba. */
(function beallitasLinkbol() {
  if (!location.hash || location.hash.length < 3) return;
  const p = new URLSearchParams(location.hash.slice(1));
  const u = p.get('u'), t = p.get('t');
  if (u) localStorage.setItem('url', u);
  if (t) localStorage.setItem('tok', t);
  if (u || t) history.replaceState(null, '', location.pathname);
})();

const JPEG_Q = 0.86;
const TIPUS_NEV = {
  BUR_KATYU: 'Kátyú', BUR_SULLYEDES: 'Süllyedés',
  BUR_EGYENETLENSEG: 'Egyenetlen szakasz', VEGYES: 'Vegyes',
};
const PRIO_NEV = { ALACSONY: 'alacsony', KOZEPES: 'közepes', MAGAS: 'magas', LEZART: 'lezárt' };
const PRIO_KEZ = { ALACSONY: 'MONITORING', KOZEPES: '', MAGAS: 'JAVITANDO', LEZART: '' };
const LANE_NEV = { ELOZO_SAV: 'előző sáv', HALADO_SAV: 'haladó sáv', LEALLO_SAV: 'leálló sáv' };
/* A táblában nagybetűs, ékezet nélküli kódok vannak; a felületen magyarul
   olvasható alakban mutatjuk. Ismeretlen kódnál marad az eredeti, hogy ne
   tűnjön el egy olyan érték, amiről még nem tudunk. */
const KEZ_NEV = { MONITORING: 'monitoring', JAVITANDO: 'javítandó' };
const nev = (map, kod) => (kod ? (map[kod] || kod.toLowerCase()) : '');
const LANE_ELEM = { ELOZO_SAV: 'A-1', HALADO_SAV: 'A-2', LEALLO_SAV: 'A-3' };

const ma = () => new Date().toISOString().slice(0, 10);

const State = {
  mono: localStorage.getItem('mono') || '',
  userId: localStorage.getItem('userId') || '',
  userNev: localStorage.getItem('userNev') || '',
  userek: [],
  url: localStorage.getItem('url') || '',
  tok: localStorage.getItem('tok') || '',
  dl: localStorage.getItem('dl') || 'auto',
  halo: localStorage.getItem('halo') || 'mind',
  felb: parseInt(localStorage.getItem('felb') || '1920', 10),
  lane: localStorage.getItem('lane') || '',
  tipus: 'BUR_KATYU',
  mod: null,
  lencsek: [],      // a hátsó kamerák
  pending: null,
  tetelek: [],
  stream: null,
  szerkesztett: null,
};

/* ===================== téma =====================
   Három állapot: a telefon beállítása szerint, vagy fixen sötét/világos.
   A "rendszer" nem egyszeri olvasás: ha a telefon menet közben vált (például
   napnyugtakor automatikusan), a felület is vált vele. */

function temaAllit(valasztas) {
  const t = valasztas || localStorage.getItem('tema') || 'rendszer';
  localStorage.setItem('tema', t);
  const sotetE = t === 'rendszer'
    ? !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches)
    : t === 'sotet';
  document.body.dataset.tema = sotetE ? 'sotet' : 'vilagos';
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', sotetE ? '#111317' : '#f3f5f8');
  const sel = $('fTema');
  if (sel && sel.value !== t) sel.value = t;
}

if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if ((localStorage.getItem('tema') || 'rendszer') === 'rendszer') temaAllit('rendszer');
  });
}

/* A napi állapot: ha ma már dolgozott vele, ugyanabban a módban indul. */
function napiBetolt() {
  try {
    const n = JSON.parse(localStorage.getItem('napiAllapot') || '{}');
    if (n.nap === ma()) { State.tipus = n.tipus || 'BUR_KATYU'; State.mod = n.mod || null; return true; }
  } catch (e) { /* sérült tárolás: kezdjük tisztán */ }
  return false;
}
function napiMent() {
  localStorage.setItem('napiAllapot', JSON.stringify({ nap: ma(), tipus: State.tipus, mod: State.mod }));
}

/* ===================== tárolás ===================== */

let db = null;
function dbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('terep', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('tetel')) d.createObjectStore('tetel', { keyPath: 'uuid' });
    };
    r.onsuccess = () => { db = r.result; res(db); };
    r.onerror = () => rej(r.error);
  });
}
function dbPut(o) {
  return new Promise((res, rej) => {
    const t = db.transaction('tetel', 'readwrite');
    t.objectStore('tetel').put(o);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}
function dbDel(uuid) {
  return new Promise((res, rej) => {
    const t = db.transaction('tetel', 'readwrite');
    t.objectStore('tetel').delete(uuid);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}
function dbAll() {
  return new Promise((res, rej) => {
    const t = db.transaction('tetel', 'readonly');
    const q = t.objectStore('tetel').getAll();
    q.onsuccess = () => res(q.result.sort((a, b) => a.ido.localeCompare(b.ido)));
    q.onerror = () => rej(q.error);
  });
}

/* ===================== segédek ===================== */

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID().slice(0, 8);
  let s = '';
  while (s.length < 8) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

let toastT = null;
function toast(msg, ms) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), ms || 1900);
}

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.classList.remove('on');
  $(id).classList.add('on');
}

function letolt(blob, nev) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = nev;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function jeloltAllit(gombok, ertek, attr) {
  for (const b of gombok) b.setAttribute('aria-pressed', String(b.dataset[attr] === ertek));
}

/* ===================== GPS és kijelzés ===================== */

let gpsOk = false;
function startGps() {
  if (!navigator.geolocation) { $('sAcc').textContent = 'nincs GPS'; return; }
  navigator.geolocation.watchPosition(fix => {
    gpsOk = true;
    G.updatePosition(fix);
    rajzol();
  }, err => {
    const uz = 'GPS hiba: ' + (err.message || err.code);
    $('sAcc').textContent = uz; $('hAcc').textContent = uz;
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function pkSrcCimke() {
  const P = G.Pos;
  if (P.pkForras === 'kezi') return { sz: 'pálya: kézi ✕', o: 'pill ok tap' };
  if (G.pkMegbizhato()) return { sz: 'pálya: menetirány', o: 'pill ok tap' };
  return { sz: 'pálya: BIZONYTALAN', o: 'pill warn tap' };
}

/* A pálya-címke egyben kapcsoló: kézi állapotban visszaadja az automatikát,
   automatikában átvált kézire. Így nem kell külön megtanulni, hol a visszaút. */
function pkSrcKoppint() {
  if (G.Pos.pkForras === 'kezi') {
    G.pkAuto();
    toast('Pálya: automatikus (menetirányból)');
  } else {
    G.pkValt();
    toast('Pálya: ' + G.pkStr(G.Pos.pk) + ' (kézi) — koppints újra az automatikához', 3500);
  }
  rajzol();
}

/** Közeli utak felkínálása. Csak akkor rajzolunk gombokat, ha tényleg
    van miből választani — egyetlen út mellett a sor csak zajt jelentene. */
function utGombok(hova) {
  const P = G.Pos;
  const el = $(hova);
  if (!P.utJeloltek || P.utJeloltek.length < 2) {
    if (el.dataset.sig) { el.innerHTML = ''; el.dataset.sig = ''; }
    return;
  }
  /* A GPS másodpercenként frissít. Ha minden fixre újrarajzolnánk a gombokat,
     villognának, és a koppintás a csere miatt elveszne. Ezért csak akkor
     építjük újra, ha tényleg változott a felkínált utak halmaza vagy a kijelölés. */
  const sig = P.utJeloltek.map(j => j.ut + ':' + Math.round(j.tavolsag / 10)).join('|') +
    '#' + P.ut + '#' + P.utForras;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig;
  el.innerHTML = '';
  for (const j of P.utJeloltek) {
    const b = document.createElement('button');
    const nev = (j.nev && j.nev !== j.ut) ? j.nev : '';
    b.textContent = j.ut + (hova === 'hUtak' && nev ? ' — ' + nev : '') +
      '  ' + Math.round(j.tavolsag) + ' m';
    b.setAttribute('aria-pressed', String(j.ut === P.ut));
    b.onclick = () => {
      G.utValaszt(j.ut === P.ut && P.utForras === 'kezi' ? null : j.ut);
      rajzol();
      toast(P.utForras === 'kezi' ? 'Út rögzítve: ' + P.ut : 'Út: automatikus');
    };
    el.appendChild(b);
  }
  /* Kézi útválasztásból a visszaút eddig csak a kijelölt gomb újbóli
     megkoppintása volt — azt nem találja meg az ember. Kapjon külön gombot. */
  if (P.utForras === 'kezi') {
    const a = document.createElement('button');
    a.textContent = 'automatikus';
    a.onclick = () => { G.utAuto(); rajzol(); toast('Út: automatikus'); };
    el.appendChild(a);
  }
}

function rajzol() {
  const P = G.Pos;
  const ut = G.utStr(P.ut);
  const pk = P.pk === null ? '—' : G.pkStr(P.pk);
  const sz = G.szelvenyStr(P.szelveny);
  const acc = (!gpsOk || P.acc === null) ? 'GPS keresése…' : '±' + Math.round(P.acc) + ' m';
  /* A pontatlan helyzet nem apró részlet: ebből származik az út és a szelvény.
     Ha nem használható, ezt nem elég halványan odaírni. */
  const gpsBaj = (P.acc !== null && !P.gpsHasznos)
    ? 'GPS PONTATLAN (±' + Math.round(P.acc) + ' m) — nincs út és szelvény'
    : ((P.acc !== null && !P.gpsJo)
      ? 'GPS bizonytalan (±' + Math.round(P.acc) + ' m) — a szelvény téved néhány osztást'
      : '');
  const src = pkSrcCimke();

  // nyitóképernyő
  $('hUt').textContent = ut;
  const nev = G.UTNEV[P.ut];
  $('hUtNev').textContent = (nev && nev !== P.ut) ? nev : '';
  $('hPk').textContent = pk === '—' ? '' : pk + ' pálya';
  $('hSz').textContent = sz;
  $('hAcc').textContent = gpsBaj || acc;
  $('hAcc').className = gpsBaj ? (P.gpsHasznos ? 'pill warn' : 'pill bad') : '';
  $('hPkSrc').textContent = src.sz; $('hPkSrc').className = src.o;
  utGombok('hUtak');

  // felvételi képernyő
  $('sUt').textContent = ut;
  $('sPk').textContent = pk;
  $('sSz').textContent = sz;
  /* A vissza gomb csak ellenőrzés módban kell: ott a fotózás egy kiválasztott
     hibához tartozik, és ki kell tudni lépni belőle felvétel nélkül. Gyors
     fotó módban a módsáv a kiút, ott egy vissza gomb csak zavar. */
  const vissza = $('sVissza');
  if (vissza) vissza.classList.toggle('hide', State.mod !== 'ellenor');
  const ellJel = $('sEllJel');
  if (ellJel) {
    const v = (State.mod === 'ellenor') ? ELL.valasztott : null;
    ellJel.classList.toggle('hide', !v);
    if (v) {
      ellJel.textContent = 'ehhez: ' + v.ut + ' ' + G.pkStr(parseInt(v.oldal, 10)) + ' ' +
        (isFinite(v.szelveny) ? G.szelvenyStr(v.szelveny) : '') +
        ' · ' + (v.leiras || v.tipus || '');
    }
  }
  $('sAcc').textContent = gpsBaj || acc;
  $('sAcc').className = gpsBaj ? (P.gpsHasznos ? 'pill warn' : 'pill bad') : '';
  $('sPkSrc').textContent = src.sz; $('sPkSrc').className = src.o;
  $('sTipus').textContent = TIPUS_NEV[State.tipus] || State.tipus;
  $('sTipus').className = 'pill';
  const bajUt = P.utFigyelmeztet;
  $('sOff').innerHTML = bajUt
    ? '<span class="pill warn">út: ellenőrizd</span>'
    : ((P.tavolsag !== null && P.tavolsag > 40) ? 'úttól ' + Math.round(P.tavolsag) + ' m' : '');
  utGombok('sUtak');
  upStatus();
}

/* ===================== kamera ===================== */

function stopCam() {
  if (State.stream) {
    for (const t of State.stream.getTracks()) { try { t.stop(); } catch (e) { /* már leállt */ } }
    State.stream = null;
  }
}

/* A telefon több kamerát listáz, mint amire szükség van: szelfit és makrót is.
   Csak a hátsókat tartjuk meg. A facingMode a megbízható jel — a feliratra
   ("camera2 0, facing back") csak akkor hagyatkozunk, ha a képesség nincs meg. */
function hatsoKamera(d) {
  try {
    const c = d.getCapabilities && d.getCapabilities();
    if (c && c.facingMode && c.facingMode.length) return c.facingMode.indexOf('environment') >= 0;
  } catch (e) { /* nincs getCapabilities — jöhet a felirat */ }
  return /back|rear|environment|h[áa]ts[óo]/i.test(d.label || '');
}

/* A nagy látószögű objektívet a Chrome nem adja ki az Android kamerarétegéből:
   a telefon csak a fő- és a makrókamerát listázza, és 1 alatti zoomot sem
   engedélyez. Objektívválasztás ezért nincs — a főkamerát használjuk. */
async function lencsekFelder() {
  try {
    const d = await navigator.mediaDevices.enumerateDevices();
    const videok = d.filter(x => x.kind === 'videoinput');
    const hatso = videok.filter(hatsoKamera);
    State.lencsek = hatso.length ? hatso : videok;
    return State.lencsek.length;
  } catch (e) {
    return 0;   // engedély nélkül nem listáz
  }
}

async function startCam(csendben) {
  stopCam();
  const vid = { width: { ideal: State.felb }, height: { ideal: State.felb } };
  const kam = State.lencsek[0];
  if (kam && kam.deviceId) vid.deviceId = { exact: kam.deviceId };
  else vid.facingMode = { ideal: 'environment' };
  try {
    State.stream = await navigator.mediaDevices.getUserMedia({ video: vid, audio: false });
    const v = $('video');
    v.srcObject = State.stream;
    await v.play().catch(() => { /* a watchdog újrapróbálja */ });
    for (const t of State.stream.getTracks()) {
      t.onended = () => { if (!document.hidden) startCam(true); };
    }
    camWatch.utolso = -1; camWatch.holt = 0;
    /* Az engedély megadása előtt a telefon felirat nélkül, hiányos
       képességekkel listáz, így a hátsó kamerákat nem lehet kiszűrni.
       Az első sikeres indítás után tehát újra kell kérni a listát. */
    if (!State.lencsek.length || State.lencsek.some(l => !l.label)) lencsekFelder();
    return true;
  } catch (e) {
    if (!csendben) toast('Kamera nem indult: ' + e.name + ' — a gomb a telefon kameráját nyitja', 5000);
    return false;
  }
}

/* Befagyás-figyelő: ha a videó ideje három ellenőrzésen át (kb. 6 mp) nem
   halad, pedig a képernyő látható és nincs felvétel folyamatban, újraindítjuk. */
const camWatch = { utolso: -1, holt: 0 };
setInterval(function camWatchdog() {
  if (document.hidden || !State.stream || State.pending) { camWatch.holt = 0; return; }
  if (!$('scCap').classList.contains('on')) return;
  const t = $('video').currentTime;
  if (t === camWatch.utolso) {
    if (++camWatch.holt >= 3) { camWatch.holt = 0; toast('Élőkép újraindítása…', 1500); startCam(true); }
  } else camWatch.holt = 0;
  camWatch.utolso = t;
}, 2000);

function fallbackCapture() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment';
  inp.onchange = () => {
    const f = inp.files && inp.files[0];
    if (f) createImageBitmap(f).then(bm => keszFelvetel(bm));
  };
  inp.click();
}

/* ===================== felvétel ===================== */

function pillanatPoz() {
  const P = G.Pos;
  return {
    ut: P.ut, pk: P.pk, szelveny: P.szelveny, lat: P.lat, lon: P.lon,
    acc: P.acc, tavolsag: P.tavolsag, pkForras: P.pkForras, pkBiztos: G.pkMegbizhato(),
  };
}

let gpsFigyelmeztetve = false;
async function keszFelvetel(src) {
  /* Nem tiltjuk meg a felvételt — a kép akkor is érték, ha a helyzet
     bizonytalan, és terepen nem lehet modális ablakkal vitázni. De egyszer
     el kell mondani, hogy ebből a felvételből hiányozni fog a szelvény. */
  if (!G.Pos.gpsHasznos && !gpsFigyelmeztetve) {
    gpsFigyelmeztetve = true;
    toast('A GPS pontatlan: ehhez a képhez nem kerül út és szelvény. ' +
      'A kép elkészül, a helyet az importálásnál kell megadni.', 9000);
  }
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw || !sh) { toast('Nem sikerült képet készíteni'); return; }
  const sc = Math.min(1, State.felb / Math.max(sw, sh));
  const w = Math.round(sw * sc), h = Math.round(sh * sc);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);

  State.pending = { canvas: c, pos: pillanatPoz(), ido: new Date(), tipus: State.tipus };

  c.toBlob(b => {
    const f = $('freeze');
    if (f.dataset.url) URL.revokeObjectURL(f.dataset.url);
    const u = URL.createObjectURL(b);
    f.dataset.url = u; f.src = u; f.style.display = 'block';
  }, 'image/jpeg', 0.7);

  // vegyes módban a típust is kérdezzük, különben csak a prioritást
  const vegyes = State.tipus === 'VEGYES';
  $('tipusBlokk').classList.toggle('hide', !vegyes);
  if (vegyes) {
    State.pending.tipus = null;
    jeloltAllit(document.querySelectorAll('#tipusGombok button'), null, 'tipus');
  }
  $('prio').classList.add('on');
}

/** Felirat a képre: csak az idő és a hely. A többi az adatban van. */
function belyegez(c, t) {
  const g = c.getContext('2d');
  const s = Math.max(13, Math.round(c.width / 46));
  const pad = Math.round(s * 0.7);
  g.font = '600 ' + s + 'px ui-monospace,"DejaVu Sans Mono",monospace';
  g.textBaseline = 'top';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(2, s / 5);
  g.strokeStyle = 'rgba(0,0,0,.85)';
  g.fillStyle = '#fff';
  let y = pad;
  for (const line of t) { g.strokeText(line, pad, y); g.fillText(line, pad, y); y += Math.round(s * 1.26); }
}

async function ment(prio) {
  const p = State.pending;
  if (!p) return;
  if (State.tipus === 'VEGYES' && !p.tipus) { toast('Előbb válaszd ki, mi ez'); return; }
  const resz = reszletAdat();   // a panel ürítése előtt kell kiolvasni
  State.pending = null;
  $('prio').classList.remove('on');
  $('freeze').style.display = 'none';

  const d = p.ido, pos = p.pos, id = uuid();
  const szTxt = G.szelvenyStr(pos.szelveny);
  const lezart = prio === 'LEZART';

  belyegez(p.canvas, [
    G.idoStr(d),
    (pos.ut || '?') + ' ut ' + szTxt + ' km  ' + (pos.pk === null ? '?' : pos.pk) + ' pk',
  ]);

  const blob = await new Promise(r => p.canvas.toBlob(r, 'image/jpeg', JPEG_Q));
  const nev = [State.mono, G.idoFajl(d), (pos.ut || 'X'),
    (pos.pk === null ? 'Xpk' : pos.pk + 'pk'),
    (pos.szelveny == null ? 'X' : pos.szelveny), prio, id].join('_') + '.jpg';

  const tetel = {
    uuid: id, ido: d.toISOString(), fajlnev: nev, mono: State.mono, userId: State.userId,
    hibatipus: p.tipus, hibatipus_valasztott: p.tipus,
    ut: pos.ut, oldalkod: pos.pk, szelveny_m: pos.szelveny,
    lat: pos.lat, lon: pos.lon, pontossag_m: pos.acc, uttol_m: pos.tavolsag,
    prioritas: lezart ? '' : prio,
    kezelesimod: PRIO_KEZ[prio],
    statusz: lezart ? 'LEZART' : 'NYITOTT',
    sav: State.lane || '', elemtipus: State.lane ? LANE_ELEM[State.lane] : '',
    megjegyzes: resz.megjegyzes,
    katyu_hossz_cm: resz.hossz, katyu_szelesseg_cm: resz.szel, katyu_melyseg_cm: resz.mely,
    /* Ellenőrzés módban a felvétel egy MÁR LÉTEZŐ hibához tartozik: az
       importáló ebből tudja, hogy nem kell új Hibak sort nyitni. */
    hiba_id: (State.mod === 'ellenor' && ELL.valasztott) ? ELL.valasztott.id : '',
    pk_forras: pos.pkForras, pk_biztos: pos.pkBiztos ? 1 : 0,
    feltoltve: 0, hiba: '', blob,
  };

  try { await dbPut(tetel); } catch (e) { toast('Mentés az eszközre nem sikerült!', 4000); }
  State.tetelek.push(tetel);
  szamlalok();

  const kellLetoltes = State.dl === 'mindig' || (State.dl === 'auto' && !hidKesz());
  if (kellLetoltes) letolt(blob, nev);

  reszletUrit();   // a következő felvétel ne örökölje az előző méreteit
  if (State.mod === 'ellenor' && ELL.valasztott) {
    /* Elengedjük a kiválasztást: enélkül a következő fotó csendben ugyanahhoz
       a hibához kapcsolódna. A hiba lapjára térünk vissza, nem a listára —
       ott látszik, hogy a munka megtörtént, és onnan lehet továbbmenni. */
    const volt = ELL.valasztott;
    ELL.valasztott = null;
    if (HIBA.h && HIBA.h.id === volt.id) { show('scHiba'); hibaRajzol(); }
    else { show('scEll'); ellRajzol(); }
    modsavRajzol();
  }
  const osszegzes = reszletSzoveg(resz);
  toast(szTxt + ' · ' + PRIO_NEV[prio] + (osszegzes ? ' · ' + osszegzes : '') + ' mentve', 1800);
  sorFeldolgoz(false);
}

function megse() {
  State.pending = null;
  $('prio').classList.remove('on');
  $('freeze').style.display = 'none';
  reszletUrit();
}

function szamlalok() {
  $('cnt').textContent = State.tetelek.length;
  $('startCnt').textContent = State.tetelek.length;
  upStatus();
}

/* ===================== Drive-híd ===================== */

const CSV_FEJ = ['uuid', 'ido', 'monogram', 'hibatipus', 'ut_id', 'oldalkod', 'szelveny_m',
  'lat', 'lon', 'pontossag_m', 'uttol_m', 'prioritas', 'kezelesimod',
  'keresztmetszeti_hely', 'elemtipus', 'pk_forras', 'pk_biztos', 'fajlnev',
  'statusz', 'hibatipus_valasztott', 'felhasznalo_id', 'megjegyzes',
  'katyu_hossz_cm', 'katyu_szelesseg_cm', 'katyu_melyseg_cm', 'hiba_id'];

/** Egy tétel egy oszlopának értéke. A CSV-export és a Drive-feltöltés is ezt
    használja, hogy a kettő soha ne csússzon el egymástól. */
function csvErtek(t, k) {
  switch (k) {
    case 'uuid': return t.uuid;
    case 'ido': return t.ido;
    case 'monogram': return t.mono;
    case 'felhasznalo_id': return t.userId || '';
    case 'megjegyzes': return t.megjegyzes || '';
    case 'katyu_hossz_cm': return t.katyu_hossz_cm == null ? '' : t.katyu_hossz_cm;
    case 'katyu_szelesseg_cm': return t.katyu_szelesseg_cm == null ? '' : t.katyu_szelesseg_cm;
    case 'katyu_melyseg_cm': return t.katyu_melyseg_cm == null ? '' : t.katyu_melyseg_cm;
    case 'hiba_id': return t.hiba_id || '';
    case 'hibatipus': return t.hibatipus || '';
    case 'hibatipus_valasztott': return t.hibatipus_valasztott || '';
    case 'ut_id': return t.ut || '';
    case 'oldalkod': return t.oldalkod == null ? '' : t.oldalkod;
    case 'szelveny_m': return t.szelveny_m == null ? '' : t.szelveny_m;
    case 'lat': return t.lat == null ? '' : t.lat.toFixed(7);
    case 'lon': return t.lon == null ? '' : t.lon.toFixed(7);
    case 'pontossag_m': return t.pontossag_m == null ? '' : Math.round(t.pontossag_m);
    case 'uttol_m': return t.uttol_m == null ? '' : Math.round(t.uttol_m);
    case 'prioritas': return t.prioritas || '';
    case 'kezelesimod': return t.kezelesimod || '';
    case 'statusz': return t.statusz || '';
    case 'keresztmetszeti_hely': return t.sav || '';
    case 'elemtipus': return t.elemtipus || '';
    case 'pk_forras': return t.pk_forras;
    case 'pk_biztos': return t.pk_biztos;
    case 'fajlnev': return t.fajlnev;
    default: return '';
  }
}

function hidKesz() { return State.url.length > 10 && State.tok.length > 0; }

/** Wifi-felismerés. A böngésző nem mindig tudja megmondani a kapcsolat
    típusát; ilyenkor inkább nem töltünk fel magától, mint hogy észrevétlenül
    elfogyasszuk a mobiladatot. */
function halozatTipus() {
  const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  if (c && typeof c.type === 'string' && c.type) return c.type;
  return null;
}
function szabadFeltolteni() {
  if (!navigator.onLine) return false;
  if (State.halo === 'kezi') return false;
  if (State.halo === 'mind') return true;
  return halozatTipus() === 'wifi';
}

function b64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

/* A kérés szándékosan text/plain, mert így a böngésző nem küld CORS-előkérést,
   amit az Apps Script nem kezel. */
async function hid(muvelet, adat, idozites) {
  const vez = new AbortController();
  const ido = setTimeout(() => vez.abort(), idozites || 60000);
  try {
    const v = await fetch(State.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ token: State.tok, muvelet }, adat)),
      signal: vez.signal,
    });
    if (!v.ok) throw new Error('HTTP ' + v.status);
    const j = await v.json();
    if (j.hiba) throw new Error(j.hiba);
    return j;
  } finally { clearTimeout(ido); }
}

function meta(t) {
  const m = {};
  for (const k of CSV_FEJ) m[k] = csvErtek(t, k);
  return m;
}

let sorFut = false;
async function sorFeldolgoz(kezi) {
  if (sorFut || !hidKesz()) return;
  if (!kezi && !szabadFeltolteni()) return;
  if (kezi && !navigator.onLine) { toast('Nincs internet — később megy'); return; }
  const varok = State.tetelek.filter(t => !t.feltoltve);
  if (!varok.length) { if (kezi) toast('Nincs feltöltésre váró tétel'); return; }
  sorFut = true;
  let ok = 0, rossz = 0;
  try {
    for (const t of varok) {
      try {
        await hid('feltolt', { nev: t.fajlnev, mime: 'image/jpeg', adat: await b64(t.blob), meta: meta(t) });
        t.feltoltve = 1; t.hiba = '';
        await dbPut(t);
        ok++;
      } catch (e) {
        rossz++; t.hiba = String(e.message || e);
        if (rossz >= 3) break;   // hálózati hiba: most nincs értelme tovább
      }
      upStatus();
    }
  } finally {
    sorFut = false;
    upStatus();
    if (kezi) toast(ok + ' feltöltve' + (rossz ? ', ' + rossz + ' sikertelen' : ''), 2600);
  }
  if (ok) allapotFrissit(false);   // hátha a korábbiakkal közben történt valami
}

/* Visszacsatolás az asztali oldalról. Eddig egyirányú volt a dolog: a telefon
   feltöltött, és utána semmit nem tudott arról, mi lett a képpel. Ezért a
   tétellista és a telefon tárolója a nap végén is tele maradt, kézzel kellett
   takarítani — és közben nem volt látszó különbség a feldolgozott és a még
   várakozó tétel között.

   Innentől a telefon megkérdezi a naplót. Amiről kiderül, hogy készen van
   vagy elvetettük, annak a KÉPÉT eldobja (az foglalja a helyet), a sort
   viszont megtartja a napi listában, jelöléssel — hogy a bejárás végén
   látszódjon, mi történt, és ne tűnjön el a munka nyomtalanul. */
const ALLAPOT_NEV = { kesz: 'feldolgozva', elvetve: 'elvetve', torolve: 'törölve' };

async function allapotFrissit(kezi) {
  if (!hidKesz()) { if (kezi) toast('A Drive-híd nincs beállítva'); return; }
  const varok = State.tetelek.filter(t => t.feltoltve && !t.allapot);
  if (!varok.length) { if (kezi) toast('Nincs mit frissíteni'); return; }
  try {
    const j = await hid('allapotok', { uuidk: varok.map(t => t.uuid) }, 30000);
    const all = j.allapotok || {};
    let takaritva = 0;
    for (const t of varok) {
      const a = all[t.uuid];
      if (!a || a === 'uj') continue;
      t.allapot = a;
      if (t.blob && (a === 'kesz' || a === 'elvetve' || a === 'torolve')) {
        t.blob = null;          // a kép helye felszabadul, a sor megmarad
        takaritva++;
      }
      await dbPut(t);
    }
    szamlalok();
    if (kezi || takaritva) {
      toast(takaritva
        ? takaritva + ' kép helye felszabadult — az asztali oldalon feldolgozva'
        : 'Nincs új állapot', 3000);
    }
    if ($('scList').classList.contains('on')) rajzolLista();
  } catch (e) {
    if (kezi) toast('Állapotok nem frissültek: ' + e.message, 4000);
  }
}

/** Már feltöltött tétel módosításának visszaszinkronizálása. */
async function frissitFent(t) {
  if (!hidKesz() || !t.feltoltve) return;
  try { await hid('frissit', { uuid: t.uuid, meta: meta(t) }, 25000); }
  catch (e) { toast('A Drive-on nem sikerült frissíteni: ' + (e.message || e), 4000); }
}

function upStatus() {
  const el = $('sUp');
  if (!hidKesz()) { el.textContent = ''; el.className = 'pill'; return; }
  const n = State.tetelek.filter(t => !t.feltoltve).length;
  if (n === 0) { el.textContent = 'Drive ✓'; el.className = 'pill ok'; }
  else { el.textContent = '↑ ' + n + ' vár'; el.className = 'pill warn'; }
}

setInterval(() => sorFeldolgoz(false), 20000);
window.addEventListener('online', () => sorFeldolgoz(false));

/* ===================== felhasználók ===================== */

function userekBetolt() {
  try { State.userek = JSON.parse(localStorage.getItem('userek') || '[]'); }
  catch (e) { State.userek = []; }
  return State.userek;
}

/** Lista frissítése a Drive-ról. Offline is működik utána, mert eltesszük. */
async function userekFrissit(csendben) {
  if (!hidKesz()) { if (!csendben) toast('Előbb a Drive-híd kell'); return false; }
  try {
    const j = await hid('felhasznalok', {}, 25000);
    if (!j.felhasznalok || !j.felhasznalok.length) throw new Error('üres lista');
    State.userek = j.felhasznalok;
    localStorage.setItem('userek', JSON.stringify(State.userek));
    userSelectFeltolt();
    if (!csendben) toast(State.userek.length + ' felhasználó betöltve');
    return true;
  } catch (e) {
    if (!csendben) toast('Nem sikerült: ' + (e.message || e), 5000);
    return false;
  }
}

function userValaszt(u) {
  State.userId = u.id; State.userNev = u.nev; State.mono = (u.mono || '').toUpperCase();
  localStorage.setItem('userId', State.userId);
  localStorage.setItem('userNev', State.userNev);
  localStorage.setItem('mono', State.mono);
  $('fMono').value = State.mono;
  $('fUser').value = State.userId;
  monoKiir();
}

/* A monogram a felhasználó adata, nem külön beállítás — a törzsadatból jön.
   A kézi mező csak akkor kell, ha nincs kiválasztott felhasználó: ilyenkor
   a Drive-híd sincs beállítva, és a fájlnévbe mégis kell valami. */
function monoKiir() {
  const van = !!State.userId;
  const blokk = $('monoBlokk'), ki = $('monoKi');
  if (blokk) blokk.classList.toggle('hide', van);
  if (!ki) return;
  ki.textContent = van
    ? 'Monogram: ' + (State.mono || '—') + ' — a felhasználó törzsadatából, a fájlnevekbe ez kerül.'
    : 'Nincs kiválasztott felhasználó, ezért a monogramot kézzel kell megadni.';
}

function userSelectFeltolt() {
  const sel = $('fUser');
  sel.innerHTML = '<option value="">— nincs kiválasztva —</option>';
  for (const u of State.userek) {
    const o = document.createElement('option');
    o.value = u.id;
    o.textContent = u.nev + (u.mono ? ' (' + u.mono + ')' : '');
    sel.appendChild(o);
  }
  sel.value = State.userId || '';
}

/* ===================== ellenőrzés mód =====================
   A cél szűk és szándékosan az: a helyszínen készült javítási fotó a MÁR
   RÖGZÍTETT hibához kapcsolódjon, ne hozzon létre új hibát. Ezért a lista
   nem térkép, hanem távolság szerint rendezett sor — menet közben az
   használható, és előbb is kész volt. */

const ELL = { hibak: [], betoltve: 0, valasztott: null, mindet: false,
  terkep: false, latoszog: 1200, pontok: [] };
let belyegKesobb = null;
const ELL_MAX_M = 1500;      // ennél távolabbit nem kínálunk fel
const ELL_KOZEL_M = 40;      // ezen belül kiemeljük: nagy esély, hogy ez az
const ELL_FRISS_MS = 600000; // 10 percen belül nem kérjük újra

async function ellIndit() {
  State.mod = 'ellenor';
  napiMent();
  show('scEll');
  modsavRajzol();
  ellRajzol();
  if (!ELL.hibak.length || Date.now() - ELL.betoltve > ELL_FRISS_MS) await ellBetolt();
}

async function ellBetolt(kenyszer) {
  if (!hidKesz()) {
    $('eAllapot').textContent = 'A Drive-híd nincs beállítva, ezért a nyitott hibák nem kérhetők le.';
    return;
  }
  if (!kenyszer && ELL.hibak.length && Date.now() - ELL.betoltve < ELL_FRISS_MS) return;
  $('eAllapot').textContent = 'Nyitott hibák betöltése…';
  try {
    const j = await hid('nyitottHibak', { szakag: 'A' }, 30000);
    ELL.hibak = j.hibak || [];
    ELL.betoltve = Date.now();
    $('eAllapot').textContent = ELL.hibak.length
      ? ELL.hibak.length + ' nyitott hiba az A szakágban'
      : 'Nincs nyitott hiba az A szakágban.';
  } catch (e) {
    /* Offline is használható marad azzal, ami már megvan — terepen ez
       többet ér, mint egy üres lista és egy hibaüzenet. */
    $('eAllapot').textContent = ELL.hibak.length
      ? 'A lista nem frissült (' + e.message + '), a korábbi adatok látszanak.'
      : 'Nem sikerült betölteni: ' + e.message;
  }
  ellRajzol();
}

/* A távolság a koordinátákból, ahol van. Szelvény szerinti becslés ott, ahol
   a hibának nincs koordinátája — ugyanazon az úton és pályán a szelvények
   méterben vannak, tehát a különbség jó közelítés. */
function ellTavolsag(h) {
  const P = G.Pos;
  if (h.lat !== null && h.lon !== null && P.lat !== null) {
    return G.haversine(P.lat, P.lon, h.lat, h.lon);
  }
  if (P.ut && h.ut === P.ut && String(h.oldal) === String(P.pk) &&
      P.szelveny != null && isFinite(h.szelveny)) {
    return Math.abs(h.szelveny - P.szelveny);
  }
  return null;
}

function ellRajzol() {
  const P = G.Pos;
  $('eHely').textContent = (P.ut && P.szelveny != null)
    ? P.ut + ' ' + G.pkStr(P.pk) + ' ' + G.szelvenyStr(P.szelveny)
    : '—';
  const acc = $('eAcc');
  if (P.acc === null) { acc.textContent = 'GPS keresése…'; acc.className = 'pill warn'; }
  else if (!P.gpsHasznos) { acc.textContent = '±' + Math.round(P.acc) + ' m — pontatlan'; acc.className = 'pill bad'; }
  else { acc.textContent = '±' + Math.round(P.acc) + ' m'; acc.className = 'pill ok'; }
  $('ellCnt').textContent = State.tetelek.length;

  const mind = ELL.hibak
    .map(h => ({ h, t: ellTavolsag(h) }))
    .sort((a, b) => (a.t === null ? 1e9 : a.t) - (b.t === null ? 1e9 : b.t));
  const kozeli = mind.filter(x => x.t === null || x.t <= ELL_MAX_M);
  /* Irodából minden hiba messze van, és a szűrt lista üres — az viszont úgy
     néz ki, mintha nem működne. Ilyenkor mutassuk mind, és írjuk meg, miért. */
  const mindet = ELL.mindet || !kozeli.length;
  const lista = (mindet ? mind : kozeli).slice(0, 40);
  if (ELL.hibak.length) {
    $('eAllapot').textContent = mindet
      ? (kozeli.length
        ? ELL.hibak.length + ' nyitott hiba · mind látszik, távolság szerint'
        : ELL.hibak.length + ' nyitott hiba · egyik sem ' + (ELL_MAX_M / 1000) +
          ' km-en belül, ezért mind látszik')
      : kozeli.length + ' hiba a környéken · ' + ELL.hibak.length + ' összesen';
  }

  /* Térképnézetben ugyanez a halmaz látszik, csak másképp. A lista
     kirajzolását ilyenkor is elvégezzük — olcsó, és a visszaváltás azonnali. */
  $('ellBody').classList.toggle('hide', ELL.terkep);
  $('ellTerkepHely').classList.toggle('hide', !ELL.terkep);
  if (ELL.terkep) ellTerkepRajzol(lista);

  const el = $('ellBody');
  const sig = (mindet ? 'M' : 'K') +
    lista.map(x => x.h.id + ':' + (x.t === null ? 'x' : Math.round(x.t / 5))).join('|');
  if (el.dataset.sig === sig) return;   // 1 Hz-en újraépítve a koppintás elvesznék
  el.dataset.sig = sig;
  el.innerHTML = '';
  if (!lista.length) return;

  belyegKesobb = lista;
  for (const { h, t } of lista) {
    const b = document.createElement('div');
    b.className = 'hibaKartya' + (t !== null && t <= ELL_KOZEL_M ? ' kozel' : '');
    const tav = document.createElement('div');
    tav.className = 'tav';
    tav.innerHTML = t === null
      ? '—<small>ismeretlen</small>'
      : (t < 1000 ? Math.round(t) + '<small>méter</small>'
        : (t / 1000).toFixed(1).replace('.', ',') + '<small>km</small>');
    const mit = document.createElement('div');
    mit.className = 'mit';
    const hol = document.createElement('div');
    hol.className = 'hol';
    hol.textContent = h.ut + ' ' + G.pkStr(parseInt(h.oldal, 10)) + ' ' +
      (isFinite(h.szelveny) ? G.szelvenyStr(h.szelveny) : '—');
    const mi = document.createElement('div');
    mi.className = 'mi';
    mi.textContent = (h.leiras || h.tipus || 'hiba') +
      (h.kezeles ? ' · ' + nev(KEZ_NEV, h.kezeles) : '');
    mit.appendChild(hol); mit.appendChild(mi);
    const jel = document.createElement('div');
    jel.className = 'jel ' + (h.prio || '').toLowerCase();
    jel.textContent = nev(PRIO_NEV, h.prio) || '—';
    /* A bélyeg és a szöveg két külön érintési terület: a képre a nagy kép
       nyílik, a szövegre az adatlap. Ezért a kártya nem gomb többé, hanem
       sor — a gombok benne vannak. */
    const bely = document.createElement('button');
    bely.className = 'bely';
    bely.dataset.bely = h.id;
    bely.innerHTML = h.foto ? '<span>&#8230;</span>' : '<span>&#9723;</span>';
    bely.onclick = e => { e.stopPropagation(); hibaNyit(h, 'kep'); };

    /* A fotó a leggyakoribb művelet: ne kelljen hozzá előbb megnyitni a
       hibát. A kártyán lévő gomb egyenesen a kamerához visz. */
    const fg = document.createElement('button');
    fg.className = 'fotoGomb';
    fg.innerHTML = '&#128247;';
    fg.title = 'Fotó ehhez a hibához';
    fg.onclick = e => { e.stopPropagation(); ellValaszt(h); };

    b.appendChild(tav); b.appendChild(bely); b.appendChild(mit); b.appendChild(jel);
    b.appendChild(fg);
    b.onclick = () => hibaNyit(h, 'info');
    el.appendChild(b);
  }
}

/* ===================== hibaképek =====================
   A Drive-ról lekért képeket eltároljuk, mert ugyanazt a hibát a nap során
   többször megnézi az ember, és minden alkalommal újra letölteni pazarlás —
   terepen adatforgalom, a mérnökségen várakozás. A bélyeg és a nagy kép külön
   tárolódik: a listához tízszer kevesebb adat is elég.

   A kulcs a fájlnév, nem a hiba azonosítója: ha a hibához új fotó kerül, az új
   fájlnévvel jön, tehát a régi bélyeg nem marad ott tévesen. */

const KEP_TAR = new Map();     // fajlnev|meret -> dataURL
const KEP_FOLYIK = new Map();  // ugyanaz -> Promise, hogy ne kérjük kétszer

async function hibaKepKer(fajlnev, meret) {
  if (!fajlnev || !hidKesz()) return null;
  const kulcs = fajlnev + '|' + meret;
  if (KEP_TAR.has(kulcs)) return KEP_TAR.get(kulcs);
  if (KEP_FOLYIK.has(kulcs)) return KEP_FOLYIK.get(kulcs);

  const p = (async () => {
    try {
      const j = await hid('hibaKep', { fajlnev, meret }, 40000);
      if (!j.adat) return null;
      const url = 'data:' + (j.mime || 'image/jpeg') + ';base64,' + j.adat;
      KEP_TAR.set(kulcs, url);
      /* A nagy kép mellé a bélyeget is eltároljuk, ha az még nincs: így a
         listához nem kell újabb kérés. */
      if (meret === 'nagy' && !KEP_TAR.has(fajlnev + '|kicsi')) {
        KEP_TAR.set(fajlnev + '|kicsi', url);
      }
      return url;
    } catch (e) {
      return null;
    } finally {
      KEP_FOLYIK.delete(kulcs);
    }
  })();
  KEP_FOLYIK.set(kulcs, p);
  return p;
}

/* A lista bélyegeit egyenként, a megjelenés után töltjük — így a lista
   azonnal megjelenik, és a képek utána érkeznek, nem egymásra várva. */
async function belyegekTolt(lista) {
  for (const { h } of lista) {
    if (!h.foto) continue;
    const url = await hibaKepKer(h.foto, 'kicsi');
    if (!url) continue;
    const hely = document.querySelector('[data-bely="' + h.id + '"]');
    if (!hely) continue;
    hely.innerHTML = '';
    const im = document.createElement('img');
    im.src = url;
    im.alt = '';
    hely.appendChild(im);
  }
}

/* ===================== hiba részletei: három alnézet =====================
   Kép, info, térkép. Mindegyik mindent megmutat, csak a hangsúly más: a nagy
   területen a kiválasztott nézet van, alatta mindig ott az adatsáv, és a
   másik kettő kicsiben, koppintásra váltható. */

const HIBA = { h: null, nezet: 'kep' };

function hibaNyit(h, nezet) {
  HIBA.h = h;
  HIBA.nezet = nezet || 'kep';
  show('scHiba');
  hibaRajzol();
}

function hibaNezet(n) {
  HIBA.nezet = n;
  hibaRajzol();
}

function hibaAdatSor(h) {
  const t = ellTavolsag(h);
  const r = [];
  r.push('<span><b>' + h.ut + ' ' + G.pkStr(parseInt(h.oldal, 10)) + ' ' +
    (isFinite(h.szelveny) ? G.szelvenyStr(h.szelveny) : '—') + '</b></span>');
  if (t !== null) r.push('<span>' + (t < 1000 ? Math.round(t) + ' m' :
    (t / 1000).toFixed(1).replace('.', ',') + ' km') + ' innen</span>');
  if (h.prio) r.push('<span>' + nev(PRIO_NEV, h.prio) + '</span>');
  if (h.kezeles) r.push('<span>' + nev(KEZ_NEV, h.kezeles) + '</span>');
  return r.join('');
}

function hibaRajzol() {
  const h = HIBA.h;
  if (!h) return;
  $('hibaCim').textContent = h.ut + ' ' + G.pkStr(parseInt(h.oldal, 10)) + ' ' +
    (isFinite(h.szelveny) ? G.szelvenyStr(h.szelveny) : '');
  for (const b of document.querySelectorAll('.fulek button')) {
    b.classList.toggle('aktiv', b.dataset.nezet === HIBA.nezet);
  }
  const nagy = $('hibaNagy');
  nagy.className = 'nagyHely ' + HIBA.nezet;
  $('hibaAdat').innerHTML = hibaAdatSor(h);

  /* Info: a teljes adatlap. Itt mondjuk el azt is, amit a sávba nem fér. */
  const t = ellTavolsag(h);
  $('hibaInfo').innerHTML = '<dl>' + [
    ['Hiba azonosító', h.id],
    ['Hely', h.ut + ' ' + G.pkStr(parseInt(h.oldal, 10)) + ' ' +
      (isFinite(h.szelveny) ? G.szelvenyStr(h.szelveny) : '—')],
    ['Leírás', h.leiras || '—'],
    ['Hibatípus', h.tipus || '—'],
    ['Elemtípus', h.elemtipus || '—'],
    ['Prioritás', nev(PRIO_NEV, h.prio) || '—'],
    ['Kezelési mód', nev(KEZ_NEV, h.kezeles) || '—'],
    ['Távolság', t === null ? 'nem meghatározható' : Math.round(t) + ' m'],
    ['Koordináta', (h.lat !== null && h.lon !== null)
      ? h.lat.toFixed(6) + ', ' + h.lon.toFixed(6) : 'nincs'],
    ['Fotó', h.foto || 'nincs'],
  ].map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>';

  /* Kép: a nagy változat, ha megvan. */
  const im = $('hibaKep');
  const all = $('hibaKepAllapot');
  if (!h.foto) {
    im.removeAttribute('src');
    all.textContent = 'Ehhez a hibához nincs fotó a Fotok táblában.';
  } else {
    const kesz = KEP_TAR.get(h.foto + '|nagy') || KEP_TAR.get(h.foto + '|kicsi');
    if (kesz) { im.src = kesz; all.textContent = ''; }
    else { im.removeAttribute('src'); all.textContent = 'Kép betöltése…'; }
    hibaKepKer(h.foto, 'nagy').then(url => {
      if (HIBA.h !== h) return;        // közben másik hibára lépett
      if (url) { im.src = url; all.textContent = ''; }
      else if (!kesz) all.textContent = 'A kép nem érhető el a Drive-on.';
    });
  }

  /* Térkép: a nagy és a kicsi is ugyanabból a rajzolóból. */
  hibaTerkepRajzol();
  hibaKicsikRajzol();
}

function hibaTerkepKozep(h) {
  if (h.lat !== null && h.lon !== null) return { lat: h.lat, lon: h.lon };
  if (G.Pos.lat !== null) return { lat: G.Pos.lat, lon: G.Pos.lon };
  return null;
}

function hibaTerkepRajzol() {
  const h = HIBA.h;
  const cv = $('hibaTerkep');
  const kozep = hibaTerkepKozep(h);
  if (!kozep || !window.Terkep) return;
  window.Terkep.rajzol(cv, kozep, ELL.hibak, G.Pos.lat !== null ? G.Pos : null,
    { latoszogM: 900, valasztottId: h.id });
}

/* A két nem hangsúlyos nézet kicsiben, koppintásra váltható. */
function hibaKicsikRajzol() {
  const h = HIBA.h;
  const el = $('hibaKicsik');
  el.innerHTML = '';
  const mas = ['kep', 'info', 'terkep'].filter(n => n !== HIBA.nezet);
  for (const n of mas) {
    const b = document.createElement('button');
    b.onclick = () => hibaNezet(n);
    if (n === 'kep') {
      const url = h.foto && (KEP_TAR.get(h.foto + '|kicsi') || KEP_TAR.get(h.foto + '|nagy'));
      if (url) { const i = document.createElement('img'); i.src = url; b.appendChild(i); }
      else {
        const u = document.createElement('span');
        u.className = 'ures';
        u.textContent = h.foto ? 'töltés…' : 'nincs fotó';
        b.appendChild(u);
      }
    } else if (n === 'info') {
      /* Az info-csempén a lényeg látszódjon, ne egy üres doboz: a leírás és
         a prioritás az, amiért az ember átlépne ide. */
      const d = document.createElement('span');
      d.className = 'miniInfo';
      d.innerHTML = '<b>' + (h.leiras || h.tipus || 'hiba') + '</b>' +
        (h.prio ? '<i>' + nev(PRIO_NEV, h.prio) + '</i>' : '');
      b.appendChild(d);
    } else if (n === 'terkep') {
      const cv = document.createElement('canvas');
      b.appendChild(cv);
      /* A méret csak a beillesztés után ismert, ezért a rajzolás utána jön. */
      setTimeout(() => {
        const kozep = hibaTerkepKozep(h);
        if (kozep && window.Terkep) {
          window.Terkep.rajzol(cv, kozep, ELL.hibak, G.Pos.lat !== null ? G.Pos : null,
            { latoszogM: 1400, valasztottId: h.id });
        }
      }, 0);
    }
    const c = document.createElement('span');
    c.className = 'cimke';
    c.textContent = n === 'kep' ? 'kép' : (n === 'info' ? 'info' : 'térkép');
    b.appendChild(c);
    el.appendChild(b);
  }
}

/* A lista térképen. A középpont a saját helyzet, ha van; különben a
   legközelebbi hiba — enélkül GPS nélkül üres területre néznénk. */
function ellTerkepRajzol(lista) {
  const cv = $('ellTerkep');
  const P = G.Pos;
  let kozep = null;
  if (P.lat !== null && P.gpsHasznos) kozep = { lat: P.lat, lon: P.lon };
  else {
    const elso = (lista || []).map(x => x.h).find(h => h.lat !== null);
    if (elso) kozep = { lat: elso.lat, lon: elso.lon };
  }
  if (!kozep || !window.Terkep) return;
  ELL.pontok = window.Terkep.rajzol(cv, kozep, ELL.hibak,
    (P.lat !== null && P.gpsHasznos) ? P : null,
    { latoszogM: ELL.latoszog }) || [];
}

function ellTerkepKoppint(e) {
  const cv = $('ellTerkep');
  const r = cv.getBoundingClientRect();
  const t = window.Terkep.talalat(ELL.pontok, e.clientX - r.left, e.clientY - r.top, 26);
  if (!t) return;
  const h = ELL.hibak.find(x => x.id === t.id);
  if (h) hibaNyit(h, 'info');
}

/* A kiválasztott hibához a gyors fotó mód kameráját használjuk, de a felvétel
   nem új hibát hoz létre: a kész sor a meglévő Hiba_ID-re hivatkozik. */
async function ellValaszt(h) {
  ELL.valasztott = h;
  State.mod = 'ellenor';
  napiMent();
  show('scCap');
  modsavRajzol();
  if (!State.stream) await startCam();
  rajzol();
  toast('Kiválasztva: ' + h.ut + ' ' + G.pkStr(parseInt(h.oldal, 10)) + ' ' +
    (isFinite(h.szelveny) ? G.szelvenyStr(h.szelveny) : '') +
    ' — a fotó ehhez a hibához kerül', 5000);
}

/* ===================== részletek a felvételhez =====================
   Nem kötelező út: aki nem nyitja ki, annak a folyamat változatlan. A három
   méret és a megjegyzés a CSV `megjegyzes` oszlopába kerül, onnan pedig a
   Hibak tábla Megjegyzes mezőjébe. Ez ideiglenes megoldás: a végleges helye
   a burkolatmegfigyelés-részletek tábla, ha az bekötésre kerül. */

function reszletNyitZar() {
  const b = $('reszletBlokk'), g = $('reszletNyit');
  const nyitva = b.classList.toggle('hide') === false;
  g.classList.toggle('nyitva', nyitva);
  g.textContent = nyitva ? '− részletek elrejtése' : '+ részletek hozzáadása';
  if (nyitva) $('rHossz').focus();
}

function reszletUrit() {
  for (const id of ['rHossz', 'rSzel', 'rMely', 'rMegj']) { const e = $(id); if (e) e.value = ''; }
  const b = $('reszletBlokk'), g = $('reszletNyit');
  if (b) b.classList.add('hide');
  if (g) { g.classList.remove('nyitva'); g.textContent = '+ részletek hozzáadása'; }
}

/* A méretek külön számként mennek, nem szövegbe gyúrva: a céljuk a
   BurkolatMegfigyelesReszletek lap három cm-mezője, és onnan számolható
   terület. Szövegként később ki kellene bányászni őket. */
function reszletAdat() {
  const sz = id => {
    const v = parseFloat(($(id) && $(id).value) || '');
    return (isFinite(v) && v > 0) ? Math.round(v) : null;
  };
  return {
    hossz: sz('rHossz'), szel: sz('rSzel'), mely: sz('rMely'),
    megjegyzes: (($('rMegj') && $('rMegj').value) || '').trim(),
  };
}

/** Csak a visszajelzéshez — a táblába a számok mennek, nem ez a szöveg. */
function reszletSzoveg(r) {
  const reszek = [];
  if (r.hossz !== null || r.szel !== null) {
    reszek.push((r.hossz !== null ? r.hossz : '?') + '×' + (r.szel !== null ? r.szel : '?') + ' cm');
  }
  if (r.mely !== null) reszek.push(r.mely + ' cm mély');
  if (r.megjegyzes) reszek.push(r.megjegyzes);
  return reszek.join(', ');
}

/* ===================== képnéző ===================== */

let nezoUrl = null;
function kepNezo(t) {
  if (nezoUrl) URL.revokeObjectURL(nezoUrl);
  if (!t.blob) {
    toast('Ez a kép már a helyén van a Drive-on, a telefonról felszabadult', 4000);
    return;
  }
  nezoUrl = URL.createObjectURL(t.blob);
  $('viewerImg').src = nezoUrl;
  $('viewerCap').textContent = (t.ut || '?') + ' ' + G.pkStr(t.oldalkod) + ' · ' +
    G.szelvenyStr(t.szelveny_m) + ' · ' + t.ido.slice(11, 19) + ' · ' +
    (TIPUS_NEV[t.hibatipus] || '') + ' · ' + (t.statusz === 'LEZART' ? 'lezárt' : PRIO_NEV[t.prioritas] || '');
  $('viewer').classList.add('on');
}
/* A nézőbe kész kép-URL is betehető, nem csak saját felvétel: az ellenőrzés
   módban a Drive-ról letöltött kép dataURL-ként érkezik, amihez nem tartozik
   objektum-URL, tehát nem is kell felszabadítani. */
function nezoNyitUrl(url, feliratHtml) {
  if (nezoUrl) { URL.revokeObjectURL(nezoUrl); nezoUrl = null; }
  $('viewerImg').src = url;
  $('viewerCap').innerHTML = feliratHtml || '';
  $('viewer').classList.add('on');
}

function kepNezoZar() {
  $('viewer').classList.remove('on');
  $('viewerImg').removeAttribute('src');
  if (nezoUrl) { URL.revokeObjectURL(nezoUrl); nezoUrl = null; }
}

/* ===================== lista és szerkesztés ===================== */

function rajzolLista() {
  const b = $('listBody');
  if (!State.tetelek.length) {
    b.innerHTML = '<div class="empty">Még nincs rögzített tétel.</div>';
    return;
  }
  b.innerHTML = '';
  for (const t of State.tetelek.slice().reverse()) {
    const d = document.createElement('div');
    d.className = 'item';
    const img = document.createElement('img');
    if (t.blob) img.src = URL.createObjectURL(t.blob);
    else { img.removeAttribute('src'); img.alt = 'a kép már a Drive-on van'; }
    img.onload = () => setTimeout(() => URL.revokeObjectURL(img.src), 1000);
    img.onclick = () => kepNezo(t);

    const m = document.createElement('div');
    m.className = 'meta';
    m.innerHTML =
      '<div class="r1">' + (t.ut || '?') + ' ' + G.pkStr(t.oldalkod) + ' · ' +
        G.szelvenyStr(t.szelveny_m) + '</div>' +
      '<div class="r2">' + t.ido.slice(11, 19) + ' · ' + (TIPUS_NEV[t.hibatipus] || '?') + ' · ' +
        (t.statusz === 'LEZART' ? 'lezárt' : (PRIO_NEV[t.prioritas] || '')) +
        (t.sav ? ' · ' + LANE_NEV[t.sav] : '') + '</div>' +
      '<div class="r3">' +
        '<span class="pill">±' + (t.pontossag_m == null ? '?' : Math.round(t.pontossag_m)) + ' m</span>' +
        (t.pk_biztos ? '' : '<span class="pill warn">pálya ellenőrzendő</span>') +
        (t.allapot ? '<span class="pill ok">' + (ALLAPOT_NEV[t.allapot] || t.allapot) + '</span>' : '') +
        (hidKesz() ? (t.feltoltve ? '<span class="pill ok">Drive ✓</span>'
                                  : '<span class="pill warn">feltöltésre vár</span>') : '') +
      '</div>';

    const g = document.createElement('div');
    g.className = 'gombok';
    const szerk = document.createElement('button');
    szerk.textContent = 'Javít';
    szerk.onclick = () => szerkesztNyit(t);
    const del = document.createElement('button');
    del.textContent = 'Töröl';
    del.onclick = async () => {
      if (!confirm('Törlöd ezt a tételt az appból?')) return;
      await dbDel(t.uuid);
      State.tetelek = State.tetelek.filter(x => x.uuid !== t.uuid);
      szamlalok(); rajzolLista();
    };
    g.append(szerk, del);
    d.append(img, m, g);
    b.appendChild(d);
  }
}

function szerkesztNyit(t) {
  State.szerkesztett = t;
  $('eUt').value = t.ut || '';
  $('eOldal').value = String(t.oldalkod == null ? 0 : t.oldalkod);
  $('eSz').value = t.szelveny_m == null ? '' : t.szelveny_m;
  $('eTipus').value = t.hibatipus || 'BUR_KATYU';
  $('ePrio').value = t.statusz === 'LEZART' ? 'LEZART' : (t.prioritas || 'KOZEPES');
  $('eSav').value = t.sav || '';
  $('editInfo').textContent = t.feltoltve
    ? 'Ez a tétel már fent van a Drive-on — a mentés ott is frissíti. A kép nem változik.'
    : 'Ez a tétel még nem ment fel a Drive-ra; a javítás a feltöltéskor érvényesül.';
  show('scEdit');
}

async function szerkesztMent() {
  const t = State.szerkesztett;
  if (!t) return;
  t.ut = $('eUt').value.trim() || null;
  t.oldalkod = parseInt($('eOldal').value, 10);
  t.szelveny_m = $('eSz').value === '' ? null : parseInt($('eSz').value, 10);
  t.hibatipus = $('eTipus').value;
  t.hibatipus_valasztott = t.hibatipus;
  const p = $('ePrio').value;
  t.statusz = p === 'LEZART' ? 'LEZART' : 'NYITOTT';
  t.prioritas = p === 'LEZART' ? '' : p;
  t.kezelesimod = PRIO_KEZ[p];
  t.sav = $('eSav').value;
  t.elemtipus = t.sav ? LANE_ELEM[t.sav] : '';
  try { await dbPut(t); } catch (e) { toast('Mentés nem sikerült', 3000); return; }
  await frissitFent(t);
  State.szerkesztett = null;
  toast('Javítva');
  rajzolLista(); show('scList');
}

/* ===================== export ===================== */

function csvExport() {
  if (!State.tetelek.length) { toast('Nincs mit exportálni'); return; }
  const sor = t => CSV_FEJ.map(k => {
    const s = String(csvErtek(t, k));
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';');
  const csv = '﻿' + CSV_FEJ.join(';') + '\n' + State.tetelek.map(sor).join('\n') + '\n';
  letolt(new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    'terep_' + State.mono + '_' + G.idoFajl(new Date()).slice(0, 8) + '.csv');
  toast('CSV letöltve');
}

async function osszesLetolt() {
  if (!State.tetelek.length) { toast('Nincs kép'); return; }
  toast('Letöltés indul… ' + State.tetelek.length + ' kép', 3000);
  for (const t of State.tetelek) {
    if (!t.blob) { toast('Ez a kép már a helyén van a Drive-on', 3500); return; }
    letolt(t.blob, t.fajlnev);
    await new Promise(r => setTimeout(r, 450));
  }
}

/* ===================== kilépés ===================== */

let kilepVar = 0;
function kilepes(gomb) {
  const most = Date.now();
  if (most - kilepVar < 3000) {
    stopCam();
    window.close();
    setTimeout(() => toast('A böngésző nem engedte bezárni — használd a vissza gesztust', 4000), 350);
    return;
  }
  kilepVar = most;
  if (gomb) gomb.classList.add('keszen');
  toast('Még egyszer a kilépéshez', 2800);
  setTimeout(() => { if (gomb) gomb.classList.remove('keszen'); }, 3000);
}

/* ===================== mód és típus ===================== */

function tipusAllit(t) {
  State.tipus = t;
  jeloltAllit(document.querySelectorAll('#tipusValaszto button'), t, 'tipus');
  napiMent();
  rajzol();
}

/* A három mód egy helyen leírva: a sáv, a váltás és a swipe is ebből dolgozik,
   így nem lehet három helyen háromféle igazság. A sorrend a sáv sorrendje. */
/* A piktogramok SVG-k, mert a sáv váltáskor átméretezi őket, és a betűalapú
   jelek ilyenkor elmosódnak. Mindhárom ugyanabban a 24-es rácsban van. */
const PIKT = {
  longer:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" stroke-width="1.6"/>' +
    '<path d="M6 17 L10.5 7 h3 L18 17 h-2.4l-.9-2.2H9.3L8.4 17z" fill="currentColor"/>' +
    '</svg>',
  gyors:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M3 8.5a2 2 0 0 1 2-2h2.2l1.2-2h7.2l1.2 2H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"' +
    ' stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>' +
    '<circle cx="12" cy="13" r="3.6" stroke="currentColor" stroke-width="1.6"/>' +
    '</svg>',
  ellenor:
    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
    '<path d="M2.5 9.5 L5.5 12.5 L11 7" stroke="#4caf50" stroke-width="2.2" ' +
    'stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M14.5 8 L21 14.5 M21 8 L14.5 14.5" stroke="#ef5350" stroke-width="2.2" ' +
    'stroke-linecap="round"/>' +
    '</svg>',
};

/* A sáv sorrendje FIX, nem forog: balra gyors fotó, középen longer, jobbra
   ellenőrzés. Csak a kiemelés mozog, a gombok helye nem — így a mozdulat
   megtanulható, és nem kell ránézni, hová nyúlunk. */
const MODOK = [
  { id: 'gyors', nev: 'gyors fotó mód', keszen: true },
  { id: 'longer', nev: 'longer mód', keszen: true },
  { id: 'ellenor', nev: 'ellenőrzés mód', keszen: true },
];

/* A látható képernyő dönt, nem a tárolt érték. Eddig a tárolt State.mod
   döntött, és ha a kettő eltért — mert a kilépés nem zárta be az appot, vagy
   a kamera nem indult el —, a sáv a gyors fotót jelölte aktívnak a longer
   képernyőn, és az aktív gombra koppintás nem tett semmit. */
function modAktualis() {
  const ell = $('scEll');
  if (ell && ell.classList.contains('on')) return 'ellenor';
  const cap = $('scCap');
  if (cap && cap.classList.contains('on')) return State.mod === 'ellenor' ? 'ellenor' : 'gyors';
  const st = $('scStart');
  if (st && st.classList.contains('on')) return 'longer';
  // lista vagy beállítások: ott nem látszik a sáv, a tárolt mód dönt
  return State.mod === 'gyors' ? 'gyors' : (State.mod === 'ellenor' ? 'ellenor' : 'longer');
}

/* A sáv középre teszi az aktuális módot, kétoldalt a másik kettőt — a
   sorrendet megtartva, hogy a gombok ne ugráljanak váltáskor. */
function modsavRajzol() {
  const most = modAktualis();
  for (const hova of ['modsavStart', 'modsavCap', 'modsavEll']) {
    const el = $(hova);
    if (!el) continue;
    const sig = most;
    if (el.dataset.sig === sig) continue;
    el.dataset.sig = sig;
    el.innerHTML = '';
    for (const m of MODOK) {
      const b = document.createElement('button');
      b.innerHTML = '<span class="pikt">' + PIKT[m.id] + '</span>' +
        '<span class="nev">' + m.nev + '</span>';
      if (m.id === most) b.className = 'aktiv';
      if (!m.keszen) b.disabled = true;
      b.onclick = () => modValt(m.id);
      el.appendChild(b);
    }
  }
}

function modValt(id) {
  const m = MODOK.find(x => x.id === id);
  if (!m || !m.keszen) { toast('Az ellenőrzés mód még nem készült el', 2500); return; }
  /* Nincs "már ott vagyunk" kilépés: a váltás ismételhető, és ha az állapot
     valamiért mégis elcsúszott, az első koppintás helyre is teszi. */
  if (id === 'longer') { State.mod = null; napiMent(); show('scStart'); rajzol(); modsavRajzol(); return; }
  if (id === 'ellenor') { ellIndit(); return; }
  modIndit(id);
}

/* Béta: vízszintes húzás is vált módot. A küszöb nagy, a függőleges mozgás
   kizáró, és a gombokon induló húzást nem vesszük figyelembe — enélkül a
   zárgomb és a listák használata válna bizonytalanná. */
const SWIPE_MIN_X = 80, SWIPE_MAX_Y = 60;
function swipeKotes(id) {
  const el = $(id);
  if (!el) return;
  let x0 = null, y0 = null;
  el.addEventListener('touchstart', e => {
    if (e.touches.length !== 1 || e.target.closest('button,select,input,#prio,#viewer')) {
      x0 = null; return;
    }
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener('touchend', e => {
    if (x0 === null || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.abs(dx) < SWIPE_MIN_X || Math.abs(dy) > SWIPE_MAX_Y) return;
    const i = MODOK.findIndex(m => m.id === modAktualis());
    const cel = MODOK[(i + (dx < 0 ? 1 : MODOK.length - 1)) % MODOK.length];
    modValt(cel.id);
  }, { passive: true });
}

function modIndit(mod) {
  State.mod = mod;
  napiMent();
  show('scCap');
  if (!State.stream) startCam();
  rajzol();
  modsavRajzol();
}

/* ===================== kötések ===================== */

/* Eddig egyetlen hiányzó elem elég volt ahhoz, hogy a kötések hátralévő
   része némán kimaradjon — az app futott, csak a gombok fele nem élt.
   Mostantól a hiba látszik, és a többi kötés megépül. */
const kotesHibak = [];
function kot(id, fn) {
  const el = $(id);
  if (!el) { kotesHibak.push(id); return; }
  el.onclick = fn;
}

function kotesek() {
  // nyitóképernyő
  for (const b of document.querySelectorAll('#tipusValaszto button')) {
    b.onclick = () => tipusAllit(b.dataset.tipus);
  }
  kot('hLista', () => { rajzolLista(); show('scList'); });
  kot('hSet', () => show('scSet'));
  kot('hKilep', () => kilepes($('hKilep')));

  // felvétel
  $('shutter').onclick = () => {
    if (State.pending) return;
    if (State.stream) keszFelvetel($('video')); else fallbackCapture();
  };
  $('flip').onclick = () => { G.pkValt(); rajzol(); toast('Pálya: ' + G.pkStr(G.Pos.pk) + ' (kézi)'); };
  $('sPkSrc').onclick = pkSrcKoppint;
  $('hPkSrc').onclick = pkSrcKoppint;
  $('cancel').onclick = megse;
  kot('sKilep', () => kilepes($('sKilep')));
  kot('sLista', () => { rajzolLista(); show('scList'); });
  /* Az ellenőrzés módban a fotózásból vissza kell tudni lépni anélkül, hogy
     felvétel készülne — a kilépés gomb melletti vissza ezt teszi. */
  kot('sVissza', () => {
    if (State.mod === 'ellenor') {
      ELL.valasztott = null;
      if (HIBA.h) { show('scHiba'); hibaRajzol(); } else { show('scEll'); ellRajzol(); }
    } else { State.mod = null; napiMent(); show('scStart'); rajzol(); }
    modsavRajzol();
  });
  kot('sSet', () => show('scSet'));
  for (const b of document.querySelectorAll('.prios button')) b.onclick = () => ment(b.dataset.prio);
  for (const b of document.querySelectorAll('#tipusGombok button')) {
    b.onclick = () => {
      if (State.pending) State.pending.tipus = b.dataset.tipus;
      jeloltAllit(document.querySelectorAll('#tipusGombok button'), b.dataset.tipus, 'tipus');
    };
  }
  for (const b of document.querySelectorAll('#lanes button')) {
    b.onclick = () => {
      State.lane = (State.lane === b.dataset.lane) ? '' : b.dataset.lane;
      localStorage.setItem('lane', State.lane);
      jeloltAllit(document.querySelectorAll('#lanes button'), State.lane, 'lane');
    };
  }

  // lista és szerkesztés
  kot('eLista', () => { rajzolLista(); show('scList'); });
  kot('eSet', () => show('scSet'));
  kot('eKilep', () => kilepes($('eKilep')));
  kot('eUjra', () => ellBetolt(true));
  kot('hibaBack', () => { show('scEll'); ellRajzol(); });
  for (const b of document.querySelectorAll('.fulek button')) {
    b.onclick = () => hibaNezet(b.dataset.nezet);
  }
  /* A nagy területre koppintás: képnézetben a teljes képernyős nézőt nyitja,
     térképnézetben nem tesz semmit (ott a térkép maga a tartalom). */
  kot('hibaNagy', () => {
    if (HIBA.nezet !== 'kep' || !HIBA.h || !HIBA.h.foto) return;
    const url = KEP_TAR.get(HIBA.h.foto + '|nagy') || KEP_TAR.get(HIBA.h.foto + '|kicsi');
    if (url) nezoNyitUrl(url, hibaAdatSor(HIBA.h));
  });
  kot('hibaFoto', () => {
    if (!HIBA.h) return;
    ellValaszt(HIBA.h);
  });
  kot('eNezet', () => {
    ELL.terkep = !ELL.terkep;
    $('eNezet').innerHTML = ELL.terkep ? '&#9776;' : '&#128506;';
    $('eNezet').setAttribute('aria-label', ELL.terkep ? 'Lista' : 'Térkép');
    $('ellBody').dataset.sig = '';   // visszaváltáskor épüljön újra
    ellRajzol();
  });
  kot('eKozelit', () => { ELL.latoszog = Math.max(200, ELL.latoszog / 1.8); ellRajzol(); });
  kot('eTavolit', () => { ELL.latoszog = Math.min(20000, ELL.latoszog * 1.8); ellRajzol(); });
  const ecv = $('ellTerkep');
  if (ecv) ecv.addEventListener('click', ellTerkepKoppint);
  kot('eMind', () => {
    ELL.mindet = !ELL.mindet;
    $('eMind').textContent = ELL.mindet ? 'közeli' : 'mind';
    ellRajzol();
  });
  kot('reszletNyit', reszletNyitZar);
  kot('listBack', () => show(State.mod ? 'scCap' : 'scStart'));
  $('exportCsv').onclick = csvExport;
  $('editMegse').onclick = () => { State.szerkesztett = null; show('scList'); };
  $('editMent').onclick = szerkesztMent;

  // képnéző
  $('viewerX').onclick = kepNezoZar;
  $('viewerImg').onclick = kepNezoZar;
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && $('viewer').classList.contains('on')) kepNezoZar();
  });

  // beállítások
  kot('setBack', () => show(State.mod ? 'scCap' : 'scStart'));
  $('fMono').value = State.mono;
  $('fMono').oninput = e => {
    State.mono = (e.target.value || 'MM').toUpperCase().trim();
    localStorage.setItem('mono', State.mono);
    monoKiir();
  };
  $('fUser').onchange = e => {
    const u = State.userek.find(x => x.id === e.target.value);
    if (u) { userValaszt(u); toast('Rögzítő: ' + u.nev); }
    else {
      State.userId = ''; State.userNev = '';
      localStorage.removeItem('userId'); localStorage.removeItem('userNev');
      monoKiir();
    }
  };
  $('btnUserFrissit').onclick = () => userekFrissit(false);
  const ment2 = (kulcs, mezo) => {
    $(mezo).value = State[kulcs];
    for (const ev of ['input', 'change', 'blur']) {
      $(mezo).addEventListener(ev, () => {
        State[kulcs] = $(mezo).value.trim();
        localStorage.setItem(kulcs, State[kulcs]);
        upStatus();
      });
    }
  };
  ment2('url', 'fUrl');
  ment2('tok', 'fTok');

  $('fDl').value = State.dl;
  $('fDl').onchange = e => { State.dl = e.target.value; localStorage.setItem('dl', State.dl); };
  $('fHalo').value = State.halo;
  $('fHalo').onchange = e => {
    State.halo = e.target.value; localStorage.setItem('halo', State.halo);
    diagFrissit();
    if (State.halo !== 'kezi') sorFeldolgoz(false);
  };
  $('fFelb').value = String(State.felb);
  $('fFelb').onchange = async e => {
    State.felb = parseInt(e.target.value, 10);
    localStorage.setItem('felb', String(State.felb));
    if (State.stream) await startCam(true);
    toast('Felbontás: ' + State.felb + ' képpont');
  };

  $('btnTest').onclick = async () => {
    if (!hidKesz()) { toast('Előbb a cím és a jelszó kell'); return; }
    toast('Tesztelés…', 8000);
    try {
      const j = await hid('teszt', {}, 25000);
      if (j.ok !== false && (j.staging || j.kepek)) {
        /* Az adatbázis külön szerepel: az ellenőrzés mód és a készre jelentés
           ezen múlik, a fotófeltöltés viszont nem — tehát a kettő állapotát
           nem szabad egy üzenetbe mosni. */
        const adat = j.adatbazis
          ? '  ·  adatbázis: ' + j.adatbazis
          : (j.adatbazis_hiba
            ? '  ·  ADATBÁZIS NEM ÉRHETŐ EL — az ellenőrzés mód nem fog menni (' +
              j.adatbazis_hiba + ')'
            : '  ·  adatbázis: nem válaszolt (régebbi Code.gs?)');
        toast('Drive-híd rendben ✓  staging: ' + j.staging + '  ·  képek: ' + j.kepek +
          '  ·  naplóban ' + j.naplo_sorok + ' sor' + adat, 10000);
      } else if (j.ok === false) {
        toast('Hiba: ' + [j.staging_hiba, j.kepek_hiba, j.naplo_hiba].filter(Boolean).join(' / '), 8000);
      } else {
        toast('A híd válaszolt (régebbi Code.gs van telepítve)', 4000);
      }
    } catch (e) { toast('Nem sikerült: ' + (e.message || e), 6000); }
  };
  $('btnPush').onclick = () => sorFeldolgoz(true);
  kot('btnKodBe', () => {
    const be = ($('fKod').value || '').trim();
    if (!be) { toast('Illeszd be a kapott beállítókódot'); return; }
    let d;
    try { d = JSON.parse(atob(be.replace(/\s+/g, ''))); }
    catch (e) { toast('Ez nem érvényes beállítókód', 5000); return; }
    if (!d || !d.u || !d.t) { toast('A kódból hiányzik a cím vagy a jelszó', 5000); return; }
    State.url = d.u; State.tok = d.t;
    localStorage.setItem('url', d.u); localStorage.setItem('tok', d.t);
    $('fUrl').value = d.u; $('fTok').value = d.t;
    $('fKod').value = '';
    toast('Drive-híd beállítva — nyomd meg a Drive-híd tesztelése gombot', 6000);
  });
  $('btnShare').onclick = async () => {
    if (!hidKesz()) { toast('Előbb állítsd be a Drive-híd címét és jelszavát'); return; }
    const link = location.origin + location.pathname +
      '#u=' + encodeURIComponent(State.url) + '&t=' + encodeURIComponent(State.tok);
    /* A link csak abban a böngészőben állítja be a hidat, amelyikben
       megnyitják. Ha a kollégánk a chatalkalmazás saját böngészőjében nyitja
       meg, majd a telefon böngészőjéből teszi ki a kezdőképernyőre, a
       beállítás a másik tárolóban marad — ezért megy mellé a kód is, amit
       bármikor, bárhol be lehet illeszteni a beállításoknál. */
    const kod = btoa(JSON.stringify({ u: State.url, t: State.tok }));
    const szoveg = 'M6 Terepi rögzítő\n\n' +
      '1. Nyisd meg: ' + location.origin + location.pathname + '\n' +
      '2. Tedd ki a kezdőképernyőre (Chrome menü → Alkalmazás telepítése)\n' +
      '3. Beállítások → Drive → Beállítókód, illeszd be ezt, majd Alkalmaz:\n\n' +
      kod + '\n\n' +
      'Ha egy lépésben akarod, ez a link is beállítja — de csak abban a ' +
      'böngészőben, amelyikben megnyitod:\n' + link;
    try {
      if (navigator.share) await navigator.share({ title: 'M6 Terepi rögzítő', text: szoveg });
      else { await navigator.clipboard.writeText(szoveg); toast('Link a vágólapon', 3000); }
    } catch (e) { /* megszakította a megosztást */ }
  };
  $('btnCam').onclick = async () => {
    const ok = await startCam();
    toast(ok ? 'Kamera újraindítva' : 'Nem sikerült');
    if (ok && State.mod) show('scCap');
  };
  $('btnDlAll').onclick = osszesLetolt;
  kot('btnAllapot', () => allapotFrissit(true));
  const temaSel = $('fTema');
  if (temaSel) temaSel.onchange = e => temaAllit(e.target.value);
  /* Ennek a kötése egy korábbi kódkivágásnál elveszett: a gomb ott volt a
     felületen, de nem csinált semmit. Azóta a holt gombokat teszt keresi. */
  kot('btnFriss', async () => {
    if (!confirm('Teljes frissítés: a gyorsítótár törlődik, és az app újraindul.\n' +
      'A rögzített tételek és a beállítások megmaradnak.')) return;
    try {
      if ('serviceWorker' in navigator) {
        for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      }
      for (const k of await caches.keys()) await caches.delete(k);
    } catch (e) { /* ha nincs mit törölni, az sem baj */ }
    location.reload();
  });
  $('btnCsv2').onclick = csvExport;
  $('btnWipe').onclick = async () => {
    if (!confirm('Törlöd a lista összes tételét az appból?\n' +
      'A Drive-ra feltöltött képek és adatok megmaradnak.')) return;
    for (const t of State.tetelek) await dbDel(t.uuid);
    State.tetelek = [];
    localStorage.removeItem('napiAllapot');
    szamlalok(); rajzolLista();
    toast('Lista kiürítve');
  };

  const sel = $('fUt');
  for (const u of [...new Set(G.LINES.map(l => l.ut))].sort()) {
    const o = document.createElement('option');
    o.value = u;
    o.textContent = u + (G.UTNEV[u] && G.UTNEV[u] !== u ? ' — ' + G.UTNEV[u] : '');
    sel.appendChild(o);
  }
  sel.value = localStorage.getItem('utLock') || '';
  G.Pos.utLock = sel.value || null;
  sel.onchange = e => {
    localStorage.setItem('utLock', e.target.value);
    G.utValaszt(e.target.value || null);
    toast(e.target.value ? 'Út rögzítve: ' + e.target.value : 'Út: automatikus');
    rajzol();
  };
}

function diagFrissit() {
  const t = halozatTipus();
  $('diag').textContent =
    'Verzió: ' + VERZIO + '. ' +
    'Betöltött vonalak: ' + G.LINES.length + '. ' +
    'Kapcsolat típusa: ' + (t || 'a böngésző nem adja meg') + '. ' +
    (State.halo === 'wifi' && !t
      ? 'Mivel nem állapítható meg, a „csak wifin" beállítás kézi feltöltésként viselkedik — ' +
        'a Feltöltés indítása gombbal tudod elindítani. '
      : '') +
    'A képek a rögzítéskor az appban is megmaradnak.' +
    (kotesHibak.length ? ' HIBA: hiányzó kezelőfelületi elem — ' + kotesHibak.join(', ') : '');
}

/* ===================== indulás ===================== */

function elsoInditas() {
  return new Promise(res => {
    if (State.userId || State.mono) return res();
    const h = $('hello');
    h.classList.add('on');

    const kezire = (uzenet) => {
      $('helloInfo').textContent = uzenet;
      $('helloLista').innerHTML = '';
      $('helloKezi').classList.remove('hide');
      $('helloValt').classList.add('hide');
      setTimeout(() => $('helloMono').focus(), 150);
    };

    const kesz = () => {
      const v = $('helloMono').value.trim().toUpperCase();
      if (!v) { $('helloMono').focus(); return; }
      State.mono = v; localStorage.setItem('mono', v);
      $('fMono').value = v;
      h.classList.remove('on');
      res();
    };
    $('helloOk').onclick = kesz;
    $('helloMono').onkeydown = e => { if (e.key === 'Enter') kesz(); };
    $('helloValt').onclick = () => kezire('Add meg a monogramodat.');

    const listat = (lista) => {
      const el = $('helloLista');
      el.innerHTML = '';
      for (const u of lista) {
        const b = document.createElement('button');
        b.innerHTML = '<b>' + u.nev + '</b><span>' + (u.mono || '—') + '</span>';
        b.onclick = () => { userValaszt(u); h.classList.remove('on'); res(); };
        el.appendChild(b);
      }
      $('helloInfo').textContent = 'Válaszd ki magad a listából.';
    };

    // ha van eltett lista, azt azonnal mutatjuk, és közben frissítünk
    const eltett = userekBetolt();
    if (eltett.length) listat(eltett);
    else $('helloInfo').textContent = 'Felhasználók betöltése…';

    if (hidKesz()) {
      userekFrissit(true).then(ok => {
        if (ok) listat(State.userek);
        else if (!eltett.length) kezire('A listát nem sikerült betölteni. Add meg a monogramodat.');
      });
    } else if (!eltett.length) {
      kezire('A Drive-híd nincs beállítva, ezért nincs felhasználólista. Add meg a monogramodat.');
    }
  });
}

async function init() {
  temaAllit();
  kotesek();
  modsavRajzol();
  swipeKotes('scStart');
  swipeKotes('scCap');
  const vcimke = $('verzio'); if (vcimke) vcimke.textContent = VERZIO;
  if (kotesHibak.length) {
    toast('Hiányzó felületi elem: ' + kotesHibak.join(', ') +
      ' — vegyes verzió lehet, nyomd meg a Teljes frissítést a beállításokban', 9000);
  }
  await elsoInditas();

  userekBetolt();
  userSelectFeltolt();
  const volt = napiBetolt();
  tipusAllit(State.tipus);
  jeloltAllit(document.querySelectorAll('#lanes button'), State.lane, 'lane');

  try {
    await dbOpen();
    State.tetelek = await dbAll();
  } catch (e) {
    toast('Helyi tároló nem elérhető — a képek letöltésbe mentődnek', 5000);
  }
  szamlalok();
  startGps();

  // ha ma már dolgozott vele, ugyanabban a módban indulunk
  if (volt && State.mod === 'ellenor') { ellIndit(); }
  else if (volt && State.mod === 'gyors') { show('scCap'); await startCam(); }
  else { State.mod = null; napiMent(); show('scStart'); }   // a tárolt érték is kövesse a képernyőt

  lencsekFelder();
  diagFrissit();
  if (hidKesz()) userekFrissit(true).then(() => userSelectFeltolt());
  if (hidKesz()) allapotFrissit(false);
  sorFeldolgoz(false);

  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* nem kritikus */ }
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) return;
    try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* nem kritikus */ }
    if (!$('scCap').classList.contains('on')) return;
    const tr = State.stream && State.stream.getVideoTracks()[0];
    if (!State.stream || !tr || tr.readyState === 'ended' || !State.stream.active) startCam(true);
    else $('video').play().catch(() => { /* a watchdog kezeli */ });
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* gyorsítótár nélkül is megy */ });
  }
}

init();

})();
