/* Offline térkép a saját szelvényadatból.

   Szándékosan nem online csempékből dolgozik. Két okból: terepen a mobilnet
   kiszámíthatatlan, márpedig pont ott kell a térkép; és a szelvényadatban
   amúgy is ott van minden út geometriája, 164 vonal 16 415 pontjával. Így a
   térkép ugyanolyan megbízható, mint a helymeghatározás, és nem kell hozzá
   külső szolgáltatás, kulcs vagy adatforgalom.

   Amit mutat: a környék útvonalai, a hibák, és ahol van, a saját helyzet.
   Amit nem: domborzat, települések, utcanevek. Autópályán, szelvényhez
   kötött munkánál ezek nem segítenek — az út vonala és a szelvényszám igen. */
(function () {
  'use strict';

  const G = window.TerepGeo;

  /* Mercator-vetítés. Ekkora területen (néhány kilométer) a gömbi
     görbületnek nincs látható hatása, de a szélesség szerinti torzítást
     korrigálni kell, különben a kelet-nyugati irány összenyomódik. */
  function vetit(la, lo, kozepLa) {
    const mPerFokLa = 111320;
    const mPerFokLo = 111320 * Math.cos(kozepLa * Math.PI / 180);
    return { x: lo * mPerFokLo, y: -la * mPerFokLa };
  }

  /* Az útvonalak és a feliratok színe a témából jön, nem fix érték: sötét
     témán egy fix sötétszürke vonal elveszne a panel hátterén, világoson egy
     fix világos ugyanúgy. A hibák és a saját helyzet viszont fix színűek —
     azok jelentést hordoznak, és mindkét témán ugyanazt kell jelenteniük. */
  function temaSzin(nev, alap) {
    const v = getComputedStyle(document.body).getPropertyValue(nev).trim();
    return v || alap;
  }

  const SZINEK = {
    hiba: '#e5534b', hibaMonitoring: '#d99a2b', hibaValasztott: '#4c8dff',
    sajat: '#3fb950',
  };

  /**
   * @param cv      canvas elem
   * @param kozep   {lat, lon} a kép közepe
   * @param hibak   [{id, lat, lon, prio, kezeles}]
   * @param pos     {lat, lon, acc} vagy null
   * @param opt     {latoszogM, valasztottId, feliratok}
   */
  function rajzol(cv, kozep, hibak, pos, opt) {
    opt = opt || {};
    const latoszog = opt.latoszogM || 1200;      // a kép szélessége méterben
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const c = cv.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);

    const k = vetit(kozep.lat, kozep.lon, kozep.lat);
    const skala = w / latoszog;                   // képpont per méter
    const kep = (la, lo) => {
      const p = vetit(la, lo, kozep.lat);
      return { x: w / 2 + (p.x - k.x) * skala, y: h / 2 + (p.y - k.y) * skala };
    };

    /* Háttér: a panel színe, hogy a témához illeszkedjen. */
    c.fillStyle = temaSzin('--panel', '#1b1f26');
    c.fillRect(0, 0, w, h);
    const vonalSzin = temaSzin('--dim', '#9aa4b2');
    const feliratSzin = vonalSzin;

    /* Útvonalak. A látómezőn kívüli vonalakat a befoglaló téglalapjuk alapján
       kihagyjuk — enélkül 16 ezer pontot járnánk végig minden rajzoláskor. */
    const felFokLa = (latoszog / 2 / 111320) * 1.6;
    const felFokLo = felFokLa / Math.max(0.2, Math.cos(kozep.lat * Math.PI / 180));
    for (const L of G.LINES) {
      if (L.maxLa < kozep.lat - felFokLa || L.minLa > kozep.lat + felFokLa) continue;
      if (L.maxLo < kozep.lon - felFokLo || L.minLo > kozep.lon + felFokLo) continue;
      c.beginPath();
      let elso = true;
      for (let i = 0; i < L.n; i++) {
        const p = kep(L.la[i], L.lo[i]);
        if (elso) { c.moveTo(p.x, p.y); elso = false; } else c.lineTo(p.x, p.y);
      }
      const sajatUt = pos && G.Pos && L.ut === G.Pos.ut;
      c.globalAlpha = sajatUt ? 0.95 : 0.55;
      c.strokeStyle = vonalSzin;
      c.lineWidth = sajatUt ? 4 : 2.5;
      c.lineCap = 'round';
      c.stroke();
      c.globalAlpha = 1;
    }

    /* Hibák. A kiválasztott nagyobb és kék, hogy egy pillantásból meglegyen.
       A kirajzolt pontok helyét visszaadjuk, hogy a koppintást a hívó be
       tudja kötni — enélkül másodszor is ki kellene számolni ugyanazt, és a
       két számítás előbb-utóbb elcsúszna egymástól. */
    const pontok = [];
    for (const hb of hibak) {
      if (hb.lat === null || hb.lon === null) continue;
      const p = kep(hb.lat, hb.lon);
      if (p.x < -20 || p.x > w + 20 || p.y < -20 || p.y > h + 20) continue;
      const valasztott = opt.valasztottId && hb.id === opt.valasztottId;
      const r = valasztott ? 9 : 6;
      pontok.push({ id: hb.id, x: p.x, y: p.y, r: r });
      c.beginPath();
      c.arc(p.x, p.y, r, 0, Math.PI * 2);
      c.fillStyle = valasztott ? SZINEK.hibaValasztott
        : (hb.kezeles === 'MONITORING' ? SZINEK.hibaMonitoring : SZINEK.hiba);
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = 'rgba(0,0,0,.45)';
      c.stroke();
      if (valasztott) {
        c.beginPath();
        c.arc(p.x, p.y, r + 6, 0, Math.PI * 2);
        c.strokeStyle = SZINEK.hibaValasztott;
        c.lineWidth = 2;
        c.stroke();
      }
    }

    /* Saját helyzet, a pontosság körével — a kör mérete megmutatja, mennyire
       hihető a pont. */
    if (pos && pos.lat !== null) {
      const p = kep(pos.lat, pos.lon);
      if (pos.acc) {
        c.beginPath();
        c.arc(p.x, p.y, Math.max(3, pos.acc * skala), 0, Math.PI * 2);
        c.fillStyle = 'rgba(63,185,80,.14)';
        c.fill();
      }
      c.beginPath();
      c.arc(p.x, p.y, 6, 0, Math.PI * 2);
      c.fillStyle = SZINEK.sajat;
      c.fill();
      c.lineWidth = 2.5;
      c.strokeStyle = temaSzin('--panel', '#0b0d11');
      c.stroke();
    }

    /* Méretarány: szám nélkül a távolságok nem értelmezhetők — de a kicsi
       előnézeten elfedné a lényeget, ott inkább elhagyjuk. */
    if (opt.meretarany === false || w < 200 || h < 120) return pontok;
    const hosszM = latoszog < 600 ? 100 : (latoszog < 2500 ? 500 : 1000);
    const hosszPx = hosszM * skala;
    const x0 = 12, y0 = h - 14;
    c.strokeStyle = feliratSzin;
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(x0, y0); c.lineTo(x0 + hosszPx, y0);
    c.moveTo(x0, y0 - 4); c.lineTo(x0, y0 + 4);
    c.moveTo(x0 + hosszPx, y0 - 4); c.lineTo(x0 + hosszPx, y0 + 4);
    c.stroke();
    c.fillStyle = feliratSzin;
    c.font = '11px system-ui,sans-serif';
    c.textAlign = 'left';
    c.fillText(hosszM < 1000 ? hosszM + ' m' : '1 km', x0, y0 - 8);
    return pontok;
  }

  /** A koppintáshoz legközelebbi hiba, ha van elég közel. */
  function talalat(pontok, x, y, turesPx) {
    let legjobb = null, legkozelebb = (turesPx || 22) ** 2;
    for (const p of pontok || []) {
      const d = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (d <= legkozelebb) { legkozelebb = d; legjobb = p; }
    }
    return legjobb;
  }

  window.Terkep = { rajzol, talalat };
})();
