/* M6 Terepi rögzítő — pozíció- és adatlogika */
'use strict';

/* ===================== szelvényadat dekódolás ===================== */

const LINES = [];           // {ut, pk, n, s[], la[], lo[], minLa,maxLa,minLo,maxLo}
let UTNEV = {}, OLDALNEV = {};

function decodeData(D) {
  UTNEV = D.utnev || {};
  OLDALNEV = D.oldal || {};
  for (const L of D.lines) {
    const n = L.n;
    const s = new Int32Array(n), la = new Float64Array(n), lo = new Float64Array(n);
    s[0] = L.s0; la[0] = L.la0 / 1e6; lo[0] = L.lo0 / 1e6;
    let ps = L.s0, pla = L.la0, plo = L.lo0;
    for (let i = 1; i < n; i++) {
      ps += L.ds[i - 1]; pla += L.dla[i - 1]; plo += L.dlo[i - 1];
      s[i] = ps; la[i] = pla / 1e6; lo[i] = plo / 1e6;
    }
    let minLa = Infinity, maxLa = -Infinity, minLo = Infinity, maxLo = -Infinity;
    for (let i = 0; i < n; i++) {
      if (la[i] < minLa) minLa = la[i];
      if (la[i] > maxLa) maxLa = la[i];
      if (lo[i] < minLo) minLo = lo[i];
      if (lo[i] > maxLo) maxLo = lo[i];
    }
    LINES.push({ ut: L.ut, pk: L.pk, n, s, la, lo, minLa, maxLa, minLo, maxLo });
  }
}

/* ===================== geometria ===================== */

const R_EARTH = 6371000;
const D2R = Math.PI / 180;

/** Lokális sík vetítés: méter/fok a megadott szélességen. */
function mPerDeg(lat) {
  return { x: R_EARTH * D2R * Math.cos(lat * D2R), y: R_EARTH * D2R };
}

function haversine(aLat, aLon, bLat, bLon) {
  const dLat = (bLat - aLat) * D2R, dLon = (bLon - aLon) * D2R;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(aLat * D2R) * Math.cos(bLat * D2R) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}

/** Irányszög (fok, 0=észak) A-ból B-be. */
function bearing(aLat, aLon, bLat, bLon) {
  const dl = (bLon - aLon) * D2R;
  const y = Math.sin(dl) * Math.cos(bLat * D2R);
  const x = Math.cos(aLat * D2R) * Math.sin(bLat * D2R) -
    Math.sin(aLat * D2R) * Math.cos(bLat * D2R) * Math.cos(dl);
  return (Math.atan2(y, x) / D2R + 360) % 360;
}

/** Két irányszög eltérése, 0..180. */
function angDiff(a, b) {
  return Math.abs(((a - b + 180) % 360 + 360) % 360 - 180);
}

/**
 * Merőleges vetítés egy vonalra. Visszaadja a legjobb találatot:
 * { dist, szelveny, idx, tengely }  — tengely = a szelvénynövekedés iránya ott.
 * Azért vetítünk, hogy a szelvény folytonos legyen, ne a 25 méteres rácsra kerekített.
 */
function projectToLine(L, lat, lon) {
  // durva kiszűrés: ha a befoglaló téglalaptól messze vagyunk, kihagyjuk
  const pad = 0.02; // ~2 km
  if (lat < L.minLa - pad || lat > L.maxLa + pad || lon < L.minLo - pad || lon > L.maxLo + pad) return null;

  const m = mPerDeg(lat);
  const px = lon * m.x, py = lat * m.y;

  // legközelebbi csúcs
  let bi = 0, bd = Infinity;
  for (let i = 0; i < L.n; i++) {
    const dx = L.lo[i] * m.x - px, dy = L.la[i] * m.y - py;
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; bi = i; }
  }

  // a két szomszédos szakaszra vetítünk
  let best = null;
  for (const [i, j] of [[bi - 1, bi], [bi, bi + 1]]) {
    if (i < 0 || j >= L.n) continue;
    const ax = L.lo[i] * m.x, ay = L.la[i] * m.y;
    const bx = L.lo[j] * m.x, by = L.la[j] * m.y;
    const vx = bx - ax, vy = by - ay;
    const len2 = vx * vx + vy * vy;
    if (len2 === 0) continue;
    let t = ((px - ax) * vx + (py - ay) * vy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * vx, cy = ay + t * vy;
    const d = Math.hypot(px - cx, py - cy);
    if (!best || d < best.dist) {
      best = {
        dist: d,
        szelveny: Math.round(L.s[i] + t * (L.s[j] - L.s[i])),
        idx: i,
        tengely: bearing(L.la[i], L.lo[i], L.la[j], L.lo[j]),
      };
    }
  }
  if (!best) {
    best = { dist: Math.sqrt(bd), szelveny: L.s[bi], idx: bi, tengely: null };
  }
  return best;
}

/* ===================== pozícióállapot ===================== */

const Pos = {
  lat: null, lon: null, acc: null, heading: null, speed: null, ts: null,
  gpsJo: false, gpsHasznos: false,
  ut: null, pk: null, szelveny: null, tavolsag: null,
  pkForras: 'auto',       // 'auto' | 'kezi'
  utForras: 'auto',
  utJeloltek: [],         // [{ut, nev, tavolsag}] — a közeli utak felkínáláshoz
  utFigyelmeztet: false,  // kézi út, de távol vagyunk tőle vagy más van közelebb
  pkLock: null,           // kézi pálya
  utLock: null,           // kézi út
  _pkStabil: null, _pkOta: 0,
  _elozo: null,           // {lat,lon,ts} a menetirány számításához
  _irany: null, _iranyTs: 0, _utolsoFixTs: 0,
};

const HISZTEREZIS_MS = 4000;
const MOZGAS_MIN_M = 15;      // ennyit kell menni, hogy az irány értelmes legyen
const ALL_SEBESSEG = 1.0;     // m/s alatt állónak tekintjük
const ELOZO_MAX_MS = 60000;   // ennél régebbi fixből nem vezetünk le irányt
const IRANY_MAX_MS = 300000;  // ennyi után az utolsó irány sem megbízható
const UT_AJANLAS_M = 250;     // ezen belül kínálunk fel másik utat választásra
const UT_FIGYELMEZTET_M = 50; // a kézzel választott úttól ennyire már jelzünk
const UT_ELENGED_M = 150;     // ennél távolabb a kézi választást elengedjük

/* Pontossági kapu. Eddig nem volt, és ez hiba volt: egy ±2000 méteres,
   hálózatból becsült helyzetből az app ugyanúgy kiszámolta az utat és a
   szelvényt, mint egy ±5 méteresből — magabiztosan, és rosszul. Egy ilyen
   mérés az M6-on bármelyik szomszédos utat eltalálja.

   A két pálya 11,7 méterre van egymástól, a szelvények 25 méterenként
   követik egymást. Ebből adódik a határ: 30 méter körül a szelvény még
   egy-két osztásnyit téved, 80 fölött már az út sem biztos. */
const GPS_JO_M = 30;        // eddig a szelvény is használható
const GPS_HASZNOS_M = 80;   // eddig az út még elfogadható, de jelezzük

/**
 * Új GPS-fix feldolgozása. Ez a függvény dönti el az utat, a pályát és a szelvényt.
 */
function updatePosition(fix) {
  const lat = fix.coords.latitude, lon = fix.coords.longitude;
  const now = fix.timestamp || Date.now();

  Pos.lat = lat; Pos.lon = lon;
  Pos.acc = fix.coords.accuracy;
  Pos.gpsJo = (Pos.acc !== null && Pos.acc <= GPS_JO_M);
  Pos.gpsHasznos = (Pos.acc !== null && Pos.acc <= GPS_HASZNOS_M);
  Pos.speed = (typeof fix.coords.speed === 'number' && !isNaN(fix.coords.speed)) ? fix.coords.speed : null;
  Pos.ts = now;

  /* --- menetirány: elsősorban a GPS saját heading értéke, különben két fixből.
     Elavult előzményből SOHA nem vezetünk le irányt: ha az app állt egy órát,
     a régi pont és a mostani közti "irány" értelmetlen, és magabiztosan rossz
     pályát eredményezne. Inkább legyen bizonytalan, mint tévesen biztos. --- */
  let irany = null;
  if (typeof fix.coords.heading === 'number' && !isNaN(fix.coords.heading) &&
      Pos.speed !== null && Pos.speed > ALL_SEBESSEG) {
    irany = fix.coords.heading;
  } else if (Pos._elozo && (now - Pos._elozo.ts) <= ELOZO_MAX_MS) {
    const d = haversine(Pos._elozo.lat, Pos._elozo.lon, lat, lon);
    if (d >= MOZGAS_MIN_M) {
      irany = bearing(Pos._elozo.lat, Pos._elozo.lon, lat, lon);
    }
  }
  if (irany !== null) {
    Pos._irany = irany;
    Pos._iranyTs = now;
    Pos._elozo = { lat, lon, ts: now };
  } else if (!Pos._elozo || (now - Pos._elozo.ts) > ELOZO_MAX_MS ||
             haversine(Pos._elozo.lat, Pos._elozo.lon, lat, lon) >= MOZGAS_MIN_M) {
    Pos._elozo = { lat, lon, ts: now };
  }
  // az irány is elévül, ha régóta nem frissült
  if (Pos._irany !== null && (now - Pos._iranyTs) > IRANY_MAX_MS) {
    Pos._irany = null;
    Pos._pkStabil = null;
  }
  const regiFix = !Pos._utolsoFixTs || (now - Pos._utolsoFixTs) > ELOZO_MAX_MS;
  Pos._utolsoFixTs = now;

  /* --- A kapu. Használhatatlan mérésből nem vezetünk le helyet: inkább ne
     legyen adat, mint legyen rossz. A kézi útválasztás viszont megmarad —
     az a felhasználó tudása, nem a GPS-é. --- */
  if (!Pos.gpsHasznos) {
    Pos.ut = Pos.utLock || null;
    Pos.pk = Pos.pkLock !== null ? Pos.pkLock : null;
    Pos.szelveny = null;
    Pos.tavolsag = null;
    Pos.utJeloltek = [];
    Pos.utFigyelmeztet = false;
    Pos.utForras = Pos.utLock ? 'kezi' : 'auto';
    Pos.pkForras = Pos.pkLock !== null ? 'kezi' : 'auto';
    return;
  }

  /* --- jelöltek MINDEN vonalra, a kézi választástól függetlenül: tudnunk kell,
     van-e közelebb másik út, különben nem tudunk figyelmeztetni --- */
  const cands = [];
  for (const L of LINES) {
    const p = projectToLine(L, lat, lon);
    if (p) cands.push({ L, p });
  }
  if (!cands.length) {
    Pos.ut = null; Pos.pk = null; Pos.szelveny = null; Pos.tavolsag = null;
    Pos.utJeloltek = [];
    return;
  }
  cands.sort((a, b) => a.p.dist - b.p.dist);

  /* utanként a legközelebbi találat, távolság szerint — ebből lesz a felkínált lista */
  const utTav = new Map();
  for (const c of cands) {
    if (!utTav.has(c.L.ut) || c.p.dist < utTav.get(c.L.ut)) utTav.set(c.L.ut, c.p.dist);
  }
  Pos.utJeloltek = [...utTav.entries()]
    .filter(([, d]) => d <= UT_AJANLAS_M)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 3)
    .map(([ut, d]) => ({ ut, nev: UTNEV[ut] || ut, tavolsag: d }));

  /* --- út választása --- */
  let ut;
  Pos.utFigyelmeztet = false;

  if (Pos.utLock) {
    const zarTav = utTav.has(Pos.utLock) ? utTav.get(Pos.utLock) : Infinity;
    if (zarTav > UT_ELENGED_M) {
      // messze kerültünk a kézzel választott úttól: visszaadjuk az automatikának
      Pos.utLock = null;
    } else {
      ut = Pos.utLock;
      // figyelmeztetés, ha már távol vagyunk tőle, vagy ha másik út közelebb van
      Pos.utFigyelmeztet = zarTav > UT_FIGYELMEZTET_M ||
        (Pos.utJeloltek.length > 0 && Pos.utJeloltek[0].ut !== Pos.utLock);
    }
  }

  if (!ut) {
    ut = cands[0].L.ut;
    if (Pos.ut) {
      const regi = utTav.has(Pos.ut) ? utTav.get(Pos.ut) : Infinity;
      // csak akkor váltunk magától, ha az új legalább 30 méterrel közelebb van
      if (regi < utTav.get(ut) + 30) ut = Pos.ut;
    }
  }

  Pos.ut = ut;
  Pos.utForras = Pos.utLock ? 'kezi' : 'auto';

  const utCands = cands.filter(c => c.L.ut === Pos.ut);
  const byPk = {};
  for (const c of utCands) byPk[c.L.pk] = c;

  /* --- pálya --- */
  let pk = null, forras = 'auto';

  if (Pos.pkLock !== null && byPk[Pos.pkLock]) {
    pk = Pos.pkLock; forras = 'kezi';
  } else if (byPk[0] && Object.keys(byPk).length === 1) {
    pk = 0;                                   // osztatlan út, nincs mit eldönteni
  } else if (Pos._irany !== null) {
    /* Menetirány alapján: a jobb pálya (1) a növekvő szelvény iránya.
       Ez a NAP/Magyar Közút adatmodell definíciója, nem feltételezés. */
    const ref = byPk[1] || byPk[2] || utCands[0];
    if (ref && ref.p.tengely !== null) {
      const javaslat = angDiff(Pos._irany, ref.p.tengely) < 90 ? 1 : 2;
      // hiszterézis: csak tartósan konzisztens jel vált
      if (Pos._pkStabil === javaslat) {
        if (now - Pos._pkOta >= HISZTEREZIS_MS || Pos.pk === null) pk = javaslat;
        else pk = (Pos.pk !== null ? Pos.pk : javaslat);
      } else {
        Pos._pkStabil = javaslat; Pos._pkOta = now;
        pk = (Pos.pk !== null ? Pos.pk : javaslat);
      }
    }
  }
  if (pk === null || !byPk[pk]) {
    /* Nincs használható irány. Ha csak megálltunk fotózni (friss fixek), az előző
       pálya a jó tipp. Ha viszont hosszú szünet után jött az első fix, az előző
       érték elavult — ilyenkor a legközelebbi vonal a tisztességesebb tipp.
       Mindkét eset gyenge jel, ezért a felület figyelmeztet rá. */
    if (!regiFix && Pos.pk !== null && byPk[Pos.pk]) pk = Pos.pk;
    else pk = utCands[0].L.pk;
  }

  Pos.pk = pk;
  Pos.pkForras = forras;
  const chosen = byPk[pk] || utCands[0];
  Pos.szelveny = chosen.p.szelveny;
  Pos.tavolsag = chosen.p.dist;
}

/** Van-e megbízható menetirány alapú pályadöntés? */
function pkMegbizhato() {
  return Pos.pkLock !== null || Pos.pk === 0 ||
    (Pos._irany !== null && (Date.now() - Pos._iranyTs) <= IRANY_MAX_MS);
}

/** Kézi pályaváltás (a felhasználó koppintott). */
function pkValt() {
  const jelenlegi = Pos.pk;
  if (jelenlegi === 0) return;
  Pos.pkLock = (jelenlegi === 1) ? 2 : 1;
  Pos.pk = Pos.pkLock;
  Pos.pkForras = 'kezi';
}

function pkAuto() {
  Pos.pkLock = null;
  Pos.pkForras = 'auto';
}

/** Kézi útválasztás. Ragad, amíg el nem távolodunk tőle (UT_ELENGED_M). */
function utValaszt(ut) {
  Pos.utLock = ut || null;
  Pos.utForras = ut ? 'kezi' : 'auto';
  if (ut) { Pos.ut = ut; Pos.pkLock = null; }   // új úton a pálya újra automatikus
}

function utAuto() {
  Pos.utLock = null;
  Pos.utForras = 'auto';
}

/* ===================== formázás ===================== */

function szelvenyStr(m) {
  if (m === null || m === undefined) return '—';
  const km = Math.floor(m / 1000);
  const r = Math.abs(m % 1000);
  return km + '+' + String(r).padStart(3, '0');
}

function pkStr(pk) {
  if (pk === 0) return 'osztatlan';
  if (pk === 1) return 'jobb';
  if (pk === 2) return 'bal';
  return '—';
}

function utStr(ut) {
  return ut === null ? '—' : ut;
}

function ket(n) { return String(n).padStart(2, '0'); }

function idoStr(d) {
  return d.getFullYear() + '-' + ket(d.getMonth() + 1) + '-' + ket(d.getDate()) + ' ' +
    ket(d.getHours()) + ':' + ket(d.getMinutes()) + ':' + ket(d.getSeconds());
}

function idoFajl(d) {
  return String(d.getFullYear()) + ket(d.getMonth() + 1) + ket(d.getDate()) + '_' +
    ket(d.getHours()) + ket(d.getMinutes()) + ket(d.getSeconds());
}

window.TerepGeo = {
  decodeData, updatePosition, Pos, pkValt, pkAuto, pkMegbizhato, utValaszt, utAuto,
  GPS_JO_M, GPS_HASZNOS_M,
  szelvenyStr, pkStr, utStr, idoStr, idoFajl, haversine, LINES,
  get UTNEV() { return UTNEV; },
};
