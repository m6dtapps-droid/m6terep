/* Terepi anyag → TolnAPP importáló. Minden a böngészőben fut, semmi nem megy ki.
   Az egész modul saját hatókörben fut: az import.html az app.js-t is betölti,
   és a közös globális térben egy névütközés néma halált okoz — a fájl egyetlen
   sora sem fut le. Ez egyszer már megtörtént a 'ket' segédfüggvénnyel. */
'use strict';
(function () {

const G = window.TerepGeo;
G.decodeData(window.SZELVENY_DATA);
const $ = id => document.getElementById(id);

/* Téma: ugyanaz a logika, mint az appban — a telefon/gép beállítása szerint,
   vagy fixen. Asztali gépen a világos a gyakoribb igény, ezért itt a
   rendszerbeállítás az alap, nem a sötét. */
function temaAllit(valasztas) {
  const t = valasztas || localStorage.getItem('impTema') || 'rendszer';
  localStorage.setItem('impTema', t);
  const sotetE = t === 'rendszer'
    ? !(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches)
    : t === 'sotet';
  document.body.dataset.tema = sotetE ? 'sotet' : 'vilagos';
  const g = $('bTema');
  if (g) {
    g.innerHTML = sotetE ? '&#9728;' : '&#9790;';
    g.title = sotetE ? 'Váltás világosra' : 'Váltás sötétre';
  }
}
temaAllit();
if (window.matchMedia) {
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if ((localStorage.getItem('impTema') || 'rendszer') === 'rendszer') temaAllit('rendszer');
  });
}
if ($('bTema')) {
  $('bTema').onclick = () =>
    temaAllit(document.body.dataset.tema === 'sotet' ? 'vilagos' : 'sotet');
}

/* A Google Sheet lapjainak pontos oszlopsorrendje. Ha a táblába új oszlop kerül,
   ezt a két listát kell hozzáigazítani, különben elcsúszik a beillesztés. */
const HIBAK_COLS = ['Hiba_ID', 'HibaSzam', 'HibaSzamVegleges', 'HibaSzamVeglegesitesIdeje',
  'Temakor_ID', 'ElemTipus_ID', 'HibaTipus_ID', 'Objektum_ID', 'Ut_ID', 'OldalKod',
  'KezdoSzelveny_m', 'VegSzelveny_m', 'Hossz_m', 'KeresztmetszetiHely_ID', 'Pozicio_ID',
  'GPS_Kezdo', 'GPS_Veg', 'Auto_Ut_ID', 'Auto_OldalKod', 'Auto_Szelveny_m',
  'GeometriaTipus_ID', 'Prioritas_ID', 'KezelesiMod_ID', 'Statusz_ID', 'Leiras', 'Megjegyzes',
  'Rogzitette', 'RogzitesIdeje', 'LetrehozoBejaras_ID', 'AktualisMegfigyeles_ID',
  'Keszrejelento', 'KeszrejelentesIdeje', 'KeszrejelentesMegjegyzes', 'TorlesreJelolve'];

const FOTOK_COLS = ['Foto_ID', 'Hiba_ID', 'Megfigyeles_ID', 'Objektum_ID', 'Bejaras_ID',
  'RepedesMunkaterulet_ID', 'FotoTipus_ID', 'DatumIdo', 'Felhasznalo_ID', 'GPS', 'Fajl',
  'Megjegyzes', 'LetrehozasIdeje', 'Auto_ReferenciaSzelveny_ID', 'Auto_Ut_ID', 'Auto_OldalKod',
  'Auto_Szelveny_m', 'Ut_ID', 'OldalKod', 'Szelveny_m', 'JavasoltObjektum_ID'];

const MEGF_COLS = ['Megfigyeles_ID', 'Hiba_ID', 'DatumIdo', 'Felmero_ID', 'Bejaras_ID',
  'Allapot_ID', 'Megjegyzes', 'GPS', 'Forras', 'LetrehozasIdeje'];

const RESZL_COLS = ['Megfigyeles_ID', 'KatyuHossz_cm', 'KatyuSzelesseg_cm',
  'KatyuMelyseg_cm', 'KatyuTerulet_m2', 'Megjegyzes'];

/* A készre jelentés állapota és fotótípusa a projekt döntésnaplójából
   (2026-11-20): meglévő oszlopokon működik, séma- és oszlopmódosítás nélkül.
   Ha a Statuszok táblában más érték az érvényes, itt kell átírni. */
const KESZ_STATUSZ = 'KESZREJELENTVE';
const KESZ_FOTOTIPUS = 'KESZREJELENTES';

const LANE_ELEM = { ELOZO_SAV: 'A-1', HALADO_SAV: 'A-2', LEALLO_SAV: 'A-3' };
const PRIO_KEZ = { ALACSONY: 'MONITORING', KOZEPES: '', MAGAS: 'JAVITANDO' };
const KOZEL_M = 60;      // ennyin belül ajánlunk meglévő hibát
const TIPUS_GEOM = { BUR_KATYU: 'PONT', BUR_SULLYEDES: 'VONAL', BUR_EGYENETLENSEG: 'VONAL' };
const TIPUS_NEV = { BUR_KATYU: 'Kátyú', BUR_SULLYEDES: 'Süllyedés', BUR_EGYENETLENSEG: 'Egyenetlen szakasz' };

const S = {
  items: [], mind: [], i: 0, photos: new Map(), existing: [], driveMod: false,
  csoport: null,
  user: localStorage.getItem('impUser') || '',
  mono: localStorage.getItem('impMono') || 'MM',
};

/* ===================== CSV ===================== */

function parseCsv(txt) {
  txt = txt.replace(/^﻿/, '');
  const sep = (txt.split('\n')[0].split(';').length > txt.split('\n')[0].split(',').length) ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (q) {
      if (c === '"') { if (txt[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const hdr = rows[0].map(h => h.trim());
  return rows.slice(1).filter(r => r.some(v => v !== ''))
    .map(r => Object.fromEntries(hdr.map((h, i) => [h, (r[i] || '').trim()])));
}

/* ===================== segédek ===================== */

/** A Leiras mező alapértéke a típusból és a prioritásból. Felülírható. */
function alapLeiras(tipus, prio, statusz) {
  if (statusz === 'LEZART') return (TIPUS_NEV[tipus] || 'Hiba') + ' — javítva';
  if (tipus === 'BUR_KATYU') return prio === 'ALACSONY' ? 'Kátyúkezdemény' : 'Kátyú';
  return TIPUS_NEV[tipus] || 'Burkolati hiba';
}

const pad2 = n => String(n).padStart(2, '0');
const fmtDt = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
  pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
const fmtDate = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());

/** A legközelebbi tényleges Szelvenyek sor azonosítója, pl. M6_2_99400. */
function refSzelvenyId(ut, pk, sz) {
  const L = G.LINES.find(l => l.ut === ut && l.pk === pk);
  if (!L || sz == null) return '';
  let bi = 0, bd = Infinity;
  for (let i = 0; i < L.n; i++) {
    const d = Math.abs(L.s[i] - sz);
    if (d < bd) { bd = d; bi = i; }
  }
  return ut + '_' + pk + '_' + L.s[bi];
}

function tsv(cols, objs) {
  return objs.map(o => cols.map(c => {
    const v = o[c];
    if (v === null || v === undefined) return '';
    return String(v).replace(/\t/g, ' ').replace(/\r?\n/g, ' ');
  }).join('\t')).join('\n');
}

/* ===================== betöltés ===================== */

/** "MM=3367d092, XY=a1b2c3d4" -> {MM:'3367d092', XY:'a1b2c3d4'} */
function userTerkep() {
  const m = {};
  for (const resz of String(S.user).split(',')) {
    const p = resz.split('=');
    if (p.length === 2 && p[0].trim() && p[1].trim()) {
      m[p[0].trim().toUpperCase()] = p[1].trim();
    }
  }
  return m;
}

/** Egy tétel rögzítőjének azonosítója.
    Elsősorban a felvétellel érkező felhasznalo_id — az új appból ez már
    közvetlenül jön. A monogram-párosítás csak a régebbi tételekhez kell. */
function userId(it) {
  if (it.felhasznaloId) return it.felhasznaloId;
  const m = userTerkep();
  const mono = String(it.mono || S.mono).toUpperCase();
  if (m[mono]) return m[mono];
  const ertekek = Object.values(m);
  // ha csak egy rögzítő van megadva, az legyen az alapértelmezés
  return ertekek.length === 1 ? ertekek[0] : '';
}

/* Egy napon több feltöltő is lehet, és egy betöltésben több nap is. Külön
   átnézve mindegyik saját mappát és saját beillesztendő blokkot kap, ami
   áttekinthetőbb — de a nap végi egyben kezelés is megmarad, mert még nem
   tudjuk, melyik válik be a gyakorlatban. */
function csoportKulcs(it) {
  return (userId(it) || it.mono || '?') + '|' + fmtDate(new Date(it.ido));
}

function csoportok(lista) {
  const map = new Map();
  for (const it of lista) {
    const k = csoportKulcs(it);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(it);
  }
  return [...map.entries()]
    .map(([k, tetelek]) => ({
      kulcs: k,
      mono: tetelek[0].mono || '?',
      userId: userId(tetelek[0]) || '',
      nap: fmtDate(new Date(tetelek[0].ido)),
      tetelek,
    }))
    .sort((a, b) => (a.nap === b.nap ? a.mono.localeCompare(b.mono, 'hu') : a.nap.localeCompare(b.nap)));
}

function csoportRajzol() {
  const cs = csoportok(S.mind);
  const el = $('csopLista');
  el.innerHTML = '';
  $('cCsop').classList.toggle('hide', !S.mind.length);
  for (const c of cs) {
    const kesz = c.tetelek.filter(t => t.hiba_id).length;
    const visszahozva = c.tetelek.filter(t => t.naploAllapot === 'elvetve').length;
    const d = document.createElement('div');
    d.className = 'csop';
    const db = document.createElement('div');
    db.className = 'db';
    db.innerHTML = c.tetelek.length + '<small>tétel</small>';
    const ki = document.createElement('div');
    ki.className = 'ki';
    ki.innerHTML = '<b>' + (c.userId ? c.mono : c.mono + ' — nincs azonosító') + '</b>' +
      '<div>' + c.nap + (kesz ? ' · ebből ' + kesz + ' készre jelentés' : '') +
      (visszahozva ? ' · <span style="color:var(--warn)">' + visszahozva +
        ' korábban elvetve</span>' : '') + '</div>';
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = 'Átnézés indítása';
    b.onclick = () => atnezesIndit(c.tetelek, c.kulcs);
    d.appendChild(db); d.appendChild(ki); d.appendChild(b);
    el.appendChild(d);
  }
  if (cs.length < 2) {
    /* Egyetlen csoportnál a "mind egyszerre" ugyanaz, mint a kártya gombja. */
    $('bStart').classList.add('hide');
  } else {
    $('bStart').classList.remove('hide');
    $('bStart').disabled = !S.mind.length;
  }
}

/* A továbbiak a kiválasztott halmazon dolgoznak: a teljes lista a S.mind-ban
   marad, így a visszatérés nem igényel újabb betöltést. */
function atnezesIndit(tetelek, kulcs) {
  S.items = tetelek;
  S.csoport = kulcs || null;
  S.i = 0;
  $('cLoad').classList.add('hide');
  $('cRev').classList.remove('hide');
  mutat();
}

function tryEnable() {
  /* Az átnézés csak a tételeken múlik. A rögzítő-azonosítók hiánya nem blokkol,
     csak a végén figyelmeztet — különben úgy tűnik, hogy a betöltés nem sikerült. */
  S.mind = S.items;
  csoportRajzol();
  $('bStart').disabled = S.items.length === 0;
  const nincsUser = S.items.some(it => !userId(it));
  if (S.driveMod) {
    allapot('<b>' + S.items.length + ' tétel betöltve a Drive-ról.</b>' +
      (S.existing.length ? ' · ' + S.existing.length + ' meglévő hiba' : '') +
      (nincsUser ? ' <span style="color:var(--warn)">Rögzítő-azonosító még nincs megadva — ' +
        'a Rögzítette oszlop üres marad.</span>' : ''), 'ok');
    return;
  }
  const parosult = S.items.filter(it => S.photos.has(it.fajlnev)).length;
  if (S.items.length) allapot(S.items.length + ' tétel · ' + parosult + ' fotó párosítva' +
       (parosult < S.items.length ? ' · ' + (S.items.length - parosult) + ' fotó hiányzik!' : '') +
       (S.existing.length ? ' · ' + S.existing.length + ' meglévő hiba betöltve' : ''), 'ok');
  const _regi = S.items.length
    ? (S.items.length + ' tétel · ' + parosult + ' fotó párosítva' +
       (parosult < S.items.length ? ' · ' + (S.items.length - parosult) + ' fotó hiányzik!' : '') +
       (S.existing.length ? ' · ' + S.existing.length + ' meglévő hiba betöltve' : ''))
    : '';
}

$('fCsv').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  f.text().then(t => {
    S.items = parseCsv(t).map(r => ({
      uuid: r.uuid || '', ido: r.ido, mono: r.monogram || S.mono,
      ut: r.ut_id, oldal: r.oldalkod === '' ? null : parseInt(r.oldalkod, 10),
      sz: r.szelveny_m === '' ? null : parseInt(r.szelveny_m, 10),
      lat: r.lat, lon: r.lon, acc: r.pontossag_m,
      prio: r.prioritas || 'KOZEPES', sav: r.keresztmetszeti_hely || r.sav || '',
      pkBiztos: r.pk_biztos === '1', pkForras: r.pk_forras || '',
      fajlnev: r.fajlnev,
      tipus: r.hibatipus_valasztott || r.hibatipus || 'BUR_KATYU',
      statusz: r.statusz || 'NYITOTT',
      felhasznaloId: r.felhasznalo_id || '',
      leiras: alapLeiras(r.hibatipus_valasztott || r.hibatipus, r.prioritas, r.statusz),
      megjegyzes: r.megjegyzes || '',
      katyu_hossz_cm: r.katyu_hossz_cm, katyu_szelesseg_cm: r.katyu_szelesseg_cm,
      katyu_melyseg_cm: r.katyu_melyseg_cm,
      hiba_id: (r.hiba_id || '').trim(),
      dontes: null, hibaId: null,
    }));
    if (S.items.length && S.items[0].mono) { S.mono = S.items[0].mono; $('fMono').value = S.mono; }
    tryEnable();
  });
};

$('fJpg').onchange = e => {
  S.photos = new Map();
  for (const f of e.target.files) S.photos.set(f.name, f);
  tryEnable();
};

$('fHibak').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  f.text().then(t => {
    S.existing = parseCsv(t).filter(r => r.Hiba_ID).map(r => ({
      id: r.Hiba_ID, ut: r.Ut_ID, oldal: parseInt(r.OldalKod, 10),
      sz: parseFloat(r.KezdoSzelveny_m), leiras: r.Leiras || '', statusz: r.Statusz_ID || '',
    })).filter(r => !isNaN(r.sz));
    tryEnable();
  });
};

$('fUser').value = S.user; $('fMono').value = S.mono;
$('fUser').oninput = e => { S.user = e.target.value.trim(); localStorage.setItem('impUser', S.user); tryEnable(); };
$('fMono').oninput = e => { S.mono = e.target.value.trim().toUpperCase(); localStorage.setItem('impMono', S.mono); };

/* ===================== Drive-híd ===================== */

/** Jól látható állapotüzenet a betöltési dobozban. Alert helyett, mert az
    felugró ablakot nyit, és könnyű átsiklani fölötte. */
function allapot(szoveg, fajta) {
  const szin = fajta === 'hiba' ? 'var(--bad)' : (fajta === 'ok' ? 'var(--ok)' : 'var(--dim)');
  $('loadInfo').innerHTML = '<span style="color:' + szin + '">' + szoveg + '</span>';
}

S.url = localStorage.getItem('impUrl') || '';
S.tok = localStorage.getItem('impTok') || '';

async function hid(muvelet, adat, idozites) {
  const vez = new AbortController();
  const ido = setTimeout(() => vez.abort(), idozites || 90000);
  try {
    const v = await fetch(S.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({ token: S.tok, muvelet }, adat)),
      signal: vez.signal,
    });
    if (!v.ok) throw new Error('HTTP ' + v.status);
    const j = await v.json();
    if (j.hiba) throw new Error(j.hiba);
    return j;
  } finally { clearTimeout(ido); }
}

$('iUrl').value = S.url; $('iTok').value = S.tok;

/** Mentés minden értelmes alkalommal: gépelésre, beillesztésre, mezőelhagyásra
    és oldalelhagyásra is. Egyetlen elmaradt esemény se vesszen el vele. */
function hidMentes() {
  S.url = $('iUrl').value.trim().replace(/^["'<]+|["'>]+$/g, '');
  S.tok = $('iTok').value.trim();
  localStorage.setItem('impUrl', S.url);
  localStorage.setItem('impTok', S.tok);
}
for (const id of ['iUrl', 'iTok']) {
  for (const ev of ['input', 'change', 'paste', 'blur']) {
    $(id).addEventListener(ev, () => setTimeout(hidMentes, 0));
  }
}
window.addEventListener('pagehide', hidMentes);

/** A Drive-híd címének alapellenőrzése. Hamarabb és érthetőbben szól,
    mint a hálózati hiba, amit egy rossz cím okozna. */
function cimRendben() {
  if (!S.url) { allapot('Nincs megadva a Drive-híd címe.', 'hiba'); return false; }
  if (!S.url.startsWith('https://script.google.com/') || !S.url.endsWith('/exec')) {
    allapot('A Drive-híd címe nem jó. A teljes, <code>/exec</code> végű cím kell, ' +
      'nem a script azonosítója. Most ez van beírva: <code>' + S.url + '</code>', 'hiba');
    return false;
  }
  if (!S.tok) { allapot('Hiányzik a Drive-híd jelszava.', 'hiba'); return false; }
  return true;
}

/* Egy szem zöld pipa vagy piros x a két tele beviteli mező helyett: jó esetben
   ezt egyszer kell beállítani, utána csak látni akarjuk, hogy rendben van-e. */
function hidJelzo(allapot, szoveg) {
  const el = $('hidAllapot');
  if (!el) return;
  const jelek = { ok: '✓ ', hiba: '✗ ', vár: '… ', nincs: '' };
  el.textContent = (jelek[allapot] || '') + szoveg;
  el.className = 'pill' + (allapot === 'ok' ? ' ok' : (allapot === 'hiba' ? ' bad' : ''));
  /* Ha nincs rendben, nyitva mutatjuk a beállítást — különben becsukva marad. */
  const r = $('hidReszlet');
  if (r && allapot === 'hiba') r.open = true;
}

function keziJelzo() {
  const el = $('keziAllapot');
  if (!el) return;
  const csv = $('fCsv').files.length, jpg = $('fJpg').files.length;
  if (!csv && !jpg) { el.textContent = '—'; el.className = 'pill'; return; }
  el.textContent = (csv ? 'CSV ✓' : 'CSV nincs') + ' · ' + jpg + ' fotó';
  el.className = 'pill' + (csv ? ' ok' : ' bad');
}

$('fCsv').addEventListener('change', keziJelzo);
$('fJpg').addEventListener('change', keziJelzo);

$('bPing').onclick = async () => {
  if (!cimRendben()) { hidJelzo('hiba', 'nincs beállítva'); return; }
  hidJelzo('vár', 'tesztelés');
  allapot('Kapcsolat tesztelése…');
  try {
    const j = await hid('teszt', {}, 25000);
    if (j.staging || j.kepek) {
      allapot('Kapcsolat rendben. staging: <b>' + (j.staging || '?') + '</b> · képek: <b>' +
        (j.kepek || '?') + '</b> · naplóban ' + (j.naplo_sorok === undefined ? '?' : j.naplo_sorok) +
        ' sor.' + (j.adatbazis ? ' · adatbázis: <b>' + j.adatbazis + '</b>' : '') +
        (j.adatbazis_hiba ? ' <span style="color:var(--warn)">' + j.adatbazis_hiba +
          ' — a készre jelentés nem fog menni.</span>' : ''), 'ok');
      hidJelzo(j.adatbazis_hiba ? 'hiba' : 'ok',
        j.adatbazis_hiba ? 'adatbázis nem érhető el' : 'rendben');
    } else {
      allapot('A híd válaszolt (régebbi Code.gs van telepítve, az nem írja ki a mappaneveket).', 'ok');
      hidJelzo('hiba', 'régi Code.gs van telepítve');
    }
  } catch (e) {
    allapot('Nem sikerült: ' + (e.message || e), 'hiba');
    hidJelzo('hiba', 'nem válaszol');
  }
};

$('bDrive').onclick = async () => {
  if (!cimRendben()) return;
  allapot('Betöltés a Drive-ról…');
  $('bDrive').disabled = true;
  $('bDrive').textContent = 'Betöltés…';
  try {
    /* Az elvetettek is kérhetők: az "Elvetés" a naplóban végleges döntés, és
       ha valaki átugrásnak szánta, különben nem tudja visszahozni őket. */
    const j = await hid('lista', { mindet: $('fElvetett').checked });
    S.items = j.tetelek.map(r => ({
      uuid: r.uuid, ido: r.ido, mono: r.monogram || S.mono,
      ut: r.ut_id, oldal: r.oldalkod === '' ? null : parseInt(r.oldalkod, 10),
      sz: r.szelveny_m === '' ? null : Math.round(parseFloat(r.szelveny_m)),
      lat: r.lat, lon: r.lon, acc: r.pontossag_m,
      prio: r.prioritas || 'KOZEPES', sav: r.keresztmetszeti_hely || '',
      pkBiztos: String(r.pk_biztos) === '1', pkForras: r.pk_forras || '',
      fajlnev: r.fajlnev, fileId: r.file_id, sor: parseInt(r._sor, 10),
      naploAllapot: r.allapot || 'uj',
      tipus: r.hibatipus_valasztott || r.hibatipus || 'BUR_KATYU',
      statusz: r.statusz || 'NYITOTT',
      felhasznaloId: r.felhasznalo_id || '',
      leiras: alapLeiras(r.hibatipus_valasztott || r.hibatipus, r.prioritas, r.statusz),
      megjegyzes: r.megjegyzes || '',
      katyu_hossz_cm: r.katyu_hossz_cm, katyu_szelesseg_cm: r.katyu_szelesseg_cm,
      katyu_melyseg_cm: r.katyu_melyseg_cm,
      hiba_id: (r.hiba_id || '').trim(),
      dontes: null, hibaId: null,
    }))
      /* A kész és a törölt tételeket akkor sem hozzuk vissza, ha mindet
         kértünk: azokkal már történt valami. Csak az `uj` és az `elvetve`
         van még nyitva döntésre. */
      .filter(it => it.naploAllapot === 'uj' || it.naploAllapot === 'elvetve');
    S.driveMod = true;
    if (S.items.length && S.items[0].mono) { S.mono = S.items[0].mono; $('fMono').value = S.mono; }
    tryEnable();
    if (!S.items.length) allapot('A Drive-híd válaszolt, de nincs feldolgozatlan tétel. ' +
      ($('fElvetett').checked
        ? '(A kész és a törölt tételek nem jönnek elő újra.)'
        : '(Az elvetetteket a jelölővel lehet visszahozni.)'), 'ok');
  } catch (e) {
    allapot('Nem sikerült: ' + (e.message || e), 'hiba');
  } finally {
    $('bDrive').disabled = false;
    $('bDrive').textContent = 'Betöltés Drive-ból';
  }
};

/** Egy tétel képe: Drive-ból base64-ként, vagy a helyben kijelölt fájlból. */
const kepGyorsito = new Map();
async function kepUrl(it) {
  if (kepGyorsito.has(it.uuid)) return kepGyorsito.get(it.uuid);
  let url = null;
  if (it.fileId) {
    const j = await hid('kep', { file_id: it.fileId });
    const bin = atob(j.adat);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    url = URL.createObjectURL(new Blob([arr], { type: j.mime || 'image/jpeg' }));
  } else {
    const f = S.photos.get(it.fajlnev);
    if (f) url = URL.createObjectURL(f);
  }
  kepGyorsito.set(it.uuid, url);
  return url;
}

/* ===================== átnézés ===================== */

$('bStart').onclick = () => atnezesIndit(S.mind, null);

let objUrl = null;
function mutat() {
  while (S.i < S.items.length && ['skip', 'torles', 'later'].includes(S.items[S.i].dontes)) S.i++;
  if (S.i >= S.items.length) return kesz();
  const it = S.items[S.i];

  $('progBar').style.width = (100 * S.i / S.items.length) + '%';

  $('revImg').removeAttribute('src');
  kepUrl(it).then(u => {
    // közben továbbléphetett a felhasználó, csak az aktuálisat rajzoljuk
    if (S.items[S.i] === it && u) $('revImg').src = u;
  }).catch(() => { /* a hiányzó képet a kv blokk jelzi */ });
  if (S.items[S.i + 1]) kepUrl(S.items[S.i + 1]).catch(() => {});
  const ph = it.fileId || S.photos.has(it.fajlnev);

  const d = new Date(it.ido);
  $('revKv').innerHTML =
    '<dt>Sorszám</dt><dd>' + (S.i + 1) + ' / ' + S.items.length + '</dd>' +
    '<dt>Idő</dt><dd>' + fmtDt(d) + '</dd>' +
    '<dt>GPS</dt><dd>' + it.lat + ', ' + it.lon + ' <span class="pill">±' + it.acc + ' m</span></dd>' +
    '<dt>Fotó</dt><dd>' + (ph ? it.fajlnev : '<span class="pill warn">hiányzik: ' + it.fajlnev + '</span>') + '</dd>' +
    '<dt>Pálya</dt><dd>' + (it.pkBiztos
      ? '<span class="pill ok">menetirányból</span>'
      : '<span class="pill warn">bizonytalan — ellenőrizd</span>') + '</dd>';

  $('eUt').value = it.ut || '';
  $('eOldal').value = String(it.oldal == null ? 0 : it.oldal);
  $('eSz').value = it.sz == null ? '' : it.sz;
  $('ePrio').value = it.statusz === 'LEZART' ? 'LEZART' : it.prio;
  if ($('eTipus')) $('eTipus').value = it.tipus || 'BUR_KATYU';
  $('eSav').value = it.sav;
  $('eLeiras').value = it.leiras;

  jeloltek(it);
}

function jeloltek(it) {
  const box = $('candBox');
  if (!S.existing.length) { box.innerHTML = ''; return; }
  const k = S.existing.filter(e => e.ut === it.ut && e.oldal === it.oldal &&
    Math.abs(e.sz - it.sz) <= KOZEL_M).sort((a, b) => Math.abs(a.sz - it.sz) - Math.abs(b.sz - it.sz));
  if (!k.length) { box.innerHTML = '<div class="note">Nincs meglévő hiba ' + KOZEL_M + ' méteren belül.</div>'; return; }
  box.innerHTML = '<label>Lehet, hogy ez már meglévő hiba</label>' + k.slice(0, 5).map(e =>
    '<div class="cand"><b>' + G.szelvenyStr(e.sz) + '</b>' +
    '<span class="pill">' + Math.round(Math.abs(e.sz - it.sz)) + ' m</span>' +
    '<span style="color:var(--dim)">' + (e.leiras || '—') + ' · ' + e.statusz + '</span>' +
    '<button data-hid="' + e.id + '">Ehhez kapcsolom</button></div>').join('') +
    '<div class="note" style="margin-top:6px">A közelség nem bizonyíték: lehet két külön kátyú, ' +
    'elírt oldal vagy beakadt GPS is. Te döntesz.</div>';
  for (const b of box.querySelectorAll('button')) b.onclick = () => rogzit('exist', b.dataset.hid);
}

function beolvas(it) {
  it.ut = $('eUt').value.trim();
  it.oldal = parseInt($('eOldal').value, 10);
  it.sz = $('eSz').value === '' ? null : parseInt($('eSz').value, 10);
  const p = $('ePrio').value;
  it.statusz = p === 'LEZART' ? 'LEZART' : 'NYITOTT';
  it.prio = p === 'LEZART' ? '' : p;
  if ($('eTipus')) it.tipus = $('eTipus').value;
  it.sav = $('eSav').value;
  it.leiras = $('eLeiras').value.trim();
}

function rogzit(dontes, hibaId) {
  const it = S.items[S.i];
  beolvas(it);
  it.dontes = dontes;
  it.hibaId = hibaId || null;
  S.i++;
  mutat();
}

$('bNew').onclick = () => rogzit('new');
$('bSkip').onclick = () => rogzit('skip');
$('bBack').onclick = () => { if (S.i > 0) { S.i--; S.items[S.i].dontes = null; mutat(); } };

/* Végleges törlés: használhatatlan vagy duplikált kép. Itt csak megjelöljük;
   a tényleges törlés a végén, egyszerre, külön megerősítéssel történik — így
   egy félrekattintás még visszavehető az Előző gombbal. */
$('bTorol').onclick = () => rogzit('torles', null);

/* Később: ez a gomb hiányzott, és az "Elvetés" töltötte be a helyét — csak az
   véglegesen elvetettnek jelöli a tételt a naplóban, tehát többé nem jön elő.
   Ez itt semmit nem ír: a tétel `uj` marad, és a következő betöltésnél újra
   előkerül. */
$('bLater').onclick = () => rogzit('later', null);

$('bTorles').onclick = async () => {
  if (!out.torles.length) return;
  const nevek = out.torles.map(t => t.fajlnev).join('\n');
  if (!confirm('Végleges törlés — ' + out.torles.length + ' kép a Drive kukájába kerül.\n' +
    'Onnan 30 napig visszahozható, utána eltűnik.\n\n' + nevek)) return;
  $('bTorles').disabled = true;
  allapot('Törlés…');
  try {
    const j = await hid('kepTorol', { tetelek: out.torles });
    const jo = (j.eredmeny || []).filter(e => e.ok).length;
    allapot(jo + ' kép a kukába került' +
      (jo < out.torles.length ? ', ' + (out.torles.length - jo) + ' nem sikerült' : '') + '.',
      jo === out.torles.length ? 'ok' : 'hiba');
    /* Ha nem mind sikerült, lehessen újra próbálni. */
    if (jo < out.torles.length) $('bTorles').disabled = false;
  } catch (e) {
    allapot('Törlés nem sikerült: ' + e.message, 'hiba');
    $('bTorles').disabled = false;
  }
};

document.addEventListener('keydown', e => {
  if ($('cRev').classList.contains('hide')) return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') {
    if (e.key !== 'Enter') return;
  }
  if (e.key === 'Enter') { e.preventDefault(); rogzit('new'); }
  else if (e.key === 'd' || e.key === 'D') { e.preventDefault(); rogzit('skip'); }
  /* A T a törlés, de csak megjelölésre — a tényleges törlés a végén,
     megerősítéssel. Egy félreütés az Előző gombbal visszavehető. */
  else if (e.key === 't' || e.key === 'T') { e.preventDefault(); rogzit('torles'); }
  /* Később: semmit nem naplóz, a tétel a következő átnézésre marad. */
  else if (e.key === ' ' || e.key === 'k' || e.key === 'K') { e.preventDefault(); rogzit('later'); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); $('bBack').click(); }
  else if (e.key === '1') { $('ePrio').value = 'ALACSONY'; }
  else if (e.key === '2') { $('ePrio').value = 'KOZEPES'; }
  else if (e.key === '3') { $('ePrio').value = 'MAGAS'; }
});

/* ===================== kimenet ===================== */


/** A TolnAPP kulcsa: 8 jegyu hex, ahogy az AppSheet UNIQUEID() is adja.
    Elsosorban a CSV uuid oszlopabol; ha az hianyzik (regi export), a fajlnev
    utolso tagjabol, vegso esetben generalt ertekbol. */
function azonosito(it) {
  const hex8 = v => /^[0-9a-f]{8}$/i.test(v || '');
  if (hex8(it.uuid)) return it.uuid.toLowerCase();
  const utolso = (it.fajlnev || '').split('_').pop().split('.')[0];
  if (hex8(utolso)) return utolso.toLowerCase();
  let s = '';
  while (s.length < 8) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

const out = { hibak: [], megfigyelesek: [], reszletek: [], fotok: [],
  keszre: [], files: [], moves: [], skips: [], torles: [] };

/* Véletlen 8 jegyű hexa azonosító, ugyanabban a formában, amit az AppSheet
   használ — így a kézzel beillesztett és a bot által készített sorok
   azonosítói nem különböznek ránézésre sem. */
/** Szám vagy semmi: az üres és a hibás érték egyformán null. */
function szam(v) {
  if (v === null || v === undefined || v === '') return null;
  const x = parseFloat(v);
  return isFinite(x) && x > 0 ? Math.round(x) : null;
}

function ujId() {
  let s = '';
  while (s.length < 8) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

function kesz() {
  out.hibak = []; out.megfigyelesek = []; out.reszletek = [];
  out.fotok = []; out.keszre = []; out.files = []; out.moves = [];
  out.skips = []; out.torles = [];
  const keptek = S.items.filter(it => it.dontes === 'new' || it.dontes === 'exist');
  const nap = keptek.length ? fmtDate(new Date(keptek[0].ido)) : fmtDate(new Date());
  const mappaNev = nap + '_' + S.mono + '_Hibafelvétel';
  const mappa = 'Fotok_Images/' + mappaNev;
  for (const it of S.items) {
    if (it.dontes === 'skip' && it.fileId) {
      out.skips.push({ file_id: it.fileId, sor: it.sor, allapot: 'elvetve' });
    }
    if (it.dontes === 'torles' && it.fileId) {
      out.torles.push({ file_id: it.fileId, sor: it.sor, fajlnev: it.fajlnev });
    }
  }

  for (const it of keptek) {
    const d = new Date(it.ido);
    const dt = fmtDt(d);
    const fotoId = azonosito(it);
    /* Az ellenőrzés módban készült javítási fotó egy MÁR LÉTEZŐ hibához
       tartozik: az app küldi az azonosítóját. Ilyenkor nem nyitunk új
       hibát, és a fotó készre jelentés típusú lesz. */
    const keszre = !!it.hiba_id;
    const hibaId = keszre ? it.hiba_id : (it.dontes === 'exist' ? it.hibaId : fotoId);
    const gps = it.lat + ', ' + it.lon;
    const ujNev = fotoId + '.Fajl.' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + '.jpg';

    /* Megfigyelés minden megtartott tételhez. Erre azért van szükség, mert az
       AppSheet botjai nem futnak le arra, amit közvetlenül a lapra írunk —
       tehát a megfigyelést, amit a HIBAFELVETEL fotótípus egyébként
       létrehozna, nekünk kell megírni. Ugyanez adja a kulcsot a
       BurkolatMegfigyelesReszletek sorhoz. */
    const megfId = keszre ? '' : ujId();
    if (!keszre) out.megfigyelesek.push({
      Megfigyeles_ID: megfId, Hiba_ID: hibaId, DatumIdo: dt,
      Felmero_ID: userId(it), Megjegyzes: it.leiras, GPS: gps,
      Forras: 'HIBAFELVETEL', LetrehozasIdeje: dt,
    });

    /* Részletek csak akkor, ha tényleg van mit beírni: üres sor a lapon
       csak zajt jelentene. A terület a hosszból és szélességből számolódik. */
    const h = szam(it.katyu_hossz_cm), w = szam(it.katyu_szelesseg_cm),
          m = szam(it.katyu_melyseg_cm);
    if (!keszre && (h !== null || w !== null || m !== null || it.megjegyzes)) {
      out.reszletek.push({
        Megfigyeles_ID: megfId,
        KatyuHossz_cm: h === null ? '' : h,
        KatyuSzelesseg_cm: w === null ? '' : w,
        KatyuMelyseg_cm: m === null ? '' : m,
        KatyuTerulet_m2: (h !== null && w !== null)
          ? Math.round(h * w / 10000 * 100) / 100 : '',
        Megjegyzes: it.megjegyzes || '',
      });
    }

    if (keszre) {
      /* A hiba sorát nem lehet vágólappal módosítani, csak hozzáfűzni — ezért
         ez a lista a hídon megy át, külön jóváhagyással. */
      out.keszre.push({
        hiba_id: hibaId, felhasznalo: userId(it), ido: dt,
        megjegyzes: it.megjegyzes || '',
      });
    }

    if (it.dontes === 'new' && !keszre) {
      const lezart = it.statusz === 'LEZART';
      const tipus = it.tipus || 'BUR_KATYU';
      out.hibak.push({
        Hiba_ID: hibaId, HibaSzamVegleges: 'FALSE',
        Temakor_ID: 'BUR', ElemTipus_ID: LANE_ELEM[it.sav] || '', HibaTipus_ID: tipus,
        Ut_ID: it.ut, OldalKod: it.oldal,
        KezdoSzelveny_m: it.sz, Hossz_m: 0,
        KeresztmetszetiHely_ID: it.sav || '',
        GPS_Kezdo: gps,
        Auto_Ut_ID: it.ut, Auto_OldalKod: it.oldal, Auto_Szelveny_m: it.sz,
        GeometriaTipus_ID: TIPUS_GEOM[tipus] || 'PONT',
        Prioritas_ID: lezart ? '' : it.prio,
        KezelesiMod_ID: lezart ? '' : PRIO_KEZ[it.prio],
        /* A telefon belső jelzése 'LEZART', de a táblába a rendszer saját
           értékkészlete kerül — a kettőt nem keverjük össze. */
        Statusz_ID: lezart ? KESZ_STATUSZ : 'NYITOTT',
        Leiras: it.leiras,
        Megjegyzes: it.megjegyzes || '',
        AktualisMegfigyeles_ID: megfId,
        Rogzitette: userId(it), RogzitesIdeje: dt, TorlesreJelolve: 'FALSE',
        Keszrejelento: lezart ? userId(it) : '',
        KeszrejelentesIdeje: lezart ? dt : '',
      });
    }
    out.fotok.push({
      Foto_ID: fotoId, Hiba_ID: hibaId, Megfigyeles_ID: megfId,
      FotoTipus_ID: keszre ? KESZ_FOTOTIPUS : 'HIBAFELVETEL',
      DatumIdo: dt, Felhasznalo_ID: userId(it), GPS: gps,
      Fajl: mappa + '/' + ujNev,
      Megjegyzes: it.leiras, LetrehozasIdeje: dt,
      Auto_ReferenciaSzelveny_ID: refSzelvenyId(it.ut, it.oldal, it.sz),
      Auto_Ut_ID: it.ut, Auto_OldalKod: it.oldal, Auto_Szelveny_m: it.sz,
      Ut_ID: it.ut, OldalKod: it.oldal, Szelveny_m: it.sz,
    });
    const f = S.photos.get(it.fajlnev);
    if (f) out.files.push({ blob: f, nev: ujNev });
    if (it.fileId) out.moves.push({ file_id: it.fileId, sor: it.sor, cel_mappa: mappaNev, cel_nev: ujNev });
  }

  $('cRev').classList.add('hide');
  $('cOut').classList.remove('hide');
  /* A műveleti gombok minden csoportnál induljanak újra. Egy sikeres
     áthelyezés vagy törlés után eddig letiltva maradtak, mert csak hiba
     esetén engedélyeztük őket újra — és így a második feltöltő anyagán
     használhatatlanok voltak. */
  const sorDb = out.hibak.length + out.megfigyelesek.length +
    out.reszletek.length + out.fotok.length;
  $('cIras').classList.toggle('hide', !sorDb || !S.driveMod);
  $('iSorDb').textContent = sorDb;
  $('iAllapot').textContent = '';
  $('bIr').disabled = true;
  irasListaRajzol([]);
  for (const id of ['bMove', 'bTorles', 'bKeszProba', 'bDl', 'bIrProba']) {
    const e = $(id);
    if (e) e.disabled = false;
  }
  /* A feliratot is vissza: az "Áthelyezve ✓" az előző csoportra szólt.
     A darabszám a saját elemében marad, azt lentebb töltjük ki. */
  $('bMove').innerHTML = 'Áthelyezés most (<span id="mvCnt">0</span> kép)';
  $('mvStat').textContent = '';
  const uj = out.hibak.length, kapcs = out.fotok.length - uj;
  const elvetve = S.items.filter(it => it.dontes === 'skip').length;
  const kesobb = S.items.filter(it => it.dontes === 'later').length;
  $('torlesCnt').textContent = out.torles.length;
  $('bTorles').classList.toggle('hide', !out.torles.length);
  $('outSum').textContent = uj + ' új hiba, ' + kapcs + ' meglévőhöz kapcsolva, ' +
    elvetve + ' elvetve' + (out.torles.length ? ', ' + out.torles.length + ' törlésre jelölve' : '') +
    (kesobb ? ', ' + kesobb + ' későbbre hagyva' : '');
  const nincsId = [...new Set(keptek.filter(it => !userId(it)).map(it => it.mono))];
  if (nincsId.length) {
    $('outSum').insertAdjacentHTML('afterend',
      '<p class="note" style="color:var(--warn)">Ezekhez a monogramokhoz nincs Felhasznalo_ID, ' +
      'ezért a Rögzítette oszlop üresen marad: <b>' + nincsId.join(', ') + '</b>. ' +
      'Vedd fel őket a rögzítők mezőbe és töltsd be újra.</p>');
  }
  $('outFolder').textContent = mappa;
  $('outFolder2').textContent = mappa;
  $('mvCnt').textContent = out.moves.length;
  $('outDrive').classList.toggle('hide', !S.driveMod);
  $('outKezi').classList.toggle('hide', S.driveMod);
  $('nHibak').textContent = out.hibak.length;
  $('nMegf').textContent = out.megfigyelesek.length;
  $('nReszl').textContent = out.reszletek.length;
  $('nFotok').textContent = out.fotok.length;
  $('cReszl').classList.toggle('hide', !out.reszletek.length);
  $('cKeszre').classList.toggle('hide', !out.keszre.length);
  $('kCnt').textContent = out.keszre.length;
  $('kAllapot').textContent = '';
  $('bKeszIr').disabled = true;
  keszListaRajzol(out.keszre.map(k => ({ hiba_id: k.hiba_id, allapot: 'még nem ellenőrizve' })));
  $('dlCnt').textContent = out.files.length;
  $('tHibak').value = tsv(HIBAK_COLS, out.hibak);
  $('tMegf').value = tsv(MEGF_COLS, out.megfigyelesek);
  $('tReszl').value = tsv(RESZL_COLS, out.reszletek);
  $('tFotok').value = tsv(FOTOK_COLS, out.fotok);
}

/* ===================== közvetlen beírás =====================
   A vágólapos út megmarad, mert ez a híd nélkül is működik — de ha a híd
   megy, ez négy lapra, egy lépésben, elcsúszás nélkül ír. A sorokat a
   tsv()-vel megegyező sorrendben, tömbként küldjük, és a fejlécet is elküldjük
   ellenőrzésre: ha a táblán változott egy oszlop, inkább ne írjon semmit. */

function sorokTomb(cols, objs) {
  return objs.map(o => cols.map(c => {
    const v = o[c];
    return v === undefined || v === null ? '' : v;
  }));
}

function irasCsomagok() {
  const cs = [];
  if (out.hibak.length) cs.push({ lap: 'Hibak', fejlec: HIBAK_COLS, sorok: sorokTomb(HIBAK_COLS, out.hibak) });
  if (out.megfigyelesek.length) cs.push({ lap: 'HibaMegfigyelesek', fejlec: MEGF_COLS, sorok: sorokTomb(MEGF_COLS, out.megfigyelesek) });
  if (out.reszletek.length) cs.push({ lap: 'BurkolatMegfigyelesReszletek', fejlec: RESZL_COLS, sorok: sorokTomb(RESZL_COLS, out.reszletek) });
  if (out.fotok.length) cs.push({ lap: 'Fotok', fejlec: FOTOK_COLS, sorok: sorokTomb(FOTOK_COLS, out.fotok) });
  return cs;
}

function irasListaRajzol(eredmeny) {
  const el = $('iLista');
  el.innerHTML = '';
  for (const e of eredmeny) {
    const d = document.createElement('div');
    if (e.hiba) {
      d.innerHTML = '<code>' + e.lap + '</code><span class="baj">' + e.hiba + '</span>';
    } else {
      d.innerHTML = '<code>' + e.lap + '</code>' +
        '<span class="jo">' + e.beirando + ' sor a ' + e.elso_ures_sor + '. sorba</span>' +
        (e.mar_bent ? '<span class="baj">' + e.mar_bent.length + ' már bent</span>' : '');
    }
    el.appendChild(d);
  }
}

async function iras(proba) {
  const cs = irasCsomagok();
  if (!cs.length) return;
  const gomb = proba ? $('bIrProba') : $('bIr');
  gomb.disabled = true;
  $('iAllapot').textContent = proba ? 'Ellenőrzés…' : 'Beírás…';
  try {
    const j = await hid('sorokIr', { csomagok: cs, proba: proba }, 90000);
    irasListaRajzol(j.eredmeny || []);
    if (j.ok === false) {
      /* Fejléceltérés: ez nem apró hiba, ezért nem engedünk írni, és
         megmondjuk, mi a következő lépés. */
      $('iAllapot').innerHTML = '<b style="color:var(--bad)">' + j.hiba + '</b> — ' +
        'a táblában megváltozott egy oszlop. A beírás nem indítható; ' +
        'használd a vágólapos blokkokat, és szólj, hogy a kódot hozzáigazítsam.';
      $('bIr').disabled = true;
      return;
    }
    const ossz = (j.eredmeny || []).reduce((a, e) => a + (e.beirando || 0), 0);
    if (proba) {
      $('iAllapot').textContent = ossz
        ? ossz + ' sor írható be. Nézd át a listát, és ha rendben, indítsd.'
        : 'Nincs beírandó sor — minden azonosító már bent van a táblákban.';
      $('bIr').disabled = !ossz;
    } else {
      $('iAllapot').textContent = ossz + ' sor beírva. A TolnAPP-ban már látszódnia kell.';
      $('bIr').disabled = true;
      $('bIrProba').disabled = false;
    }
  } catch (e) {
    $('iAllapot').textContent = 'Nem sikerült: ' + e.message;
    gomb.disabled = false;
  }
}

$('bIrProba').onclick = () => iras(true);
$('bIr').onclick = () => iras(false);

/* A készre jelentés két lépésben: előbb proba módban megkérdezzük a hidat,
   mit módosítana, és csak ha a felhasználó látta, akkor írunk. Ez az egyetlen
   művelet, ami létező sorhoz nyúl, ezért nem megy egy kattintásra. */
function keszListaRajzol(eredmeny) {
  const el = $('kLista');
  el.innerHTML = '';
  for (const e of eredmeny) {
    const d = document.createElement('div');
    const jo = e.allapot === 'módosítandó' || e.allapot === 'módosítva';
    d.innerHTML = '<code>' + e.hiba_id + '</code>' +
      '<span class="' + (jo ? 'jo' : 'baj') + '">' + e.allapot + '</span>' +
      (e.regi ? '<span style="color:var(--dim)">' + e.regi +
        (e.uj ? ' → ' + e.uj : '') + '</span>' : '');
    el.appendChild(d);
  }
}

async function keszre(proba) {
  if (!out.keszre.length) return;
  const gomb = proba ? $('bKeszProba') : $('bKeszIr');
  gomb.disabled = true;
  $('kAllapot').textContent = proba ? 'Ellenőrzés…' : 'Írás…';
  try {
    const j = await hid('hibaKeszre', { tetelek: out.keszre, proba: proba });
    const er = j.eredmeny || [];
    keszListaRajzol(er);
    const jok = er.filter(e => e.allapot === 'módosítandó' || e.allapot === 'módosítva').length;
    if (proba) {
      $('kAllapot').textContent = jok
        ? jok + ' hiba módosítható. Nézd át a listát, és ha rendben, írd be.'
        : 'Egyik hiba sem módosítható — a lista megmondja, miért. Írás nem indítható.';
      $('bKeszIr').disabled = !jok;
    } else {
      $('kAllapot').textContent = jok + ' hiba készre jelentve. ' +
        (er.length - jok ? (er.length - jok) + ' kimaradt, lásd a listát.' : '');
      $('bKeszIr').disabled = true;
    }
  } catch (e) {
    $('kAllapot').textContent = 'Nem sikerült: ' + e.message;
  } finally {
    if (proba) gomb.disabled = false;
  }
}

$('bKeszProba').onclick = () => keszre(true);
$('bKeszIr').onclick = () => keszre(false);

for (const b of document.querySelectorAll('[data-copy]')) {
  b.onclick = () => {
    const t = $(b.dataset.copy);
    t.select();
    navigator.clipboard.writeText(t.value)
      .then(() => { b.textContent = 'Másolva ✓'; setTimeout(() => b.textContent = 'Másolás vágólapra', 1600); })
      .catch(() => { document.execCommand('copy'); });
  };
}

$('bDl').onclick = async () => {
  for (const f of out.files) {
    const u = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = u; a.download = f.nev;
    document.body.appendChild(a); a.click(); a.remove();
    await new Promise(r => setTimeout(r, 420));
    setTimeout(() => URL.revokeObjectURL(u), 30000);
  }
};

$('bMove').onclick = async () => {
  const tetelek = out.moves.concat(out.skips);
  if (!tetelek.length) { $('mvStat').textContent = 'Nincs áthelyezendő kép.'; return; }
  $('bMove').disabled = true;
  $('mvStat').textContent = 'Áthelyezés folyamatban…';
  try {
    const j = await hid('veglegesit', { tetelek });
    const jo = j.eredmeny.filter(r => r.ok).length;
    const rossz = j.eredmeny.filter(r => !r.ok);
    $('mvStat').innerHTML = jo + ' tétel rendben.' +
      (rossz.length ? ' <span style="color:var(--bad)">' + rossz.length + ' sikertelen: ' +
        rossz.map(r => r.hiba).join('; ') + '</span>'
        : ' A képek a helyükön vannak, mehet a sorok beillesztése.');
    if (!rossz.length) $('bMove').textContent = 'Áthelyezve ✓';
  } catch (e) {
    $('mvStat').textContent = 'Nem sikerült: ' + (e.message || e);
    $('bMove').disabled = false;
  }
};

$('bAgain').onclick = () => {
  /* Ha több csoport van, nem kell újratölteni: visszamegyünk a listára, és a
     következő feltöltő anyagát ugyanabból a betöltésből nézzük át. */
  if (S.mind.length && csoportok(S.mind).length > 1) {
    $('cOut').classList.add('hide');
    $('cRev').classList.add('hide');
    $('cLoad').classList.remove('hide');
    csoportRajzol();
    return;
  }
  location.reload();
};

})();
