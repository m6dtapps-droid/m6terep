/* M6 Terepi rögzítő — felület, kamera, tárolás */
'use strict';

const G = window.TerepGeo;
G.decodeData(window.SZELVENY_DATA);

const $ = id => document.getElementById(id);
const MAX_PX = 1920;            // a mentett kép leghosszabb oldala
const JPEG_Q = 0.86;

const State = {
  mono: localStorage.getItem('mono') || 'MM',
  utLock: localStorage.getItem('utLock') || '',
  lane: localStorage.getItem('lane') || '',
  pending: null,                // { blob, w, h, pos }
  tetelek: [],
  stream: null,
};

/* ===================== tárolás (IndexedDB) ===================== */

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
  return Math.random().toString(16).slice(2, 10);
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

/* ===================== GPS ===================== */

let gpsOk = false;
function startGps() {
  if (!navigator.geolocation) { $('sAcc').textContent = 'nincs GPS'; return; }
  navigator.geolocation.watchPosition(fix => {
    gpsOk = true;
    G.updatePosition(fix);
    rajzolStatus();
  }, err => {
    $('sAcc').textContent = 'GPS hiba: ' + (err.message || err.code);
  }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
}

function rajzolStatus() {
  const P = G.Pos;
  $('sUt').textContent = G.utStr(P.ut);
  $('sPk').textContent = P.pk === null ? '—' : G.pkStr(P.pk);
  $('sSz').textContent = G.szelvenyStr(P.szelveny);

  if (!gpsOk || P.acc === null) {
    $('sAcc').textContent = 'GPS keresése…';
  } else {
    $('sAcc').textContent = '±' + Math.round(P.acc) + ' m';
  }

  const el = $('sPkSrc');
  if (P.pkForras === 'kezi') {
    el.textContent = 'pálya: kézi'; el.className = 'pill ok';
  } else if (G.pkMegbizhato()) {
    el.textContent = 'pálya: menetirány'; el.className = 'pill ok';
  } else {
    el.textContent = 'pálya: BIZONYTALAN'; el.className = 'pill warn';
  }

  $('sOff').textContent = (P.tavolsag !== null && P.tavolsag > 40)
    ? ('úttól ' + Math.round(P.tavolsag) + ' m') : '';
  $('shutter').disabled = false;
}

/* ===================== kamera ===================== */

function stopCam() {
  if (State.stream) {
    for (const t of State.stream.getTracks()) { try { t.stop(); } catch (e) { /* mar leallt */ } }
    State.stream = null;
  }
}

async function startCam(csendben) {
  stopCam();
  try {
    State.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    const v = $('video');
    v.srcObject = State.stream;
    await v.play().catch(() => { /* autoplay elutasitas: a watchdog ujraprobalja */ });
    // ha a sav magatol veget er (rendszer elvette), azonnal inditsuk ujra
    for (const t of State.stream.getTracks()) {
      t.onended = () => { if (!document.hidden) startCam(true); };
    }
    camWatch.utolso = -1; camWatch.holt = 0;
    return true;
  } catch (e) {
    if (!csendben) toast('Kamera nem indult: ' + e.name + ' — a gomb a telefon kameráját nyitja', 5000);
    return false;
  }
}

/* Befagyas-figyelo: ha a video ideje 3 ellenorzesen at (kb. 6 mp) nem halad,
   pedig a kepernyo lathato es nincs eppen felvetel folyamatban, ujrainditjuk. */
const camWatch = { utolso: -1, holt: 0 };
function camWatchdog() {
  if (document.hidden || !State.stream || State.pending) { camWatch.holt = 0; return; }
  const v = $('video');
  const t = v.currentTime;
  if (t === camWatch.utolso) {
    camWatch.holt++;
    if (camWatch.holt >= 3) {
      camWatch.holt = 0;
      toast('Élőkép újraindítása…', 1500);
      startCam(true);
    }
  } else {
    camWatch.holt = 0;
  }
  camWatch.utolso = t;
}
setInterval(camWatchdog, 2000);

/** Tartalék: a telefon saját kamera-appja fájlfeltöltésen keresztül. */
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
    ut: P.ut, pk: P.pk, szelveny: P.szelveny,
    lat: P.lat, lon: P.lon, acc: P.acc,
    tavolsag: P.tavolsag,
    pkForras: P.pkForras,
    pkBiztos: G.pkMegbizhato(),
  };
}

async function keszFelvetel(src) {
  // src: ImageBitmap vagy HTMLVideoElement
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  if (!sw || !sh) { toast('Nem sikerült képet készíteni'); return; }
  const sc = Math.min(1, MAX_PX / Math.max(sw, sh));
  const w = Math.round(sw * sc), h = Math.round(sh * sc);

  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);

  State.pending = { canvas: c, pos: pillanatPoz(), ido: new Date() };

  // kimerevített kép mutatása, hogy lássa mit fotózott
  c.toBlob(b => {
    const f = $('freeze');
    if (f.dataset.url) URL.revokeObjectURL(f.dataset.url);
    const u = URL.createObjectURL(b);
    f.dataset.url = u; f.src = u; f.style.display = 'block';
  }, 'image/jpeg', 0.7);

  $('prio').classList.add('on');
}

/** Felirat a képre — ugyanaz az információ, mint a státuszsorban. */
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
  for (const line of t) {
    g.strokeText(line, pad, y);
    g.fillText(line, pad, y);
    y += Math.round(s * 1.26);
  }
}

const PRIO_NEV = { ALACSONY: 'alacsony', KOZEPES: 'közepes', MAGAS: 'magas' };
const PRIO_KEZ = { ALACSONY: 'MONITORING', KOZEPES: '', MAGAS: 'JAVITANDO' };
const LANE_NEV = { ELOZO_SAV: 'előző sáv', HALADO_SAV: 'haladó sáv', LEALLO_SAV: 'leálló sáv' };
const LANE_ELEM = { ELOZO_SAV: 'A-1', HALADO_SAV: 'A-2', LEALLO_SAV: 'A-3' };

async function ment(prio) {
  const p = State.pending;
  if (!p) return;
  State.pending = null;
  $('prio').classList.remove('on');
  $('freeze').style.display = 'none';

  const d = p.ido, pos = p.pos;
  const id = uuid();
  const szTxt = G.szelvenyStr(pos.szelveny);

  /* A kepre csak az ido es a hely kerul - a prioritas, pontossag es a
     palya-megbizhatosag a CSV-ben es a listaban amugy is megvan. */
  belyegez(p.canvas, [
    G.idoStr(d),
    (pos.ut || '?') + ' ut ' + szTxt + ' km  ' + (pos.pk === null ? '?' : pos.pk) + ' pk',
  ]);

  const blob = await new Promise(r => p.canvas.toBlob(r, 'image/jpeg', JPEG_Q));
  /* Az uuid a fajlnev UTOLSO tagja, fix 8 jegyu - ebbol lesz a TolnAPP-ban a
     Foto_ID es a Hiba_ID, ezert egyertelmuen visszanyerhetonek kell lennie.
     A szelveny elvalaszto nelkul megy bele, hogy ne bontsa el a tagolast. */
  const nev = [State.mono, G.idoFajl(d), (pos.ut || 'X'),
    (pos.pk === null ? 'Xpk' : pos.pk + 'pk'),
    (pos.szelveny == null ? 'X' : pos.szelveny), prio, id].join('_') + '.jpg';

  const tetel = {
    uuid: id, ido: d.toISOString(), fajlnev: nev,
    mono: State.mono, hibatipus: 'BUR_KATYU',
    ut: pos.ut, oldalkod: pos.pk, szelveny_m: pos.szelveny,
    lat: pos.lat, lon: pos.lon, pontossag_m: pos.acc,
    uttol_m: pos.tavolsag,
    prioritas: prio, kezelesimod: PRIO_KEZ[prio],
    sav: State.lane || '', elemtipus: State.lane ? LANE_ELEM[State.lane] : '',
    pk_forras: pos.pkForras, pk_biztos: pos.pkBiztos ? 1 : 0,
    blob,
  };

  try { await dbPut(tetel); } catch (e) { toast('Mentés az eszközre nem sikerült!', 4000); }
  State.tetelek.push(tetel);
  $('cnt').textContent = State.tetelek.length;

  letolt(blob, nev);
  toast(szTxt + ' · ' + PRIO_NEV[prio] + ' mentve', 1400);
}

function megse() {
  State.pending = null;
  $('prio').classList.remove('on');
  $('freeze').style.display = 'none';
}

/* ===================== lista ===================== */

function rajzolLista() {
  const b = $('listBody');
  if (!State.tetelek.length) {
    b.innerHTML = '<div class="empty">Még nincs rögzített tétel.<br>' +
      'A képek letöltésbe is mentődnek, tehát a telefon Letöltések mappájában is megvannak.</div>';
    return;
  }
  b.innerHTML = '';
  for (const t of State.tetelek.slice().reverse()) {
    const d = document.createElement('div');
    d.className = 'item';
    const img = document.createElement('img');
    img.src = URL.createObjectURL(t.blob);
    img.onload = () => setTimeout(() => URL.revokeObjectURL(img.src), 1000);
    const m = document.createElement('div');
    m.className = 'meta';
    m.innerHTML =
      '<div class="r1">' + (t.ut || '?') + ' ' + G.pkStr(t.oldalkod) + ' · ' +
        G.szelvenyStr(t.szelveny_m) + '</div>' +
      '<div class="r2">' + t.ido.slice(11, 19) + ' · ' + PRIO_NEV[t.prioritas] +
        (t.sav ? ' · ' + LANE_NEV[t.sav] : '') + '</div>' +
      '<div class="r3">' +
        '<span class="pill">±' + (t.pontossag_m == null ? '?' : Math.round(t.pontossag_m)) + ' m</span>' +
        (t.pk_biztos ? '' : '<span class="pill warn">pálya ellenőrzendő</span>') +
      '</div>';
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = 'Töröl';
    del.onclick = async () => {
      if (!confirm('Törlöd ezt a tételt? A letöltött kép megmarad a telefonon.')) return;
      await dbDel(t.uuid);
      State.tetelek = State.tetelek.filter(x => x.uuid !== t.uuid);
      $('cnt').textContent = State.tetelek.length;
      rajzolLista();
    };
    d.append(img, m, del);
    b.appendChild(d);
  }
}

/* ===================== export ===================== */

const CSV_FEJ = ['uuid', 'ido', 'monogram', 'hibatipus', 'ut_id', 'oldalkod', 'szelveny_m',
  'lat', 'lon', 'pontossag_m', 'uttol_m', 'prioritas', 'kezelesimod',
  'keresztmetszeti_hely', 'elemtipus', 'pk_forras', 'pk_biztos', 'fajlnev'];

function csvExport() {
  if (!State.tetelek.length) { toast('Nincs mit exportálni'); return; }
  const sor = t => [t.uuid, t.ido, t.mono, t.hibatipus, t.ut || '', t.oldalkod == null ? '' : t.oldalkod,
    t.szelveny_m == null ? '' : t.szelveny_m,
    t.lat == null ? '' : t.lat.toFixed(7), t.lon == null ? '' : t.lon.toFixed(7),
    t.pontossag_m == null ? '' : Math.round(t.pontossag_m),
    t.uttol_m == null ? '' : Math.round(t.uttol_m),
    t.prioritas, t.kezelesimod, t.sav, t.elemtipus, t.pk_forras, t.pk_biztos, t.fajlnev]
    .map(v => {
      const s = String(v);
      return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(';');
  const csv = '﻿' + CSV_FEJ.join(';') + '\n' + State.tetelek.map(sor).join('\n') + '\n';
  const d = new Date();
  letolt(new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    'terep_' + State.mono + '_' + G.idoFajl(d).slice(0, 8) + '.csv');
  toast('CSV letöltve');
}

async function osszesLetolt() {
  if (!State.tetelek.length) { toast('Nincs kép'); return; }
  toast('Letöltés indul… ' + State.tetelek.length + ' kép', 3000);
  for (let i = 0; i < State.tetelek.length; i++) {
    letolt(State.tetelek[i].blob, State.tetelek[i].fajlnev);
    await new Promise(r => setTimeout(r, 450));   // a böngésző ne fojtsa meg
  }
}

/* ===================== indulás ===================== */

function kotesek() {
  $('shutter').onclick = () => {
    if (State.pending) return;
    if (State.stream) keszFelvetel($('video'));
    else fallbackCapture();
  };
  $('flip').onclick = () => { G.pkValt(); rajzolStatus(); toast('Pálya: ' + G.pkStr(G.Pos.pk) + ' (kézi)'); };
  $('cancel').onclick = megse;

  for (const b of document.querySelectorAll('.prios button')) {
    b.onclick = () => ment(b.dataset.prio);
  }
  for (const b of document.querySelectorAll('.lanes button')) {
    b.onclick = () => {
      State.lane = (State.lane === b.dataset.lane) ? '' : b.dataset.lane;
      localStorage.setItem('lane', State.lane);
      rajzolLanes();
    };
  }

  $('toList').onclick = () => { rajzolLista(); show('scList'); };
  $('listBack').onclick = () => show('scCap');
  $('exportCsv').onclick = csvExport;
  $('toSet').onclick = () => show('scSet');
  $('setBack').onclick = () => show('scCap');
  $('btnCsv2').onclick = csvExport;
  $('btnDlAll').onclick = osszesLetolt;
  $('btnCam').onclick = async () => {
    const ok = await startCam();
    toast(ok ? 'Kamera újraindítva' : 'Nem sikerült — a gomb a telefon kameráját nyitja');
    if (ok) show('scCap');
  };
  $('btnExit').onclick = () => {
    stopCam();
    window.close();
    // ha a bongeszo nem engedi bezarni, legalabb mondjuk meg, mi a teendo
    setTimeout(() => toast('A böngésző nem engedte bezárni — használd a vissza gesztust', 4000), 350);
  };
  $('btnWipe').onclick = async () => {
    if (!confirm('Biztosan törlöd a mai összes tételt az appból?\n' +
      'A letöltött képek és a CSV megmaradnak a telefonon.')) return;
    for (const t of State.tetelek) await dbDel(t.uuid);
    State.tetelek = []; $('cnt').textContent = '0'; rajzolLista();
    toast('Lista kiürítve');
  };

  $('fMono').value = State.mono;
  $('fMono').oninput = e => {
    State.mono = (e.target.value || 'MM').toUpperCase().trim();
    localStorage.setItem('mono', State.mono);
  };

  const sel = $('fUt');
  const utak = [...new Set(G.LINES.map(l => l.ut))].sort();
  for (const u of utak) {
    const o = document.createElement('option');
    o.value = u; o.textContent = u + (G.UTNEV[u] && G.UTNEV[u] !== u ? ' — ' + G.UTNEV[u] : '');
    sel.appendChild(o);
  }
  sel.value = State.utLock;
  G.Pos.utLock = State.utLock || null;
  sel.onchange = e => {
    State.utLock = e.target.value;
    localStorage.setItem('utLock', State.utLock);
    G.Pos.utLock = State.utLock || null;
    toast(State.utLock ? ('Út rögzítve: ' + State.utLock) : 'Út: automatikus');
  };
}

function rajzolLanes() {
  for (const b of document.querySelectorAll('.lanes button')) {
    b.setAttribute('aria-pressed', String(b.dataset.lane === State.lane));
  }
}

async function wakeLock() {
  try { if ('wakeLock' in navigator) await navigator.wakeLock.request('screen'); } catch (e) { /* nem kritikus */ }
}

async function init() {
  kotesek();
  rajzolLanes();
  try {
    await dbOpen();
    State.tetelek = await dbAll();
    $('cnt').textContent = State.tetelek.length;
  } catch (e) {
    toast('Helyi tároló nem elérhető — a képek letöltésbe mentődnek', 5000);
  }
  startGps();
  await startCam();
  wakeLock();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    wakeLock();
    // hatterbol visszaterve a kamera gyakran halott savval jon vissza
    const el = State.stream && State.stream.getVideoTracks()[0];
    if (!State.stream || !el || el.readyState === 'ended' || !State.stream.active) startCam(true);
    else $('video').play().catch(() => { /* a watchdog kezeli */ });
  });

  $('diag').textContent =
    'Betöltött vonalak: ' + G.LINES.length + ' (' +
    [...new Set(G.LINES.map(l => l.ut))].length + ' út). ' +
    'Kamera: ' + (State.stream ? 'élő kép' : 'telefon kamera-appja') + '. ' +
    'Minden kép a rögzítés pillanatában letöltésbe is mentődik, ' +
    'ezért böngészőadat-törlés esetén sem vész el.';

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline gyorsítótár nélkül is megy */ });
  }
}

init();
