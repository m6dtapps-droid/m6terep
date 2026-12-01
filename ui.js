/* A verzió a beállítások alján és a fejlécben is látszik. Ha kérdés, hogy
   frissült-e a telefon, ezt kell megnézni — ne a viselkedésből következtessünk. */
const VERZIO = 'v12';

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
  lencsek: [],      // csak a hátsó kamerák
  nezetek: [],      // [{deviceId, zoom, cimke}] — ezen lépteti a Látószög gomb
  nezetIdx: 0,
  pending: null,
  tetelek: [],
  stream: null,
  szerkesztett: null,
};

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

/* A nagy látószöget nem lehet API-ból megkérdezni. Két helyen lehet:
   vagy külön kameraként van listázva, vagy a főkamera 1 alatti zoomot engedélyez.
   Mindkettőt végigpróbáljuk egyszer, és az eredményt eltároljuk — a telefon
   kameráinak képessége nem változik, így csak az első indításnál van költsége. */
function kepessegTar() {
  try { return JSON.parse(localStorage.getItem('kamKepes') || '{}'); } catch (e) { return {}; }
}
function kepessegMent(t) {
  try { localStorage.setItem('kamKepes', JSON.stringify(t)); } catch (e) { /* tele a tároló */ }
}

async function kepessegMer(deviceId) {
  let st = null;
  try {
    st = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId } }, audio: false,
    });
    const c = st.getVideoTracks()[0].getCapabilities();
    return {
      w: (c.width && c.width.max) || 0,
      zmin: (c.zoom && c.zoom.min) || 1,
      zmax: (c.zoom && c.zoom.max) || 1,
    };
  } catch (e) {
    return null;
  } finally {
    if (st) for (const t of st.getTracks()) { try { t.stop(); } catch (e2) { /* már leállt */ } }
  }
}

async function lencsekFelder(merjen) {
  try {
    const d = await navigator.mediaDevices.enumerateDevices();
    const videok = d.filter(x => x.kind === 'videoinput');
    const hatso = videok.filter(hatsoKamera);
    State.lencsek = hatso.length ? hatso : videok;   // ha nem derül ki, inkább mindet
    /* Mérni csak akkor szabad, ha nincs élő kép: a telefon nem ad ki két
       hátsó kamerát egyszerre, és a mérés elvenné a futó előnézetet. */
    if (merjen && !State.stream) await nezetekEpit();
    else nezetekEpit(true);
    return State.lencsek.length;
  } catch (e) {
    return 0;   // engedély nélkül nem listáz; a gomb rejtve marad
  }
}

/* A nézetlista: minden hátsó kamera, és ahol a zoom 1 alá megy, ott egy
   külön nagylátószögű nézet is. Gyorsan (mérés nélkül) és lassan (méréssel)
   is építhető — a gyors a már ismert képességekből dolgozik. */
async function nezetekEpit(csakTarbol) {
  const tar = kepessegTar();
  const lista = [];
  for (let i = 0; i < State.lencsek.length; i++) {
    const l = State.lencsek[i];
    let k = tar[l.deviceId];
    if (!k && !csakTarbol) {
      k = await kepessegMer(l.deviceId);
      if (k) { tar[l.deviceId] = k; kepessegMent(tar); }
    }
    lista.push({ deviceId: l.deviceId, zoom: null, cimke: 'hátsó ' + (i + 1) });
    if (k && k.zmin < 0.95) {
      lista.push({
        deviceId: l.deviceId, zoom: k.zmin,
        cimke: 'hátsó ' + (i + 1) + ' · ' + k.zmin.toFixed(1).replace('.', ',') + '×',
      });
    }
  }
  State.nezetek = lista;
  const mentett = localStorage.getItem('nezetCimke');
  if (mentett) {
    const h = lista.findIndex(n => n.cimke === mentett);
    if (h >= 0) State.nezetIdx = h;
  }
  if (State.nezetIdx >= lista.length) State.nezetIdx = 0;
  $('lencse').classList.toggle('hide', lista.length < 2);
  if (lista.length > 1) $('lencse').textContent = lista[State.nezetIdx].cimke;
  camLista();
}

async function startCam(csendben) {
  stopCam();
  const vid = { width: { ideal: State.felb }, height: { ideal: State.felb } };
  const nezet = State.nezetek[State.nezetIdx];
  if (nezet && nezet.deviceId) vid.deviceId = { exact: nezet.deviceId };
  else vid.facingMode = { ideal: 'environment' };
  try {
    State.stream = await navigator.mediaDevices.getUserMedia({ video: vid, audio: false });
    const v = $('video');
    v.srcObject = State.stream;
    await v.play().catch(() => { /* a watchdog újrapróbálja */ });
    const tr = State.stream.getVideoTracks()[0];
    /* A nagy látószög zoommal: a beállítást a kép elindulása után kell kérni,
       és ha a készülék nem engedi, az nem hiba — a normál látószög marad. */
    if (nezet && nezet.zoom) {
      try { await tr.applyConstraints({ advanced: [{ zoom: nezet.zoom }] }); }
      catch (e) { /* ez a kamera mégsem engedi */ }
    }
    for (const t of State.stream.getTracks()) {
      t.onended = () => { if (!document.hidden) startCam(true); };
    }
    camWatch.utolso = -1; camWatch.holt = 0;
    /* Az engedély megadása előtt a telefon felirat nélkül, hiányos
       képességekkel listáz, így a hátsó kamerákat nem lehet kiszűrni.
       Az első sikeres indítás után tehát újra kell kérni a listát. */
    if (!State.lencsek.length || State.lencsek.some(l => !l.label)) lencsekFelder(false);
    return true;
  } catch (e) {
    if (!csendben) toast('Kamera nem indult: ' + e.name + ' — a gomb a telefon kameráját nyitja', 5000);
    return false;
  }
}

async function nezetValt(idx) {
  if (!State.nezetek.length) return;
  State.nezetIdx = Math.max(0, Math.min(idx, State.nezetek.length - 1));
  const n = State.nezetek[State.nezetIdx];
  localStorage.setItem('nezetCimke', n.cimke);
  $('lencse').textContent = n.cimke;
  const sel = $('fLencse'); if (sel) sel.value = String(State.nezetIdx);
  const ok = await startCam(true);
  toast(ok ? 'Látószög: ' + n.cimke : 'Ez a kamera nem indult el', ok ? 1800 : 4000);
}

/* A beállításokban kiírjuk, mit jelentett be a telefon. Ha a nagy látószög
   mégsem jelenik meg, ebből derül ki, hogy a készülék nem is kínálja fel. */
function camLista() {
  const sel = $('fLencse');
  if (sel) {
    sel.innerHTML = '';
    State.nezetek.forEach((n, i) => {
      const o = document.createElement('option');
      o.value = String(i); o.textContent = n.cimke;
      sel.appendChild(o);
    });
    sel.value = String(State.nezetIdx);
  }
  const d = $('camDiag');
  if (!d) return;
  if (!State.lencsek.length) { d.textContent = 'Kameralista még nincs — a kamera engedélye kell hozzá.'; return; }
  const tar = kepessegTar();
  d.textContent = State.lencsek.map((l, i) => {
    const k = tar[l.deviceId];
    return 'hátsó ' + (i + 1) + ': ' +
      (k ? (k.w ? k.w + ' px' : 'ismeretlen felbontás') +
        ', zoom ' + k.zmin.toFixed(2) + '–' + k.zmax.toFixed(2)
        : 'még nincs felmérve');
  }).join(' · ');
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
    pk_forras: pos.pkForras, pk_biztos: pos.pkBiztos ? 1 : 0,
    feltoltve: 0, hiba: '', blob,
  };

  try { await dbPut(tetel); } catch (e) { toast('Mentés az eszközre nem sikerült!', 4000); }
  State.tetelek.push(tetel);
  szamlalok();

  const kellLetoltes = State.dl === 'mindig' || (State.dl === 'auto' && !hidKesz());
  if (kellLetoltes) letolt(blob, nev);

  toast(szTxt + ' · ' + PRIO_NEV[prio] + ' mentve', 1400);
  sorFeldolgoz(false);
}

function megse() {
  State.pending = null;
  $('prio').classList.remove('on');
  $('freeze').style.display = 'none';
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
  'statusz', 'hibatipus_valasztott', 'felhasznalo_id'];

/** Egy tétel egy oszlopának értéke. A CSV-export és a Drive-feltöltés is ezt
    használja, hogy a kettő soha ne csússzon el egymástól. */
function csvErtek(t, k) {
  switch (k) {
    case 'uuid': return t.uuid;
    case 'ido': return t.ido;
    case 'monogram': return t.mono;
    case 'felhasznalo_id': return t.userId || '';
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

/* ===================== képnéző ===================== */

let nezoUrl = null;
function kepNezo(t) {
  if (nezoUrl) URL.revokeObjectURL(nezoUrl);
  nezoUrl = URL.createObjectURL(t.blob);
  $('viewerImg').src = nezoUrl;
  $('viewerCap').textContent = (t.ut || '?') + ' ' + G.pkStr(t.oldalkod) + ' · ' +
    G.szelvenyStr(t.szelveny_m) + ' · ' + t.ido.slice(11, 19) + ' · ' +
    (TIPUS_NEV[t.hibatipus] || '') + ' · ' + (t.statusz === 'LEZART' ? 'lezárt' : PRIO_NEV[t.prioritas] || '');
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
    img.src = URL.createObjectURL(t.blob);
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

function modIndit(mod) {
  State.mod = mod;
  napiMent();
  show('scCap');
  if (!State.stream) startCam();
  rajzol();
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
  $('modGyors').onclick = () => modIndit('gyors');
  $('startLista').onclick = () => { rajzolLista(); show('scList'); };
  $('startSet').onclick = () => show('scSet');
  $('startKilep').onclick = () => kilepes(null);

  // felvétel
  $('shutter').onclick = () => {
    if (State.pending) return;
    if (State.stream) keszFelvetel($('video')); else fallbackCapture();
  };
  $('flip').onclick = () => { G.pkValt(); rajzol(); toast('Pálya: ' + G.pkStr(G.Pos.pk) + ' (kézi)'); };
  $('sPkSrc').onclick = pkSrcKoppint;
  $('hPkSrc').onclick = pkSrcKoppint;
  $('cancel').onclick = megse;
  $('sKilep').onclick = () => kilepes($('sKilep'));
  /* A nyitóképernyőre visszalépés egyben kilépés a módból: így a következő
     indítás ott nyit, ahol a munkát hagytuk, nem ugrik vissza a fotózásba. */
  $('sHome').onclick = () => { State.mod = null; napiMent(); show('scStart'); rajzol(); };
  $('lencse').onclick = () => nezetValt((State.nezetIdx + 1) % State.nezetek.length);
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
  $('toList').onclick = () => { rajzolLista(); show('scList'); };
  $('toSet').onclick = () => show('scSet');

  // lista és szerkesztés
  $('listBack').onclick = () => show(State.mod ? 'scCap' : 'scStart');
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
  $('setBack').onclick = () => show(State.mod ? 'scCap' : 'scStart');
  $('fMono').value = State.mono;
  $('fMono').oninput = e => {
    State.mono = (e.target.value || 'MM').toUpperCase().trim();
    localStorage.setItem('mono', State.mono);
  };
  $('fUser').onchange = e => {
    const u = State.userek.find(x => x.id === e.target.value);
    if (u) { userValaszt(u); toast('Rögzítő: ' + u.nev); }
    else {
      State.userId = ''; State.userNev = '';
      localStorage.removeItem('userId'); localStorage.removeItem('userNev');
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
        toast('Drive-híd rendben ✓  staging: ' + j.staging + '  ·  képek: ' + j.kepek +
          '  ·  naplóban ' + j.naplo_sorok + ' sor', 7000);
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
  const selL = $('fLencse');
  if (selL) selL.onchange = e => nezetValt(parseInt(e.target.value, 10));
  $('btnLencse').onclick = async () => {
    const voltKep = !!State.stream;
    stopCam();
    toast('Látószögek felmérése…', 8000);
    await lencsekFelder(true);
    const wide = State.nezetek.filter(n => n.zoom).length;
    toast(wide
      ? State.nezetek.length + ' nézet, ebből ' + wide + ' nagylátószögű'
      : State.nezetek.length + ' hátsó kamera — nagy látószöget a telefon nem kínál fel', 6000);
    if (voltKep) await startCam(true);
    camLista();
  };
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
  $('btnCam').onclick = async () => {
    const ok = await startCam();
    toast(ok ? 'Kamera újraindítva' : 'Nem sikerült');
    if (ok && State.mod) show('scCap');
  };
  $('btnDlAll').onclick = osszesLetolt;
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
  kotesek();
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
  if (volt && State.mod === 'gyors') { show('scCap'); await startCam(); }
  else { show('scStart'); }

  lencsekFelder(!State.stream);   // ha nem fut élő kép, mindjárt fel is mérjük
  diagFrissit();
  if (hidKesz()) userekFrissit(true).then(() => userSelectFeltolt());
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
