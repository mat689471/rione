// Rione (ex Missioni) v3 — fase 1: mappa open-world neon (MapLibre + OpenFreeMap), posti veri, missioni nei posti, crediti.
import {buildStyle, ATTRIBUTION} from './style.js';
import {P, ic, HEART, HEART_D, hearts, COIN, cr} from './icons.js';
import {makeSFX} from './sfx.js';
import {pack, unpack} from './codec.js';
import * as MP from './mp.js';
import {viewHere, hereChip, startHerePoll, stopHerePoll, refreshHere} from './live.js';
import {listVenues} from './rest.js';
import {S, save, subscribe, getBackend, lvl, heartsWallet as wallet, byId, uid, resetAll} from './store.js';
import {CATS, SPONSOR_COLOR, PLACE_LAYERS, addPlaceIcons, addPlaceLayers, setPlaceLabels, placeFromFeature, setSponsored,
  fetchOverpass, mergeOverpass, overpassFeatures, overpassReady, catOf, makePlaceMission, suggest, distM} from './places.js';

/* ================= UTILITÀ ================= */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const str = (v, n) => typeof v === 'string' ? v.trim().slice(0, n) : '';
const initial = s => (Array.from(String(s || '?').trim())[0] || '?').toUpperCase();
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isDesk = () => matchMedia('(min-width:860px)').matches;
const fmtDate = t => t ? new Date(t).toLocaleString('it-IT', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
const fmtDist = m => m < 995 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
const validLL = (a, b) => Number.isFinite(+a) && Number.isFinite(+b) && Math.abs(+a) <= 90 && Math.abs(+b) <= 180 && a !== null && b !== null && a !== '' && b !== '';
const validImg = s => typeof s === 'string' && s.length < 400000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const clampR = r => Math.max(1, Math.min(3, Math.round(+r) || 1));
const TYPES = [['spesa', 'Spesa'], ['regalo', 'Regalo'], ['cibo', 'Cibo'], ['vestiti', 'Vestiti'], ['casa', 'Casa'], ['auto', 'Auto'], ['soldi', 'Soldi'], ['amore', 'Affetto']];
const TYPE_KEYS = TYPES.map(t => t[0]);
const TYPE_LABEL = Object.fromEntries(TYPES);
const PHR = ['', 'lo apprezzerà', 'apprezzerà molto', 'ti adorerà'];
const CAT_TYPE = {ristorante: 'cibo', caffe: 'cibo', bar: 'cibo', negozio: 'spesa', palestra: 'amore', parco: 'amore', monumento: 'regalo'};
const ARRIVE_M = 50;                 // raggio per completare una missione nel posto
const DEFAULT_CENTER = [10.14, 44.035]; // Massa / Versilia
const XP_PER_HEART = 20, CR_PER_HEART = 25;

const SFX = makeSFX(() => S.settings.sound);
subscribe(ev => { if (ev.type === 'error') toast('Memoria piena: elimina qualche missione completata con foto', 'err'); });

/* ================= MAPPA ================= */
let map = null, mapReady = false, missionMarkers = [], placeMarkers = [], meMarker = null, cardLL = null;
let userPos = null, userAcc = null, heading = null, firstFix = true, lastRenderPos = null, focused = false, gpsDenied = false;
let placeSel = null;      // posto selezionato (card)
let sponsoredList = [];

function noMap(msg) {
  const d = document.createElement('div'); d.id = 'noMap';
  d.innerHTML = msg; document.body.appendChild(d);
}
function initMap() {
  if (!window.maplibregl) return noMap('La mappa non è stata caricata.<br>Serve una connessione a Internet la prima volta che apri l\'app.');
  try {
    map = new maplibregl.Map({
      container: 'map', style: buildStyle(), center: DEFAULT_CENTER, zoom: 14.2,
      pitch: S.settings.threeD ? 50 : 0, bearing: S.settings.threeD ? -14 : 0, maxPitch: 70,
      attributionControl: false, dragRotate: true, touchPitch: true, fadeDuration: 150, cooperativeGestures: false
    });
  } catch (e) {
    return noMap('Il tuo browser non supporta la mappa 3D (WebGL).<br>Prova con Chrome o Safari aggiornati.');
  }
  map.addControl(new maplibregl.AttributionControl({compact: true, customAttribution: ATTRIBUTION}), 'bottom-left');
  map.on('load', async () => {
    await addPlaceIcons(map);
    addPlaceLayers(map, {labels: S.settings.poiLabels});
    apply3D(S.settings.threeD, false);
    mapReady = true;
    loadSponsored();
    refreshMap();
    map.once('idle', () => { if (!S.placeMissions.length) refreshContracts(false, true); });
  });
  map.on('error', e => { console.warn('[mappa]', e && e.error && (e.error.message || e.error)); if (e && e.error && /Failed to fetch|NetworkError|AJAXError/i.test(String(e.error.message || e.error))) netWarn(); });
  for (const L of PLACE_LAYERS) {
    map.on('mouseenter', L, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', L, () => { map.getCanvas().style.cursor = ''; });
  }
  map.on('click', onMapClick);
  map.on('move', placeCard);
  map.on('rotate', updateCompass);
  map.on('pitch', updateCompass);
  map.on('moveend', () => { autoOverpass(); loadSponsored(); declutter(); });
}
let netWarned = false;
function netWarn() { if (netWarned) return; netWarned = true; toast('Mappa non raggiungibile: controlla la connessione', 'err'); }

function apply3D(on, animate = true) {
  if (!map) return;
  if (map.getLayer('building-3d')) map.setLayoutProperty('building-3d', 'visibility', on ? 'visible' : 'none');
  if (animate) map.easeTo({pitch: on ? 55 : 0, bearing: on ? map.getBearing() || -14 : 0, duration: 700});
  $('#b3d').classList.toggle('on', on);
  $('#b3d').querySelector('b').textContent = on ? '3D' : '2D';
}
async function loadSponsored() {
  if (!mapReady) return;
  try {
    const b = map.getBounds();
    const bbox = [b.getWest() - .05, b.getSouth() - .05, b.getEast() + .05, b.getNorth() + .05];
    const [demo, venues] = await Promise.all([getBackend().listSponsored(bbox), listVenues(bbox).catch(() => [])]);
    sponsoredList = venues.concat(S.settings.demo ? demo : []);
    setSponsored(map, sponsoredList);
  } catch (e) {}
}

/* ---------- marker delle missioni (HTML, pochi) ---------- */
function mkEl(type, cls, d, extra = '') {
  const w = document.createElement('div');
  w.className = 'mkw';
  w.innerHTML = `<div class="mk ${cls}"><div class="mk-ring"></div><div class="mk-pin">${ic(type)}</div>${extra || `<div class="mk-heart">${HEART}</div>`}${d ? `<div class="mk-dist">${d}</div>` : ''}</div>`;
  return w;
}
function addMarker(list, pos, el, onClick) {
  el.addEventListener('click', e => { e.stopPropagation(); onClick(); });
  const m = new maplibregl.Marker({element: el, anchor: 'top-left', offset: [-32, -55]}).setLngLat([pos.lng, pos.lat]).addTo(map);
  list.push(m);
}
// etichette di distanza: nasconde quelle che si sovrappongono (prima le missioni più vicine)
let declT = 0;
function declutter() {
  cancelAnimationFrame(declT);
  declT = requestAnimationFrame(() => {
    const els = [...document.querySelectorAll('#map .mk-dist')], kept = [];
    els.forEach(e => { e.style.visibility = ''; });
    const boxes = els.map(e => ({e, r: e.getBoundingClientRect(), d: parseFloat((e.textContent || '').replace(',', '.')) * (/km/.test(e.textContent) ? 1000 : 1) || 1e9}));
    boxes.sort((a, b) => a.d - b.d);
    for (const x of boxes) {
      const r = x.r, hit = kept.some(k => !(r.right + 2 < k.left || r.left - 2 > k.right || r.bottom + 1 < k.top || r.top - 1 > k.bottom));
      if (hit) x.e.style.visibility = 'hidden'; else kept.push(r);
    }
  });
}
const clearMarkers = list => { list.forEach(m => m.remove()); list.length = 0; };
const distTo = pos => userPos ? fmtDist(distM(userPos, [pos.lat, pos.lng])) : '';

function refreshMap() {
  if (!map) return;
  clearMarkers(missionMarkers); clearMarkers(placeMarkers);
  // missioni nei posti (contratti): sempre visibili
  S.placeMissions.forEach(pm => {
    const c = CATS[pm.cat] || CATS.monumento;
    const el = mkEl(c.icon, 'place' + (pm.sponsor ? ' gold' : '') + (inRange(pm) ? ' near' : ''), distTo(pm),
      `<div class="mk-cr">${COIN}<b>${onlineCredits(pm.credits, pm.placeId)}</b></div>`);
    el.style.setProperty('--mc', pm.sponsor ? SPONSOR_COLOR : c.color);
    addMarker(placeMarkers, pm, el, () => selectPlaceMission(pm.id));
  });
  if (view === 'edit') {
    draft.objectives.forEach((o, i) => { if (o.pos) addMarker(missionMarkers, o.pos, mkEl(o.type, 'draft' + (i === draft.cur ? ' cur' : ''), distTo(o.pos)), () => { draft.cur = i; render(); }); });
    const o = curObj();
    if (o.pos) showCard(cardDraft(), o.pos); else if (!placeSel) hideCard();
    return;
  }
  const ms = S.missions.filter(m => m.status === 'attiva' || (view === 'detail' && m.id === detailId));
  ms.forEach(m => m.objectives.forEach((o, i) => {
    if (o.pos) addMarker(missionMarkers, o.pos, mkEl(o.type, `${m.role}${m.status === 'completata' ? ' done' : ''}${m.done && m.done[i] ? ' ok' : ''}`, distTo(o.pos)), () => selectObj(m.id, i));
  }));
  declutter();
  if (placeSel) { showCard(placeSel.pm ? cardPlaceMission(placeSel.pm) : cardPlace(placeSel.place), placeSel.pm || placeSel.place); return; }
  if (sel) {
    const m = byId(sel.id), o = m && m.objectives[sel.i];
    if (m && o && o.pos && ms.includes(m)) showCard(cardMission(m, sel.i), o.pos); else hideCard();
  } else hideCard();
}

function mapSize() { const c = map.getContainer(); return {x: c.clientWidth, y: c.clientHeight}; }
function occl() { return isDesk() ? {l: $('#panel').offsetWidth + 16, b: 0} : {l: 0, b: $('#panel').offsetHeight}; }
function hudBottom() { const h = $('#hud'); return h ? h.getBoundingClientRect().bottom : 0; }
function targetPt() {
  const s = mapSize(), o = occl();
  if (isDesk()) return [o.l + (s.x - o.l) * .32, s.y * .58];
  const card = $('#card'), top = hudBottom() + (card.hidden ? 0 : card.offsetHeight) + 20, bot = s.y - o.b;
  return [s.x / 2, Math.max(top + 40, (top + bot) / 2)];
}
function focusOn(pos, z) {
  if (!map || !pos) return;
  focused = true;
  z = z || Math.max(map.getZoom(), 16);
  const s = mapSize(), [tx, ty] = targetPt();
  map.flyTo({center: [pos.lng, pos.lat], zoom: z, offset: [tx - s.x / 2, ty - s.y / 2], duration: 900, essential: true});
}
function fitPositions(list) {
  if (!map || !list.length) return;
  if (list.length === 1) return focusOn(list[0], 16);
  focused = true;
  const o = occl(), card = $('#card'), ch = card.hidden ? 0 : card.offsetHeight;
  const b = new maplibregl.LngLatBounds();
  list.forEach(p => b.extend([p.lng, p.lat]));
  const pad = isDesk() ? {top: 80, left: o.l + 60, right: 460, bottom: 60} : {top: hudBottom() + ch + 40, left: 40, right: 40, bottom: o.b + 50};
  try { map.fitBounds(b, {padding: pad, maxZoom: 16.5, duration: 900}); } catch (e) { focusOn(list[0], 15); }
}
const fitMission = m => fitPositions(m.objectives.filter(o => o.pos).map(o => o.pos));

/* ================= CARD SULLA MAPPA ================= */
function cardHTML(c) {
  return `${c.isNew ? '<div class="mc-new">Nuova missione</div>' : ''}${c.closable ? `<button class="mc-x" data-act="closeCard" aria-label="Chiudi">${ic('x')}</button>` : ''}
  <div class="mc-top">${esc(c.top)}</div>
  <div class="mc-head"><div class="av">${esc(initial(c.from))}</div><div class="mc-title">${esc(c.title)}</div></div>
  <div class="mc-rew">+${hearts(c.rew)} <span>${esc(c.from)} ${PHR[c.rew]}</span></div>
  ${c.det ? `<div class="mc-det">${esc(c.det)}</div>` : ''}
  <div class="mc-foot"><span>${ic('pin', 'sm')} ${esc(c.label || 'Ovunque')}${c.dist ? ' · ' + c.dist : ''}</span><span>${c.right || ''}</span></div>`;
}
function cardDraft() {
  const o = curObj();
  return cardHTML({top: draft.name || 'Nome missione', title: o.goal || 'Obiettivo', rew: draft.reward, from: S.me.name || 'Tu', det: o.details, label: o.pos && o.pos.label, right: 'Anteprima'});
}
function cardMission(m, i) {
  const o = m.objectives[i], rec = m.role === 'ricevuta';
  const d = o.pos && userPos ? fmtDist(distM(userPos, [o.pos.lat, o.pos.lng])) : '';
  const right = view === 'detail' && detailId === m.id ? (m.objectives.length > 1 ? `${i + 1}/${m.objectives.length}` : (rec ? '' : 'Per ' + esc(m.per))) : `<button class="lnk" data-act="open" data-id="${esc(m.id)}">Dettagli</button>`;
  return cardHTML({top: m.name, title: o.goal, rew: m.reward, from: rec ? m.from : (S.me.name || 'Tu'), det: o.details, label: o.pos && o.pos.label, dist: d, right, isNew: m.isNew, closable: true});
}
const navLink = p => `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`; // solo link di navigazione esterna, nessun dato Google nella mappa
function catBadge(cat, sponsor, venue) {
  const c = CATS[cat] || CATS.monumento;
  return `<span class="pbadge" style="--mc:${sponsor ? SPONSOR_COLOR : c.color}">${ic(sponsor ? 'star' : c.icon, 'sm')} ${venue ? 'Locale aderente' : sponsor ? 'Sponsorizzato' : esc(c.label)}</span>`;
}
// crediti mostrati: offline quelli locali; online il server dà metà col solo GPS, pieni col QR del locale
const qrHere = id => MP.MP.hereVerified && MP.MP.herePlace && MP.MP.herePlace.id === id;
function onlineCredits(full, placeId) { return MP.loggedIn() && MP.MP.feat.qr && !qrHere(placeId) ? Math.round(full / 2) : full; }
function creditNote(full, placeId, venue) {
  if (!MP.loggedIn() || !MP.MP.feat.qr) return '';
  if (qrHere(placeId)) return 'check-in col QR: crediti pieni';
  return venue ? `solo GPS: metà · col QR del locale ${full}` : 'solo GPS: metà (i crediti pieni sono nei locali col QR)';
}
const venueInfo = pl => {
  const v = pl.venue ? pl : (sponsoredList.find(x => x.id === pl.id && x.venue) || null);
  if (!v) return '';
  const offers = (v.offers || []).map(o => `<div class="sp-offer"><b>${esc(o.title)}</b> ${esc(o.reward || '')}${o.needs_people > 1 ? ` · venite in ${o.needs_people}` : ''}${o.cost ? ` · <span class="cstc">${o.cost} crediti</span>` : ''}</div>`).join('');
  const evs = (v.events || []).slice(0, 2).map(e => `<div class="sp-offer ev"><b>${esc(e.title)}</b> ${new Date(e.starts_at).toLocaleString('it-IT', {weekday: 'short', hour: '2-digit', minute: '2-digit'})}</div>`).join('');
  return `${offers}${evs}<p class="mu sm qrhint">${ic('target', 'sm')} Al bancone c'è l'adesivo Rione: inquadra il QR con la fotocamera per il check-in.</p>`;
};
function cardPlace(pl) {
  const c = CATS[pl.cat] || CATS.monumento, d = distTo(pl);
  const has = S.placeMissions.find(x => x.placeId === pl.id);
  const credits = onlineCredits(c.credits * (pl.sponsor ? pl.mult || 2 : 1), pl.id);
  return `<button class="mc-x" data-act="closeCard" aria-label="Chiudi">${ic('x')}</button>
    <div class="mc-top pl">${catBadge(pl.cat, pl.sponsor, pl.venue)}${pl.demo ? '<span class="pdemo">Demo · locale finto</span>' : ''}</div>
    <div class="mc-title" style="margin:10px 0 4px">${esc(pl.name)}</div>
    <div class="mc-sub">${d ? 'a ' + d + ' da te' : 'Posto reale da OpenStreetMap'}</div>
    ${pl.sponsor && !pl.venue ? `<div class="sp-offer"><b>Crediti ×${pl.mult || 2}</b> ${esc(pl.offer || '')}</div>` : ''}
    ${venueInfo(pl)}
    <div class="pc-acts">
      ${has ? `<button class="btn sm" data-act="openPM" data-id="${esc(has.id)}">${ic('target')} Contratto attivo · ${cr(has.credits)}</button>`
        : `<button class="btn sm" data-act="takePlace">${ic('target')} Missione nel posto · +${credits} crediti</button>`}
      <button class="btn ghost sm" data-act="missionHere">${ic('plus')} Crea missione qui</button>
    </div>
    ${MP.placeSection(pl)}
    <div class="mc-foot"><span>${ic('pin', 'sm')} ${pl.lat.toFixed(5)}, ${pl.lng.toFixed(5)}</span><a class="lnk" target="_blank" rel="noopener" href="${navLink(pl)}">Naviga ↗</a></div>`;
}
function cardPlaceMission(pm) {
  const c = CATS[pm.cat] || CATS.monumento, d = userPos ? distM(userPos, [pm.lat, pm.lng]) : null, near = inRange(pm);
  const action = near
    ? `<button class="btn" data-act="donePM" data-id="${esc(pm.id)}">${ic('check')} Sei arrivato · completa</button>`
    : (userPos && !gpsTest
      ? `<button class="btn ghost" disabled>${ic('nav')} Avvicinati: ${d < 1000 ? Math.round(d) + ' m' : fmtDist(d)} (serve ≤ ${ARRIVE_M} m)</button>`
      : `<button class="btn" data-act="hereTest" data-id="${esc(pm.id)}">${ic('pin')} Sono qui</button><p class="mu sm test-note">Senza GPS: modalità prova, il controllo della distanza è disattivato.</p>`);
  return `<button class="mc-x" data-act="closeCard" aria-label="Chiudi">${ic('x')}</button>
    <div class="mc-top pl">${catBadge(pm.cat, pm.sponsor, pm.venue)}<span class="pkind">Missione nel posto</span>${pm.demo ? '<span class="pdemo">Demo · locale finto</span>' : ''}</div>
    <div class="mc-title" style="margin:10px 0 6px">${esc(pm.title)}</div>
    <div class="mc-rew">${cr('+' + onlineCredits(pm.credits, pm.placeId))} <span>crediti${pm.mult > 1 ? ` (×${pm.mult} sponsor)` : ''}</span></div>
    ${MP.loggedIn() ? `<div class="mu sm">${creditNote(pm.credits, pm.placeId, pm.venue)}</div>` : ''}
    ${pm.sponsor && pm.offer && !pm.venue ? `<div class="sp-offer">${esc(pm.offer)}</div>` : ''}
    ${pm.venue ? venueInfo({id: pm.placeId}) : ''}
    ${MP.pmBonus(pm)}
    <div class="pc-acts">${action}</div>
    ${MP.placeSection({id: pm.placeId, name: pm.name, cat: pm.cat, lat: pm.lat, lng: pm.lng, venue: pm.venue})}
    <div class="mc-foot"><span>${ic('pin', 'sm')} ${esc(pm.name)}${d != null ? ' · ' + fmtDist(d) : ''}</span><a class="lnk" target="_blank" rel="noopener" href="${navLink(pm)}">Naviga ↗</a></div>`;
}
function showCard(html, pos) {
  const c = $('#card');
  const same = !c.hidden && cardLL && cardLL.lat === pos.lat && cardLL.lng === pos.lng;
  c.innerHTML = html; c.hidden = false;
  c.classList.toggle('gold', !!(placeSel && (placeSel.place?.sponsor || placeSel.pm?.sponsor)));
  c.classList.toggle('placec', !!placeSel);
  if (!same) { c.style.animation = 'none'; void c.offsetWidth; c.style.animation = ''; }
  cardLL = {lat: pos.lat, lng: pos.lng};
  placeCard();
}
function hideCard() { $('#card').hidden = true; cardLL = null; }
function placeCard() {
  const c = $('#card');
  if (!map || !cardLL || c.hidden) return;
  const s = mapSize(), p = map.project([cardLL.lng, cardLL.lat]), o = occl(), cw = c.offsetWidth, ch = c.offsetHeight;
  let x, y;
  if (isDesk()) {
    x = p.x + 44; y = p.y - 30 - ch / 2;
    if (x + cw > s.x - 12) x = p.x - cw - 44;
    x = Math.max(o.l + 12, Math.min(x, s.x - cw - 12));
    y = Math.min(Math.max(hudBottom() + 10, y), s.y - ch - 12);
  } else { x = (s.x - cw) / 2; y = hudBottom() + 8; }
  // la card non deve mai finire sotto il pannello: se è lunga scorre
  const maxH = Math.max(160, (isDesk() ? s.y - 24 : s.y - o.b - y - 10));
  if (c.style.maxHeight !== maxH + 'px') { c.style.maxHeight = maxH + 'px'; c.style.overflowY = 'auto'; }
  c.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px)`;
}

/* ================= HUD ================= */
const myXp = () => MP.loggedIn() ? MP.xp() : S.wallet.xp;
const myCredits = () => MP.loggedIn() ? MP.credits() : S.wallet.credits;
let shownCredits = S.wallet.credits;
function renderHUD() {
  const L_ = lvl(myXp());
  $('#hLv').textContent = `LV ${L_.l} · ${L_.title}`;
  $('#hXp i').style.width = (L_.into / L_.need * 100) + '%';
  $('#hHearts b').textContent = wallet();
  const hc = MP.MP.enabled ? hereChip() : '';
  if ($('#hHere').dataset.h !== hc) { $('#hHere').innerHTML = hc; $('#hHere').dataset.h = hc; }
  const target = myCredits(), el = $('#hCr b');
  if (target === shownCredits) { el.textContent = target; return; }
  const from = shownCredits, t0 = performance.now(); shownCredits = target;
  $('#hCr').classList.add('bump');
  (function step(t) {
    const k = Math.min(1, (t - t0) / 900);
    el.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step); else setTimeout(() => $('#hCr').classList.remove('bump'), 200);
  })(t0);
}
function updateCompass() {
  if (!map) return;
  $('#compass .rose').style.transform = `rotateX(${map.getPitch() * .6}deg) rotate(${-map.getBearing()}deg)`;
}

/* ================= GEOLOCALIZZAZIONE ================= */
let gpsTest = false;  // true finché non arriva un fix GPS reale
function inRange(pm) { return !!(userPos && !gpsTest && distM(userPos, [pm.lat, pm.lng]) <= ARRIVE_M); }
function meEl() {
  const d = document.createElement('div'); d.className = 'player';
  d.innerHTML = '<div class="pl-pulse"></div><div class="pl-cone"></div><div class="pl-dot"></div>';
  return d;
}
function onPos(p) {
  userPos = [p.coords.latitude, p.coords.longitude]; userAcc = p.coords.accuracy; gpsTest = false;
  if (Number.isFinite(p.coords.heading) && p.coords.speed > .7) setHeading(p.coords.heading);
  $('#locBtn').classList.add('on');
  if (map) {
    if (!meMarker) meMarker = new maplibregl.Marker({element: meEl(), rotationAlignment: 'map', pitchAlignment: 'map'}).setLngLat([userPos[1], userPos[0]]).addTo(map);
    else meMarker.setLngLat([userPos[1], userPos[0]]);
    if (firstFix) {
      firstFix = false;
      if (!focused) map.jumpTo({center: [userPos[1], userPos[0]], zoom: Math.max(map.getZoom(), 16)});
      if (mapReady) map.once('idle', () => { const far = S.placeMissions.every(pm => distM(userPos, [pm.lat, pm.lng]) > 2000); if (far) refreshContracts(false, true); });
    }
  }
  checkArrivals();
  if (MP.MP.enabled) MP.onPos(userPos[0], userPos[1], userAcc, heading);
  else getBackend().updatePresence({lat: userPos[0], lng: userPos[1], heading});
  if (!lastRenderPos || distM(lastRenderPos, userPos) > 25) {
    lastRenderPos = userPos;
    if (view === 'edit') refreshMap(); else render();
  }
}
function setHeading(h) {
  heading = h;
  if (meMarker) { meMarker.setRotation(h); meMarker.getElement().classList.add('has-h'); }
}
function startGeo() {
  if (!navigator.geolocation) { gpsTest = true; return; }
  try {
    navigator.geolocation.watchPosition(onPos, err => { if (err.code === 1) { gpsDenied = true; gpsTest = true; } },
      {enableHighAccuracy: true, maximumAge: 15000, timeout: 25000});
  } catch (e) { gpsTest = true; }
  setTimeout(() => { if (!userPos) { gpsTest = true; if (placeSel && placeSel.pm) refreshMap(); } }, 8000);
  const onOri = e => {
    const h = e.webkitCompassHeading != null ? e.webkitCompassHeading : (e.absolute && e.alpha != null ? 360 - e.alpha : null);
    if (h != null && Number.isFinite(h)) setHeading(h);
  };
  if ('ondeviceorientationabsolute' in window) addEventListener('deviceorientationabsolute', onOri);
  else addEventListener('deviceorientation', onOri);
}
let arrivedTold = new Set();
function checkArrivals() {
  let changed = false;
  for (const pm of S.placeMissions) {
    if (inRange(pm) && !arrivedTold.has(pm.id)) {
      arrivedTold.add(pm.id); changed = true;
      SFX.blip(); banner('Sei arrivato', pm.title);
      try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate([40, 30, 40]); } catch (_) {}
    }
  }
  if (changed) refreshMap();
}
function locate() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') DeviceOrientationEvent.requestPermission().catch(() => {});
  if (userPos) return focusOn({lat: userPos[0], lng: userPos[1]}, 17);
  if (!navigator.geolocation) return toast('Geolocalizzazione non supportata', 'err');
  navigator.geolocation.getCurrentPosition(p => { onPos(p); focusOn({lat: userPos[0], lng: userPos[1]}, 17); },
    () => toast('Attiva la posizione nelle impostazioni del browser', 'err'), {enableHighAccuracy: true, timeout: 15000});
}

/* ================= POSTI E CONTRATTI ================= */
function visiblePlaces() {
  if (!mapReady) return [];
  const out = [];
  try {
    for (const f of map.querySourceFeatures('omt', {sourceLayer: 'poi'})) {
      const p = f.properties || {};
      if (!p.name || !catOf(p.class, p.subclass)) continue;
      const pl = placeFromFeature({...f, geometry: f.geometry, properties: p, id: f.id});
      if (pl) out.push(pl);
    }
  } catch (e) {}
  for (const f of overpassFeatures()) { const pl = placeFromFeature(f); if (pl) out.push(pl); }
  for (const s of sponsoredList) out.push({...s, sponsor: true, src: 'sponsor'});
  return out;
}
function recentDone() {
  const lim = Date.now() - 20 * 3600e3;
  return new Set(S.completions.filter(c => c.kind === 'luogo' && c.at > lim).map(c => c.placeId));
}
function refreshContracts(force, quiet) {
  if (!mapReady) return;
  const center = userPos || [map.getCenter().lat, map.getCenter().lng];
  const keep = force ? S.placeMissions.filter(pm => pm.manual) : S.placeMissions;
  const ex = recentDone(); keep.forEach(pm => ex.add(pm.placeId));
  const need = Math.max(0, 5 - keep.length);
  const picks = need ? suggest(visiblePlaces(), center, {n: need, exclude: ex}) : [];
  S.placeMissions = keep.concat(picks.map(p => makePlaceMission(p, uid)));
  save(); render();
  if (!quiet) {
    SFX.radar();
    toast(picks.length ? `${picks.length} nuove missioni nei posti qui vicino` : 'Nessun posto nuovo qui: avvicina la mappa a un centro abitato', picks.length ? '' : 'err');
  }
}
async function scan() {
  if (!mapReady) return;
  pulseRadar();
  if (map.getZoom() >= 14.5 && overpassReady()) {
    const b = map.getBounds();
    try { const n = mergeOverpass(map, await fetchOverpass([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])); if (n) toast(`+${n} posti da OpenStreetMap`); }
    catch (e) { if (e.message !== 'rate') toast('Ricerca posti extra non disponibile ora: uso quelli della mappa', 'err'); }
  }
  refreshContracts(true);
}
let autoOvT = 0;
function autoOverpass() {
  // se le tile hanno pochi posti nella vista, chiede a Overpass (max 1 volta ogni 15 s, con cache)
  if (!mapReady || map.getZoom() < 16 || Date.now() - autoOvT < 15000 || !overpassReady()) return;
  const n = map.queryRenderedFeatures({layers: ['poi-omt']}).length;
  if (n >= 6) return;
  autoOvT = Date.now();
  const b = map.getBounds();
  fetchOverpass([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).then(f => mergeOverpass(map, f)).catch(() => {});
}
function pulseRadar() { const b = $('#scanBtn'); b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping'); }
function collapseForCard() { if (!isDesk() && sheetI > 0) setSheet(0); }
function selectPlace(pl) {
  placeSel = {place: pl}; sel = null; SFX.click(); collapseForCard();
  refreshMap(); focusOn(pl, Math.max(map.getZoom(), 16.5));
}
function selectPlaceMission(id) {
  const pm = S.placeMissions.find(x => x.id === id); if (!pm) return;
  placeSel = {pm}; sel = null; SFX.click(); collapseForCard();
  refreshMap(); focusOn(pm, Math.max(map.getZoom(), 16.5));
}
function takePlace(pl) {
  let pm = S.placeMissions.find(x => x.placeId === pl.id);
  if (!pm) {
    if (recentDone().has(pl.id)) return toast('Già fatta oggi: torna domani', 'err');
    pm = makePlaceMission(pl, uid); pm.manual = true;
    S.placeMissions.unshift(pm); if (S.placeMissions.length > 12) S.placeMissions.length = 12;
    save(); SFX.blip();
  }
  placeSel = {pm}; render();
}
async function completePlace(pm, simulated) {
  SFX.unlock();
  if (MP.loggedIn()) return completePlaceOnline(pm, simulated);
  const before = lvl(S.wallet.xp).l;
  S.wallet.credits += pm.credits; S.wallet.creditsEarned += pm.credits; S.wallet.xp += pm.credits;
  S.stats.placesDone = (S.stats.placesDone || 0) + 1;
  const c = {kind: 'luogo', placeId: pm.placeId, name: pm.name, title: pm.title, credits: pm.credits, at: Date.now(), lat: pm.lat, lng: pm.lng, simulated: !!simulated};
  S.completions.push(c);
  S.placeMissions = S.placeMissions.filter(x => x.id !== pm.id);
  placeSel = null; save(); render();
  getBackend().recordCompletion(c).catch?.(() => {});
  const after = lvl(S.wallet.xp);
  await fx({kicker: pm.sponsor ? 'Missione sponsorizzata' : 'Missione nel posto', sub: pm.title, credits: pm.credits, lv: after.l > before ? after : null});
  renderHUD();
}

// Modalità online: i crediti li assegna il server (distanza, cooldown 20 h, bonus gruppo/sponsor)
let awarding = false;
async function completePlaceOnline(pm, simulated) {
  if (simulated || !userPos) return toast('Serve il GPS per i crediti online', 'err');
  if (awarding) return; awarding = true;
  const before = lvl(myXp()).l;
  let r;
  try { r = await MP.completePlace(pm); }
  catch (e) { toast(e.message, 'err'); return; }
  finally { awarding = false; }
  S.stats.placesDone = (S.stats.placesDone || 0) + 1;
  S.completions.push({kind: 'luogo', placeId: pm.placeId, name: pm.name, title: pm.title, credits: r.credits, at: Date.now(), lat: pm.lat, lng: pm.lng, online: true});
  S.placeMissions = S.placeMissions.filter(x => x.id !== pm.id);
  placeSel = null; save(); render();
  const after = lvl(myXp());
  const bits = [r.mult_sponsor > 1 ? `sponsor ×${r.mult_sponsor}` : '', r.mult_group > 1 ? `insieme al gruppo ×${r.mult_group}` : '',
    r.mult_qr != null && r.mult_qr < 1 ? 'solo GPS: metà' : r.verified ? 'check-in col QR' : ''].filter(Boolean).join(' · ');
  await fx({kicker: r.mult_group > 1 ? `Siete in ${r.group_peers_here + 1} qui: crediti ×2` : pm.sponsor ? 'Missione sponsorizzata' : 'Missione nel posto',
    sub: pm.title + (bits ? ` · ${bits}` : ''), credits: r.credits, lv: after.l > before ? after : null});
  renderHUD();
}
function promptText(label, placeholder = '') {
  return new Promise(res => {
    let v = null;
    modal(`<div class="h2">${esc(label)}</div><input id="pmtIn" class="in" maxlength="40" placeholder="${esc(placeholder)}">
      <div class="two mt"><button class="btn ghost sm" data-act="modalClose">Annulla</button><button class="btn sm" id="pmtOk">OK</button></div>`, {onClose: () => res(v)});
    const inp = $('#pmtIn'); inp.focus();
    const ok = () => { v = inp.value.trim() || null; closeModal(); };
    $('#pmtOk').onclick = ok; inp.onkeydown = e => { if (e.key === 'Enter') ok(); };
  });
}

/* ================= GEOCODING (Nominatim) ================= */
function shortLabel(x) {
  const a = x.address || {};
  const first = x.name || [a.road, a.house_number].filter(Boolean).join(' ') || String(x.display_name || '').split(',')[0];
  const city = a.city || a.town || a.village || a.municipality || a.suburb || '';
  return city && city !== first ? `${first}, ${city}` : first;
}
let searchT, lastSearch = 0, results = [];
function queueSearch(q, now) {
  clearTimeout(searchT);
  const box = $('#results');
  if (q.trim().length < 3) { if (box) box.innerHTML = ''; return; }
  const wait = Math.max(now ? 0 : 750, 1100 - (Date.now() - lastSearch));
  searchT = setTimeout(() => doSearch(q), wait);
}
async function doSearch(q) {
  lastSearch = Date.now();
  const box = $('#results'); if (!box) return;
  box.innerHTML = '<div class="res-msg">Ricerca in corso…</div>';
  try {
    let u = 'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=6&accept-language=it&q=' + encodeURIComponent(q);
    if (map) { const b = map.getBounds(); u += `&viewbox=${b.getWest()},${b.getNorth()},${b.getEast()},${b.getSouth()}`; }
    const j = await (await fetch(u)).json();
    results = Array.isArray(j) ? j : [];
    const bx = $('#results'); if (!bx) return;
    bx.innerHTML = results.length
      ? `<div class="res">${results.map((x, i) => `<button data-act="pick" data-i="${i}"><b>${esc(shortLabel(x))}</b><small>${esc(x.display_name)}</small></button>`).join('')}</div>`
      : '<div class="res-msg">Nessun risultato. Prova con via e città, oppure tocca la mappa.</div>';
  } catch (e) {
    const bx = $('#results'); if (bx) bx.innerHTML = '<div class="res-msg">Ricerca non disponibile (connessione?). Tocca la mappa o un posto per scegliere il punto.</div>';
  }
}
async function reverse(pos) {
  try {
    const j = await (await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=it&lat=${pos.lat}&lon=${pos.lng}`)).json();
    return j && !j.error ? shortLabel(j) : '';
  } catch (e) { return ''; }
}
async function labelPos(obj) {
  const pos = obj.pos; if (!pos) return;
  const l = await reverse(pos);
  if (l && obj.pos === pos) {
    pos.label = l; saveDraft();
    const el = $('#posLabel'); if (el) el.textContent = l;
    if (view === 'edit' && curObj() === obj) { $('#card').innerHTML = cardDraft(); placeCard(); }
  }
}
function onMapClick(e) {
  const pt = e.point, box = [[pt.x - 12, pt.y - 12], [pt.x + 12, pt.y + 12]];
  const hits = mapReady ? map.queryRenderedFeatures(box, {layers: PLACE_LAYERS.filter(l => map.getLayer(l))}) : [];
  const pl = hits.length ? placeFromFeature(hits.find(h => h.layer.id === 'poi-sponsor') || hits[0]) : null;
  if (view === 'edit') {
    const o = curObj();
    o.pos = pl ? {lat: pl.lat, lng: pl.lng, label: pl.name, placeId: pl.id} : {lat: +e.lngLat.lat.toFixed(6), lng: +e.lngLat.lng.toFixed(6), label: 'Punto sulla mappa'};
    if (pl && !o.goal) { o.type = CAT_TYPE[pl.cat] || o.type; }
    saveDraft(); SFX.click(); placeSel = null; render(); if (!pl) labelPos(o);
    return;
  }
  if (pl) return selectPlace(pl);
  if (sel || placeSel) { sel = null; placeSel = null; hideCard(); refreshMap(); }
}

/* ================= VISTE ================= */
let view = 'list', listTab = 'posti', detailId = null, sel = null, draft = S.draft || null, installEvt = null;
const newObj = () => ({goal: '', details: '', type: 'amore', pos: null});
const newDraft = () => ({name: '', per: S.me.partner || '', reward: 3, objectives: [newObj()], cur: 0});
const curObj = () => draft.objectives[Math.min(draft.cur, draft.objectives.length - 1)];
if (draft && (!Array.isArray(draft.objectives) || !draft.objectives.length)) draft = null;
let draftT;
function saveDraft() { clearTimeout(draftT); draftT = setTimeout(() => { S.draft = draft; save(); }, 350); }

function missionDist(m) {
  if (!userPos) return '';
  const ds = m.objectives.filter(o => o.pos).map(o => distM(userPos, [o.pos.lat, o.pos.lng]));
  return ds.length ? fmtDist(Math.min(...ds)) : '';
}
function itemHTML(m) {
  const rec = m.role === 'ricevuta', o = m.objectives[0];
  const tag = rec ? 'Da ' + esc(m.from) : 'Per ' + esc(m.per);
  const sub = m.status === 'completata' ? 'Completata ' + fmtDate(m.completedAt) : (m.objectives.length > 1 ? `${m.objectives.length} obiettivi · ` : '') + esc(o.goal);
  return `<button class="mi ${m.role} ${m.status}" data-act="open" data-id="${esc(m.id)}">
    <div class="mi-ic">${ic(m.status === 'completata' ? 'check' : o.type)}</div>
    <div class="mi-main"><div class="mi-tag">${tag}${m.isNew ? '<span class="mi-new">Nuova</span>' : ''}</div><div class="mi-t">${esc(m.name)}</div><div class="mi-s">${sub}</div></div>
    <div class="mi-r">${hearts(m.reward)}<div class="mi-d">${m.status === 'attiva' ? missionDist(m) : ''}</div></div></button>`;
}
function pmItemHTML(pm) {
  const c = CATS[pm.cat] || CATS.monumento, near = inRange(pm);
  return `<button class="mi pm ${pm.sponsor ? 'gold' : ''} ${near ? 'near' : ''}" data-act="openPM" data-id="${esc(pm.id)}" style="--mc:${pm.sponsor ? SPONSOR_COLOR : c.color}">
    <div class="mi-ic">${ic(pm.sponsor ? 'star' : c.icon)}</div>
    <div class="mi-main"><div class="mi-tag">${pm.sponsor ? 'Sponsorizzata' + (pm.demo ? ' · demo' : '') : esc(c.label)}${near ? '<span class="mi-new">Sei qui</span>' : ''}</div><div class="mi-t">${esc(pm.title)}</div><div class="mi-s">${esc(pm.name)}</div></div>
    <div class="mi-r">${cr(pm.credits)}<div class="mi-d">${distTo(pm)}</div></div></button>`;
}
const V = {
  group() { return MP.viewGroup(); },
  here() { return viewHere(); },
  list() {
    const act = S.missions.filter(m => m.status === 'attiva'), done = S.missions.filter(m => m.status === 'completata');
    const tabs = `<div class="tabs t3"><button class="${listTab === 'posti' ? 'on' : ''}" data-act="tab" data-v="posti">Nei posti<b>${S.placeMissions.length}</b></button><button class="${listTab === 'attive' ? 'on' : ''}" data-act="tab" data-v="attive">Per amici<b>${act.length}</b></button><button class="${listTab === 'completate' ? 'on' : ''}" data-act="tab" data-v="completate">Fatte<b>${done.length + S.completions.filter(c => c.kind === 'luogo').length}</b></button></div>`;
    if (listTab === 'posti') {
      const pms = S.placeMissions.slice().sort((a, b) => (b.sponsor - a.sponsor) || (userPos ? distM(userPos, [a.lat, a.lng]) - distM(userPos, [b.lat, b.lng]) : 0));
      return `<div class="k">Missioni</div><div class="h1">Missioni nei posti</div>${tabs}
        <p class="mu sm" style="margin:0 0 12px">Posti veri qui intorno. Arriva entro ${ARRIVE_M} m e incassa i crediti.</p>
        ${pms.length ? pms.map(pmItemHTML).join('') : `<div class="empty">${ic('radar', 'big')}<p>Nessuna missione nei posti.<br>Avvicina la mappa a una città e cerca.</p></div>`}
        <button class="btn ghost mt8" data-act="scan">${ic('radar')} Cerca missioni qui</button>`;
    }
    const arr = (listTab === 'attive' ? act : done).slice().sort((a, b) => (b.completedAt || b.receivedAt || b.createdAt) - (a.completedAt || a.receivedAt || a.createdAt));
    const rec = arr.filter(m => m.role === 'ricevuta'), sent = arr.filter(m => m.role === 'inviata');
    const block = (t, a) => a.length ? `<div class="k" style="margin:6px 0 8px">${t}</div>${a.map(itemHTML).join('')}` : '';
    const placesDone = listTab === 'completate' ? S.completions.filter(c => c.kind === 'luogo').slice(-30).reverse() : [];
    return `<div class="k">Missioni</div><div class="h1">${listTab === 'attive' ? 'Missioni per amici' : 'Completate'}</div>${tabs}
      ${arr.length ? block('Per te', rec) + block('Assegnate da te', sent) : ''}
      ${placesDone.length ? `<div class="k" style="margin:6px 0 8px">Nei posti</div>${placesDone.map(c => `<div class="hist">${esc(c.title)} <span>+${c.credits} cr · ${fmtDate(c.at)}${c.simulated ? ' · prova' : ''}</span></div>`).join('')}` : ''}
      ${!arr.length && !placesDone.length ? `<div class="empty">${ic('pin', 'big')}<p>${listTab === 'attive' ? 'Nessuna missione per amici attiva.<br>Creane una e mandala a un amico.' : 'Ancora nessuna missione completata.'}</p>${listTab === 'attive' ? `<button class="btn ghost" data-act="go" data-v="edit">${ic('plus')} Crea missione</button>` : ''}</div>` : ''}`;
  },
  edit() {
    const d = draft, o = curObj();
    return `<button class="back" data-act="go" data-v="list">${ic('back')} Missioni</button>
      <div class="k">Missione</div><div class="h1">Nuova missione</div>
      <div class="row">
        <div class="fld"><label class="k" for="fName">Nome missione</label><input id="fName" class="in" data-f="name" maxlength="40" placeholder="È arrivato un pacco" value="${esc(d.name)}"></div>
        <div class="fld"><label class="k" for="fPer">Per</label><input id="fPer" class="in" data-f="per" maxlength="24" placeholder="Nome" value="${esc(d.per)}"></div>
      </div>
      ${d.objectives.length > 1 ? `<div class="otabs">${d.objectives.map((x, i) => `<button class="${i === d.cur ? 'on' : ''}" data-act="otab" data-i="${i}">Obiettivo ${i + 1}</button>`).join('')}</div>` : ''}
      <div class="fld"><label class="k" for="fGoal">Missione / Obiettivo${d.objectives.length > 1 ? ' ' + (d.cur + 1) : ''}</label><input id="fGoal" class="in" data-o="goal" maxlength="60" placeholder="Ritira il mio ordine Vinted" value="${esc(o.goal)}"></div>
      <div class="fld"><label class="k" for="fDet">Dettagli <span class="opt">opzionale</span></label><textarea id="fDet" class="in" data-o="details" rows="2" maxlength="160" placeholder="Vai al punto di ritiro e prendilo senza fare storie">${esc(o.details)}</textarea></div>
      <div class="fld"><div class="k">Tipo</div><div class="types">${TYPES.map(([k, l]) => `<button class="${o.type === k ? 'on' : ''}" data-act="type" data-v="${k}" title="${l}" aria-label="${l}">${ic(k)}</button>`).join('')}</div><div class="hint">${TYPE_LABEL[o.type]}</div></div>
      <div class="fld"><div class="k">Ricompensa</div><div class="rew">${[1, 2, 3].map(n => `<button class="${d.reward === n ? 'on' : ''}" data-act="rew" data-v="${n}" aria-label="${n} cuori">${hearts(n)}</button>`).join('')}</div></div>
      <div class="fld"><div class="k">Posizione</div>
        <div class="search">${ic('search')}<input id="fSearch" class="in" placeholder="Cerca un indirizzo e premi Invio, o tocca un posto" enterkeyhint="search" autocomplete="off"></div>
        <div id="results"></div>
        ${o.pos ? `<div class="posl">${ic('pin')} <span id="posLabel">${esc(o.pos.label || 'Punto sulla mappa')}</span> <button class="lnk" data-act="clearPos">rimuovi</button></div>`
          : `<div class="posl mu">${ic('pin')} Nessuna posizione · tocca la mappa o un posto${userPos ? ` o <button class="lnk" data-act="usePos">usa la mia posizione</button>` : ''}</div>`}
      </div>
      <button class="btn ghost" data-act="addObj">${ic('plus')} Aggiungi obiettivo</button>
      ${d.objectives.length > 1 ? `<button class="btn txt danger" data-act="delObj">${ic('trash')} Rimuovi obiettivo ${d.cur + 1}</button>` : ''}
      <button class="btn txt" data-act="resetDraft">Svuota bozza</button>`;
  },
  detail() {
    const m = byId(detailId);
    if (!m) { view = 'list'; return V.list(); }
    const rec = m.role === 'ricevuta', act = m.status === 'attiva';
    const nDone = (m.done || []).filter(Boolean).length;
    const objs = m.objectives.map((o, i) => {
      const d = o.pos && userPos ? fmtDist(distM(userPos, [o.pos.lat, o.pos.lng])) : '';
      const done = m.done && m.done[i];
      return `<div class="obj ${done ? 'ok' : ''}">
        ${rec && act ? `<button class="chk ${done ? 'on' : ''}" data-act="toggleObj" data-i="${i}" aria-label="Segna obiettivo come fatto">${ic('check')}</button>` : `<div class="obj-ic">${ic(o.type)}</div>`}
        <div class="obj-main"><div class="obj-t">${esc(o.goal)}</div>${o.details ? `<div class="obj-d">${esc(o.details)}</div>` : ''}
        <div class="obj-m">${ic(o.type, 'sm')} ${TYPE_LABEL[o.type] || ''}${o.pos ? ` · ${ic('pin', 'sm')} ${esc(o.pos.label || 'Punto sulla mappa')}${d ? ' · <b>' + d + '</b>' : ''}` : ' · Ovunque'}</div>
        ${o.pos ? `<div class="obj-a"><button class="lnk" data-act="showObj" data-i="${i}">Mostra sulla mappa</button><a class="lnk" target="_blank" rel="noopener" href="${navLink(o.pos)}">Naviga ↗</a></div>` : ''}
        </div></div>`;
    }).join('');
    return `<button class="back" data-act="go" data-v="list">${ic('back')} Missioni</button>
      <div class="k">${rec ? 'Missione da ' + esc(m.from) : 'Missione per ' + esc(m.per)}</div><div class="h1">${esc(m.name)}</div>
      <div class="stat-row"><span class="chip ${act ? '' : 'ok'}">${act ? 'Attiva' : 'Completata'}</span><span class="rew-line">+${hearts(m.reward)} ${esc(rec ? m.from : (S.me.name || 'Tu'))} ${PHR[m.reward]}</span></div>
      <div class="k mt">Obiettivi${rec && act && m.objectives.length > 1 ? `<span class="opt">${nDone}/${m.objectives.length} fatti</span>` : ''}</div>${objs}
      ${m.status === 'completata' ? `<div class="proof"><div class="k">Prova</div>${m.proof && validImg(m.proof) ? `<img src="${m.proof}" alt="Foto prova">` : '<div class="mu sm" style="margin:6px 0">Nessuna foto</div>'}${m.note ? `<p class="note">“${esc(m.note)}”</p>` : ''}<div class="mu sm">Completata ${fmtDate(m.completedAt)}${!rec && m.by ? ' da ' + esc(m.by) : ''}</div></div>` : ''}
      ${!rec && act ? '<p class="mu sm mt">Quando un amico completa la missione ti manda un link di risposta: aprilo per vedere la prova.</p>' : ''}
      <div class="meta mu">${rec ? 'Ricevuta' : 'Creata'} ${fmtDate(m.receivedAt || m.createdAt)}</div>
      <button class="btn txt danger" data-act="del" data-id="${esc(m.id)}">${ic('trash')} Elimina missione</button>`;
  },
  shop() {
    const w = wallet(), pr = S.partnerRewards || [];
    return `<div class="k">Negozio</div><div class="h1">Premi</div>
      <div class="wallet"><div>${HEART}<b>${w}</b></div><span>cuori da spendere<br><small>${S.wallet.earned} guadagnati in totale</small></span></div>
      <div class="wallet cr-w"><div>${COIN}<b>${S.wallet.credits}</b></div><span>crediti di gioco<br><small>per ora servono per i livelli · ${S.wallet.creditsEarned} guadagnati</small></span></div>
      <div class="k mt">Premi scelti da ${esc(S.partnerRewardsFrom || S.me.partner || 'un amico')}</div>
      ${pr.length ? pr.map((r, i) => `<div class="rw"><div class="rw-e">${esc(r.e || '🎁')}</div><div class="rw-n">${esc(r.n)}</div><button class="rw-b" data-act="buy" data-i="${i}" ${w < r.c ? 'disabled' : ''}>${r.c} ${HEART}</button></div>`).join('')
        : '<div class="empty sm mu">Ancora nessun premio: arriveranno insieme alla prossima missione di un amico.</div>'}
      ${S.purchases.length ? `<div class="k mt">Riscattati da te</div>${S.purchases.slice(0, 30).map(p => `<div class="hist">${esc(p.e)} ${esc(p.n)} <span>−${p.c}♥ · ${fmtDate(p.at)}</span>${p.code ? `<button class="lnk" data-act="resendBuy" data-id="${esc(p.id)}">invia buono</button>` : ''}</div>`).join('')}` : ''}
      ${S.redeems.length ? `<div class="k mt">Buoni ricevuti</div>${S.redeems.map(r => `<div class="hist ${r.done ? 'ok' : ''}">${esc(r.e)} <b>${esc(r.by)}</b> ${esc(r.n)} <span>${r.c}♥ · ${fmtDate(r.at)}</span><button class="lnk" data-act="redeemDone" data-id="${esc(r.id)}">${r.done ? 'fatto ✓' : 'segna fatto'}</button></div>`).join('')}` : ''}
      <div class="k mt">I premi che offri tu</div>
      <p class="mu sm" style="margin:6px 0 4px">Partono insieme alle tue missioni: un amico li compra con i cuori guadagnati.</p>
      ${S.myRewards.map(r => `<div class="rw"><div class="rw-e">${esc(r.e)}</div><div class="rw-n">${esc(r.n)}</div><span class="rw-c">${r.c}♥</span><button class="hbtn" data-act="delRw" data-id="${esc(r.id)}" aria-label="Elimina premio">${ic('trash')}</button></div>`).join('')}
      <div class="addrw"><input id="rwE" class="in" maxlength="4" placeholder="🎁" aria-label="Emoji"><input id="rwN" class="in" maxlength="40" placeholder="Nuovo premio" aria-label="Nome premio"><input id="rwC" class="in" type="number" min="1" max="99" value="3" aria-label="Costo in cuori"><button class="btn sm" data-act="addRw" aria-label="Aggiungi premio">${ic('plus')}</button></div>`;
  },
  profile() {
    const L_ = lvl(S.wallet.xp);
    const sent = S.missions.filter(m => m.role === 'inviata'), rec = S.missions.filter(m => m.role === 'ricevuta');
    const st = (l, v) => `<div class="st"><b>${v}</b><span>${l}</span></div>`;
    return `<div class="k">Profilo</div><div class="h1">${esc(S.me.name || 'Giocatore')}</div>
      <div class="lvcard"><div class="lv-n">LV ${L_.l}</div><div class="lv-m"><b>${L_.title}</b><div class="bar"><i style="width:${L_.into / L_.need * 100}%"></i></div><small>${L_.into}/${L_.need} XP al prossimo livello</small></div></div>
      <div class="stats">${st('Crediti', S.wallet.credits)}${st('Posti visitati', S.stats.placesDone || 0)}${st('Missioni compiute', rec.filter(m => m.status === 'completata').length)}${st('Missioni assegnate', S.stats.sent || sent.length)}${st('Cuori guadagnati', S.wallet.earned)}${st('Cuori donati', S.stats.heartsGiven)}</div>
      <div class="fld"><label class="k" for="pN">Il tuo nome</label><input id="pN" class="in" data-s="me.name" value="${esc(S.me.name)}" maxlength="24"></div>
      <div class="fld"><label class="tog"><input type="checkbox" data-s="settings.threeD" ${S.settings.threeD ? 'checked' : ''}> <span>Edifici 3D e visuale inclinata</span></label></div>
      <div class="fld"><label class="tog"><input type="checkbox" data-s="settings.poiLabels" ${S.settings.poiLabels ? 'checked' : ''}> <span>Nomi dei posti sulla mappa</span></label></div>
      <div class="fld"><label class="tog"><input type="checkbox" data-s="settings.sound" ${S.settings.sound ? 'checked' : ''}> <span>Effetti sonori</span></label></div>
      <div class="fld"><label class="tog"><input type="checkbox" data-s="settings.demo" ${S.settings.demo ? 'checked' : ''}> <span>Modalità demo <small>(mostra un locale finto di esempio, «Caffè Neon»)</small></span></label></div>
      <div class="fld"><label class="k" for="pU">Indirizzo pubblico dell'app <span class="opt">per i link</span></label><input id="pU" class="in" data-s="settings.publicUrl" value="${esc(S.settings.publicUrl)}" placeholder="https://tuonome.github.io/rione/" inputmode="url" autocomplete="off">
        <p class="mu sm" style="margin-top:6px">${isLocalBase() ? '⚠️ Stai usando l\'app in locale: i link funzionano solo se metti qui l\'indirizzo dove è pubblicata. In alternativa usa «Copia codice» e un amico lo incolla qui sotto.' : 'I link condivisi aprono: ' + esc(baseUrl())}</p></div>
      <div class="fld"><label class="k" for="impT">Importa link o codice</label><textarea id="impT" class="in" rows="2" placeholder="Incolla qui un link o un codice ricevuto"></textarea><button class="btn ghost sm mt8" data-act="import">Importa</button></div>
      ${matchMedia('(display-mode: standalone)').matches ? '' : installEvt ? `<button class="btn" data-act="install">${ic('download')} Installa app</button>` : `<p class="mu sm">${isIOS() ? 'Per installarla: tasto Condividi di Safari → «Aggiungi alla schermata Home».' : 'Per installarla come app: apri la versione pubblicata in https e usa «Installa app» dal menu del browser.'}</p>`}
      <div class="two mt"><button class="btn ghost sm" data-act="export">Esporta dati</button><button class="btn ghost sm danger" data-act="reset">Azzera tutto</button></div>
      <p class="mu sm mt">Mappa: OpenFreeMap · OpenMapTiles · dati © OpenStreetMap. Ricerca indirizzi: Nominatim. <a class="lnk" href="privacy.html" target="_blank" rel="noopener">Informativa privacy</a></p>`;
  }
};
const F = {
  edit: () => `<button class="btn" data-act="share">${ic('share')} Condividi missione</button>`,
  detail() {
    const m = byId(detailId); if (!m) return '';
    const rec = m.role === 'ricevuta', act = m.status === 'attiva';
    if (rec && act) return `<button class="btn" data-act="complete">${ic('check')} Missione completata</button>`;
    if (!rec && act) return `<button class="btn ghost" data-act="reshare">${ic('share')} Condividi di nuovo</button>`;
    if (rec && m.respCode) return `<button class="btn ghost" data-act="resendProof">${ic('share')} Invia di nuovo la prova</button>`;
    return '';
  }
};
const NAV0 = [['list', 'Missioni', 'list'], ['edit', 'Nuova', 'plus'], ['shop', 'Negozio', 'bag'], ['profile', 'Profilo', 'user']];
const navItems = () => MP.MP.enabled ? [NAV0[0], NAV0[1], ['group', 'Gruppo', 'users'], NAV0[2], NAV0[3]] : NAV0;

function renderHdr() {
  const L_ = lvl(myXp()), nm = (MP.loggedIn() && MP.MP.profile.nickname) || S.me.name || 'Giocatore';
  $('#hdr').innerHTML = `<div class="av">${esc(initial(nm))}</div><div class="hmeta"><div class="hname">${esc(nm)}</div><span class="tag">LV ${L_.l} · ${L_.title}</span></div>
    <div class="hheart" title="Cuori disponibili">${HEART}<span>${wallet()}</span></div>
    <button class="hbtn" data-act="go" data-v="profile" aria-label="Profilo">${ic('user')}</button>`;
  $('#lvlbar i').style.width = (L_.into / L_.need * 100) + '%';
  renderHUD();
}
function render() {
  const body = $('#body'), key = view + (detailId || '');
  const keep = body.dataset.view === key ? body.scrollTop : 0;
  renderHdr();
  body.innerHTML = V[view]();
  const changed = body.dataset.view !== key;
  body.dataset.view = view + (detailId || '');
  if (changed) { body.classList.add('fresh'); clearTimeout(body._fr); body._fr = setTimeout(() => body.classList.remove('fresh'), 700); }
  body.scrollTop = keep;
  $('#foot').innerHTML = F[view] ? F[view]() : '';
  const navOn = view === 'detail' ? 'list' : view === 'here' ? 'group' : view;
  $('#nav').classList.toggle('n5', MP.MP.enabled);
  $('#nav').innerHTML = navItems().map(([v, l, i]) => `<button class="${navOn === v ? 'on' : ''} ${v === 'edit' ? 'plus' : ''}" data-act="go" data-v="${v}">${ic(i)}<span>${l}</span></button>`).join('');
  refreshMap();
  setSheet(sheetI);
}
function go(v) {
  if (v === 'edit' && !draft) draft = newDraft();
  view = v; placeSel = null;
  if (v === 'here') startHerePoll(); else stopHerePoll();
  if (v !== 'detail') { detailId = null; sel = null; }
  if (!isDesk() && sheetI === 0) sheetI = 1;
  render();
  if (v === 'edit') { const o = curObj(); if (o.pos) focusOn(o.pos); }
}
function openMission(id) {
  const m = byId(id); if (!m) return;
  if (m.isNew && view !== 'detail') { m.isNew = false; save(); }
  view = 'detail'; detailId = id; placeSel = null;
  sel = {id, i: Math.max(0, m.objectives.findIndex(o => o.pos))};
  if (!isDesk() && sheetI === 0) sheetI = 1;
  render(); fitMission(m);
}
function selectObj(id, i) {
  const m = byId(id); if (!m) return;
  view = 'detail'; detailId = id; sel = {id, i}; placeSel = null;
  render(); focusOn(m.objectives[i].pos);
}

/* ================= BOTTOM SHEET (mobile) ================= */
let sheetI = 1;
function snaps() {
  const H = innerHeight;
  const min = $('#handle').offsetHeight + $('#hdr').offsetHeight + $('#lvlbar').offsetHeight + $('#foot').offsetHeight + $('#nav').offsetHeight + 2;
  return [min, Math.max(min + 60, Math.round(H * .34)), Math.round(H * .9)];
}
function setSheet(i) {
  sheetI = Math.max(0, Math.min(2, i));
  const pn = $('#panel');
  if (isDesk()) { pn.style.height = ''; document.documentElement.style.setProperty('--sh', '0px'); return; }
  const h = snaps()[sheetI];
  pn.style.height = h + 'px';
  document.documentElement.style.setProperty('--sh', h + 'px');
  setTimeout(placeCard, 320);
}
(() => {
  const h = $('#handle'), pn = $('#panel');
  let y0 = 0, h0 = 0, moved = 0, drag = false;
  h.addEventListener('pointerdown', e => { drag = true; moved = 0; y0 = e.clientY; h0 = pn.offsetHeight; pn.classList.add('drag'); try { h.setPointerCapture(e.pointerId); } catch (_) {} });
  h.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = y0 - e.clientY; moved = Math.max(moved, Math.abs(dy));
    const s = snaps(); pn.style.height = Math.max(s[0], Math.min(s[2], h0 + dy)) + 'px';
  });
  const end = () => {
    if (!drag) return; drag = false; pn.classList.remove('drag');
    if (moved < 6) return setSheet(sheetI === 2 ? 0 : sheetI + 1);
    const cur = pn.offsetHeight, s = snaps();
    let best = 0; s.forEach((v, i) => { if (Math.abs(v - cur) < Math.abs(s[best] - cur)) best = i; });
    setSheet(best);
  };
  h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
})();

/* ================= MODALE / TOAST / BANNER ================= */
let modalClose = null;
function modal(html, {onClose, locked} = {}) {
  $('#mbox').innerHTML = html;
  const m = $('#modal'); m.hidden = false; m.dataset.locked = locked ? '1' : '';
  modalClose = onClose || null;
}
function closeModal() {
  $('#modal').hidden = true; $('#mbox').innerHTML = '';
  const f = modalClose; modalClose = null; if (f) f();
}
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !$('#modal').dataset.locked) closeModal(); });
function ask(text, ok = 'Conferma', danger) {
  return new Promise(res => {
    let v = false;
    modal(`<p class="ask-t">${esc(text)}</p><div class="two mt"><button class="btn ghost sm" data-act="modalClose">Annulla</button><button class="btn sm ${danger ? 'danger' : ''}" id="askOk" ${danger ? 'style="background:var(--bad)"' : ''}>${esc(ok)}</button></div>`, {onClose: () => res(v)});
    $('#askOk').onclick = () => { v = true; closeModal(); };
  });
}
function toast(msg, cls = '') {
  const t = document.createElement('div'); t.className = 'toast ' + cls; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = 0; setTimeout(() => t.remove(), 320); }, 2600);
}
function banner(title, sub) {
  const b = document.createElement('div'); b.className = 'banner';
  b.innerHTML = `<b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}`;
  document.body.appendChild(b);
  setTimeout(() => { b.classList.add('out'); setTimeout(() => b.remove(), 400); }, 2800);
}
async function copyText(t, msg = 'Copiato') {
  try { await navigator.clipboard.writeText(t); }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0;top:0';
    document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (_) {} ta.remove();
  }
  toast(msg);
}

/* ================= EFFETTI A SCHERMO PIENO ================= */
const COIN_D = new Path2D('M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20z');
function confetti(cv, coins) {
  const c = cv.getContext('2d'), dpr = Math.min(2, devicePixelRatio || 1);
  const W = cv.width = innerWidth * dpr, H = cv.height = innerHeight * dpr;
  const hp = new Path2D(HEART_D), cols = coins ? ['#ffc83d', '#ffe08a', '#ff6fb5', '#ffffff', '#56e0ff'] : ['#ff6fb5', '#ff3d9a', '#ffffff', '#ffd1e8', '#b38cff'];
  const ps = Array.from({length: 90}, (_, i) => ({x: Math.random() * W, y: -Math.random() * H * .7 - 30, vx: (Math.random() - .5) * 2 * dpr, vy: (2 + Math.random() * 4) * dpr, r: Math.random() * 6, vr: (Math.random() - .5) * .15, s: (.6 + Math.random() * 1.1) * dpr, c: cols[Math.random() * cols.length | 0], coin: coins && i % 2 === 0}));
  const t0 = performance.now();
  (function f(t) {
    if (!cv.isConnected) return;
    c.clearRect(0, 0, W, H);
    for (const p of ps) {
      p.x += p.vx; p.y += p.vy; p.vy += .03 * dpr; p.r += p.vr;
      c.save(); c.translate(p.x, p.y); c.rotate(p.r);
      if (p.coin) { c.scale(p.s * Math.abs(Math.cos(t / 180 + p.r)) + .1, p.s); c.translate(-12, -12); c.fillStyle = '#ffc83d'; c.fill(COIN_D); c.strokeStyle = '#a86b00'; c.lineWidth = 2; c.stroke(COIN_D); }
      else { c.scale(p.s, p.s); c.translate(-12, -12); c.fillStyle = p.c; c.fill(hp); }
      c.restore();
    }
    if (t - t0 < 5500) requestAnimationFrame(f);
  })(t0);
}
function fx({kicker = '', t1 = 'Missione', t2 = 'Compiuta', sub = '', h = 0, credits = 0, lv = null}) {
  return new Promise(res => {
    const el = $('#fx');
    el.innerHTML = `<div class="fx-stripes"></div><div class="fx-flash"></div><canvas></canvas>
      <div class="fx-band"><div class="fx-kicker">${esc(kicker)}</div><div class="fx-title"><span>${esc(t1)}</span> <span>${esc(t2)}</span></div>
      ${sub ? `<div class="fx-sub">${esc(sub)}</div>` : ''}${h ? `<div class="fx-hearts">+${hearts(h)}</div>` : ''}${credits ? `<div class="fx-cr">${COIN}<span>+${credits}</span><small>crediti</small></div>` : ''}${lv ? `<div class="fx-lvl">Livello ${lv.l} · ${esc(lv.title)}</div>` : ''}</div>
      <div class="fx-tap">Tocca per continuare</div>`;
    el.className = ''; el.hidden = false;
    SFX.complete(); if (credits) setTimeout(() => SFX.credits(), 1100); if (lv) setTimeout(() => SFX.levelUp(), 1650);
    confetti(el.querySelector('canvas'), !!credits);
    try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate([60, 40, 140]); } catch (_) {}
    const t0 = Date.now(); let closed = false;
    const close = force => {
      if (closed || (!force && Date.now() - t0 < 1300)) return;
      closed = true; el.removeEventListener('click', onTap); el.classList.add('out');
      setTimeout(() => { el.hidden = true; el.innerHTML = ''; el.className = ''; res(); }, 350);
    };
    const onTap = () => close(false);
    el.addEventListener('click', onTap);
    setTimeout(() => close(true), 8000);
  });
}
function gate(kind) {
  return new Promise(res => {
    const el = $('#fx');
    const k = {m: 'Trasmissione in arrivo', r: 'Rapporto in arrivo', p: 'Buono in arrivo'}[kind];
    el.innerHTML = `<div class="fx-stripes"></div><div class="gate"><div class="radar"><i></i><i></i><i></i>${ic(kind === 'r' ? 'check' : kind === 'p' ? 'regalo' : 'pin', 'big')}</div><div class="fx-kicker">${k}</div><div class="gate-t">Tocca per aprire</div></div>`;
    el.className = ''; el.hidden = false;
    const go2 = () => { el.removeEventListener('click', go2); SFX.unlock(); el.hidden = true; el.innerHTML = ''; res(); };
    el.addEventListener('click', go2);
  });
}

/* ================= CONDIVISIONE ================= */
const baseUrl = () => { const p = (S.settings.publicUrl || '').trim(); return (p || location.href).split('#')[0]; };
const isLocalBase = () => !/^https?:/i.test(baseUrl()) || /^https?:\/\/(localhost|127\.|0\.0\.0\.0)/i.test(baseUrl());
const linkFor = (k, code) => `${baseUrl()}#${k}=${code}`;
function payM(m) {
  return {t: 'm', id: m.id, n: m.name, p: m.per, f: m.from || S.me.name, r: m.reward, c: m.createdAt,
    o: m.objectives.map(o => {
      const x = {g: o.goal, y: o.type};
      if (o.details) x.d = o.details;
      if (o.pos) { x.a = +(+o.pos.lat).toFixed(5); x.b = +(+o.pos.lng).toFixed(5); if (o.pos.label) x.l = o.pos.label; }
      return x;
    }),
    s: S.myRewards.map(r => [r.e, r.n, r.c])};
}
function openShare(o) {
  const local = isLocalBase();
  modal(`<div class="k">${esc(o.kicker || 'Condividi')}</div><div class="h2">${esc(o.title)}</div>${o.intro ? `<p class="mu">${esc(o.intro)}</p>` : ''}
    ${local ? `<div class="warn">${ic('alert')}<div>Stai usando l'app in locale: il link si apre solo se un amico ha l'app online. Imposta l'indirizzo pubblico nel <b>Profilo</b>, oppure manda il <b>codice</b>: un amico lo incolla in Profilo → Importa.</div></div>` : ''}
    <input class="in mono" readonly value="${esc(o.link)}" id="shLink" aria-label="Link">
    <div class="grid2">
      ${navigator.share ? `<button class="btn" id="shNative">${ic('share')} Condividi</button>` : ''}
      <a class="btn wa" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(o.text + '\n' + o.link)}">WhatsApp</a>
      <button class="btn ghost" id="shCopy">${ic('copy')} Copia link</button>
      <button class="btn ghost" id="shCode">${ic('copy')} Copia codice</button>
    </div>
    <p class="mu sm">Lunghezza del link: ${o.link.length.toLocaleString('it-IT')} caratteri${o.link.length > 30000 ? ' (lungo per via della foto: se un\'app lo taglia usa «Copia codice»)' : ''}.</p>
    <button class="btn txt" data-act="modalClose">Chiudi</button>`);
  $('#shLink').onclick = e => e.target.select();
  const nb = $('#shNative'); if (nb) nb.onclick = () => navigator.share({title: 'Rione', text: o.text, url: o.link}).catch(() => {});
  $('#shCopy').onclick = () => copyText(o.link, 'Link copiato');
  $('#shCode').onclick = () => copyText(o.code, 'Codice copiato');
}
async function shareMission(m) {
  const code = await pack(payM(m));
  getBackend().publishMission(m).catch?.(() => {});
  openShare({kicker: 'Missione pronta', title: 'Manda a ' + (m.per || 'un amico'), intro: 'Chi apre il link vede la missione sulla sua mappa, con la distanza da dove si trova.',
    text: `🎯 Nuova missione da ${m.from || S.me.name}: «${m.name}» (+${'♥'.repeat(m.reward)})`, link: linkFor('m', code), code: 'm=' + code});
}
async function shareDraft() {
  const d = draft;
  const bad = d.objectives.findIndex(o => !o.goal.trim());
  if (bad >= 0) { d.cur = bad; render(); toast('Scrivi l\'obiettivo' + (d.objectives.length > 1 ? ' ' + (bad + 1) : ''), 'err'); const g = $('#fGoal'); if (g) g.focus(); return; }
  if (!S.me.name) { await onboarding(); if (!S.me.name) return; }
  const m = {id: uid(), role: 'inviata', name: d.name.trim() || d.objectives[0].goal.trim(), per: d.per.trim() || S.me.partner || 'Amico', from: S.me.name, reward: d.reward,
    objectives: d.objectives.map(o => ({goal: o.goal.trim(), details: o.details.trim(), type: o.type, pos: o.pos})), status: 'attiva', createdAt: Date.now()};
  S.missions.unshift(m); S.stats.sent = (S.stats.sent || 0) + 1;
  if (!S.me.partner && d.per.trim()) S.me.partner = d.per.trim();
  draft = null; S.draft = null; save();
  view = 'detail'; detailId = m.id; sel = {id: m.id, i: Math.max(0, m.objectives.findIndex(o => o.pos))};
  render(); fitMission(m); SFX.blip();
  shareMission(m);
}
function shareResponse(m) {
  openShare({kicker: 'Prova inviata', title: 'Avvisa ' + (m.from || 'un amico'), intro: 'Manda il link: vedrà la missione compiuta' + (m.proof ? ' con la tua foto' : '') + ' e l\'ora di completamento.',
    text: `✅ Missione compiuta: «${m.name}»`, link: linkFor('r', m.respCode), code: 'r=' + m.respCode});
}

/* ================= COMPLETAMENTO (missioni di coppia) ================= */
function compressImage(file) {
  return new Promise((res, rej) => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      let max = 440, q = .62, out = '';
      const c = document.createElement('canvas');
      for (let i = 0; i < 10; i++) {
        const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        c.width = Math.max(1, Math.round(img.naturalWidth * sc)); c.height = Math.max(1, Math.round(img.naturalHeight * sc));
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        out = c.toDataURL('image/jpeg', q);
        if (out.length < 26000) break;
        if (q > .38) q -= .08; else max = Math.round(max * .82);
      }
      URL.revokeObjectURL(url); res(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('img')); };
    img.src = url;
  });
}
function completeFlow(m) {
  let photo = '';
  modal(`<div class="k">Missione completata?</div><div class="h2">${esc(m.name)}</div><p class="mu">Aggiungi una foto come prova (facoltativa) e conferma.</p>
    <label class="photo" id="phBox"><input type="file" accept="image/*" capture="environment" id="phIn" hidden><span id="phPh">${ic('camera')} Scatta o scegli una foto</span><img id="phImg" alt="" hidden></label>
    <div class="fld"><label class="k" for="phNote">Messaggio <span class="opt">opzionale</span></label><input class="in" id="phNote" maxlength="120" placeholder="Fatto! Mi devi un caffè"></div>
    <button class="btn" id="phOk">${ic('check')} Conferma</button><button class="btn txt" data-act="modalClose">Annulla</button>`);
  $('#phIn').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    $('#phPh').textContent = 'Compressione…';
    try {
      photo = await compressImage(f);
      const im = $('#phImg'); im.src = photo; im.hidden = false; $('#phPh').hidden = true;
    } catch (_) { photo = ''; $('#phPh').textContent = 'Foto non leggibile, riprova'; }
  };
  $('#phOk').onclick = () => { const note = $('#phNote').value.trim(); closeModal(); doComplete(m, photo, note); };
}
async function doComplete(m, photo, note) {
  SFX.unlock();
  const before = lvl(S.wallet.xp).l;
  m.status = 'completata'; m.completedAt = Date.now(); m.proof = photo; m.note = note; m.done = m.objectives.map(() => true); m.isNew = false;
  const crd = m.reward * CR_PER_HEART;
  S.wallet.earned += m.reward; S.wallet.xp += m.reward * XP_PER_HEART; S.wallet.credits += crd; S.wallet.creditsEarned += crd;
  S.completions.push({kind: 'missione', missionId: m.id, credits: crd, hearts: m.reward, at: m.completedAt});
  const after = lvl(S.wallet.xp);
  const payload = {t: 'r', id: m.id, by: S.me.name || 'Un amico', at: m.completedAt, h: m.reward};
  if (photo) payload.ph = photo;
  if (note) payload.nt = note;
  m.respCode = await pack(payload);
  save(); render();
  getBackend().recordCompletion({kind: 'missione', missionId: m.id, credits: crd, hearts: m.reward, at: m.completedAt}).catch?.(() => {});
  await fx({kicker: 'Obiettivo raggiunto', sub: `«${m.name}» per ${m.from}`, h: m.reward, credits: crd, lv: after.l > before ? after : null});
  shareResponse(m);
}

/* ================= NEGOZIO ================= */
async function buy(i) {
  const r = S.partnerRewards[i]; if (!r) return;
  if (wallet() < r.c) return toast('Cuori insufficienti', 'err');
  if (!await ask(`Riscattare «${r.n}» per ${r.c} ♥?`, 'Riscatta')) return;
  S.wallet.spent += r.c;
  const rec = {id: uid(), n: r.n, c: r.c, e: r.e || '🎁', at: Date.now()};
  rec.code = await pack({t: 'p', id: rec.id, by: S.me.name || 'Un amico', n: r.n, c: r.c, e: rec.e, at: rec.at});
  S.purchases.unshift(rec); save(); render(); SFX.coin();
  sharePurchase(rec);
}
function sharePurchase(p) {
  openShare({kicker: 'Premio riscattato', title: p.e + ' ' + p.n, intro: 'Manda il buono a un amico: lo vedrà nella sua app.', text: `🎁 Ho riscattato «${p.n}» (${p.c}♥)`, link: linkFor('p', p.code), code: 'p=' + p.code});
}

/* ================= LINK IN ARRIVO ================= */
function recvMission(d) {
  const id = str(d.id, 40); if (!id) return toast('Missione non valida', 'err');
  let m = byId(id);
  if (m && m.role === 'inviata') { openMission(id); toast('È una tua missione: il link funziona!'); return; }
  if (!m) {
    m = {id, role: 'ricevuta', name: str(d.n, 40) || 'Missione', per: str(d.p, 24), from: str(d.f, 24) || 'Amico', reward: clampR(d.r),
      createdAt: +d.c || Date.now(), receivedAt: Date.now(), status: 'attiva', done: [], isNew: true,
      objectives: (Array.isArray(d.o) ? d.o : []).slice(0, 12).map(o => ({goal: str(o.g, 60) || 'Obiettivo', details: str(o.d, 160), type: TYPE_KEYS.includes(o.y) ? o.y : 'amore',
        pos: validLL(o.a, o.b) ? {lat: +o.a, lng: +o.b, label: str(o.l, 90)} : null}))};
    if (!m.objectives.length) m.objectives = [{goal: m.name, details: '', type: 'amore', pos: null}];
    S.missions.unshift(m);
  }
  if (Array.isArray(d.s)) {
    S.partnerRewards = d.s.slice(0, 40).filter(Array.isArray).map(r => ({e: str(r[0], 4) || '🎁', n: str(r[1], 40), c: Math.max(1, Math.min(99, Math.round(+r[2]) || 1))})).filter(r => r.n);
    S.partnerRewardsFrom = m.from;
  }
  if (!S.me.partner) S.me.partner = m.from;
  save();
  view = 'detail'; detailId = id; sel = {id, i: Math.max(0, m.objectives.findIndex(o => o.pos))}; placeSel = null;
  if (!isDesk() && sheetI === 0) sheetI = 1;
  render(); fitMission(m);
  SFX.incoming(); banner('Nuova missione', `${m.from} ti ha assegnato «${m.name}»`);
  if (!S.me.name) setTimeout(onboarding, 3000);
}
async function recvReport(d) {
  const m = byId(str(d.id, 40)), ph = validImg(d.ph) ? d.ph : '', by = str(d.by, 24) || 'Un amico', nt = str(d.nt, 120);
  if (!m || m.role !== 'inviata') {
    modal(`<div class="k">Rapporto</div><div class="h2">Missione compiuta</div><p class="mu">${esc(by)} ha completato una missione che non è salvata su questo dispositivo.</p>${ph ? `<img class="proof-img" src="${ph}" alt="Foto prova">` : ''}${nt ? `<p class="note">“${esc(nt)}”</p>` : ''}<p class="mu sm">${fmtDate(+d.at)}</p><button class="btn" data-act="modalClose">OK</button>`);
    return;
  }
  const already = m.status === 'completata';
  m.status = 'completata'; m.completedAt = +d.at || Date.now(); m.proof = ph; m.note = nt; m.by = by;
  if (!already) S.stats.heartsGiven += m.reward;
  save();
  view = 'detail'; detailId = m.id; sel = null; placeSel = null; render();
  if (already) toast('Missione già segnata come compiuta');
  else await fx({kicker: by + ' ce l\'ha fatta', sub: `«${m.name}» · ${fmtDate(m.completedAt)}`, h: m.reward});
}
function recvRedeem(d) {
  const id = str(d.id, 40), r = {id, by: str(d.by, 24) || 'Un amico', n: str(d.n, 40), c: Math.max(0, +d.c || 0), e: str(d.e, 4) || '🎁', at: +d.at || Date.now(), done: false};
  if (!r.n) return toast('Buono non valido', 'err');
  if (!S.redeems.some(x => x.id === id)) { S.redeems.unshift(r); save(); }
  SFX.coin(); view = 'shop'; render();
  modal(`<div class="center"><div class="bigemoji">${esc(r.e)}</div><div class="k">Buono riscattato</div><div class="h2">${esc(r.n)}</div><p class="mu">${esc(r.by)} ha speso ${r.c} ♥ per questo premio. Tocca a te!</p><button class="btn" data-act="modalClose">Ricevuto</button></div>`);
}
async function handleCode(k, code, gated = true) {
  let d;
  try { d = await unpack(code); }
  catch (e) { toast(e.message === 'Browser troppo vecchio' ? 'Aggiorna il browser per aprire questo link' : 'Link non valido o incompleto', 'err'); return; }
  if (!d || d.t !== k) return toast('Codice non riconosciuto', 'err');
  if (!$('#modal').hidden) closeModal();
  if (gated) await gate(k);
  if (k === 'm') recvMission(d); else if (k === 'r') await recvReport(d); else recvRedeem(d);
}
function parseCode(text) {
  const mt = String(text || '').match(/(?:^|[#&?\s])(m|r|p)=([A-Za-z0-9_-]{4,})/);
  return mt ? [mt[1], mt[2]] : null;
}
function readHash() {
  const x = parseCode(location.hash.replace(/^#/, ' '));
  if (!x) return null;
  try { history.replaceState(null, '', location.href.split('#')[0]); } catch (e) { location.hash = ''; }
  return x;
}

/* ================= ONBOARDING ================= */
function onboarding() {
  return new Promise(res => {
    modal(`<div class="ob-brand"><img src="icons/icon-192.png" alt="" width="56" height="56"><div><div class="k">Benvenuto in</div><div class="h1 pk">Rione</div></div></div>
      <p class="mu">Il tuo quartiere diventa un open world. Vai nei posti veri e completa missioni per guadagnare crediti. Nei locali aderenti fai check-in col QR al bancone: crediti pieni, offerte, quiz a squadre e sfide con chi è lì.</p>
      <ul class="obl"><li><i>${ic('pin')}</i><span><b>Missioni nei posti veri</b>bar, parchi, negozi: arrivi e incassi crediti</span></li><li><i>${ic('users')}</i><span><b>Gruppi e quiz nei locali</b>crediti doppi insieme, sfide, classifiche</span></li><li><i>${ic('share')}</i><span><b>Premi dai locali</b>spendi i crediti in offerte vere al bancone</span></li></ul>
      <div class="fld"><label class="k" for="obN">Come ti chiamano?</label><input class="in" id="obN" maxlength="24" placeholder="Il tuo nome o soprannome" value="${esc(S.me.name)}"></div>
      <button class="btn" id="obOk">Inizia</button>`, {onClose: res, locked: true});
    const ok = () => {
      const n = $('#obN').value.trim(); if (!n) { $('#obN').focus(); return; }
      S.me.name = n;
      save(); closeModal(); render(); SFX.unlock(); if (MP.MP.enabled) MP.autoGuest();
    };
    $('#obOk').onclick = ok;
    $('#mbox').addEventListener('keydown', e => { if (e.key === 'Enter') ok(); });
    setTimeout(() => { const i = $('#obN'); if (i && !i.value) i.focus(); }, 300);
  });
}

/* ================= EVENTI ================= */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, v = b.dataset.v, i = +b.dataset.i, id = b.dataset.id;
  const m = detailId ? byId(detailId) : null;
  if (a.startsWith('mp:')) { if (MP.MP.enabled) await MP.handle(a, b); return; }
  switch (a) {
    case 'go': go(v); break;
    case 'tab': listTab = v; render(); break;
    case 'open': openMission(id); break;
    case 'openPM': selectPlaceMission(id); if (!isDesk() && sheetI === 2) setSheet(1); break;
    case 'closeCard': sel = null; placeSel = null; hideCard(); refreshMap(); break;
    case 'modalClose': closeModal(); break;
    case 'scan': scan(); break;
    case 'takePlace': if (placeSel && placeSel.place) takePlace(placeSel.place); break;
    case 'missionHere': if (placeSel && placeSel.place) {
      const pl = placeSel.place;
      if (!draft) draft = newDraft();
      const o = curObj();
      o.pos = {lat: pl.lat, lng: pl.lng, label: pl.name, placeId: pl.id};
      o.type = CAT_TYPE[pl.cat] || o.type;
      if (!o.goal) o.goal = ((CATS[pl.cat] || CATS.monumento).t[0]).replace('{n}', pl.name).slice(0, 60);
      S.draft = draft; save(); placeSel = null; go('edit'); if (!isDesk() && sheetI < 1) setSheet(1);
    } break;
    case 'donePM': { const pm = S.placeMissions.find(x => x.id === id); if (pm && inRange(pm)) completePlace(pm, false); break; }
    case 'hereTest': { const pm = S.placeMissions.find(x => x.id === id); if (pm && (gpsTest || !userPos)) completePlace(pm, true); break; }
    case 'type': curObj().type = v; saveDraft(); SFX.click(); render(); break;
    case 'rew': draft.reward = +v; saveDraft(); SFX.click(); render(); break;
    case 'otab': draft.cur = i; render(); if (curObj().pos) focusOn(curObj().pos); break;
    case 'addObj': draft.objectives.push(newObj()); draft.cur = draft.objectives.length - 1; saveDraft(); render(); setTimeout(() => { const g = $('#fGoal'); if (g) g.focus(); }, 50); break;
    case 'delObj': draft.objectives.splice(draft.cur, 1); draft.cur = Math.max(0, draft.cur - 1); saveDraft(); render(); break;
    case 'resetDraft': if (await ask('Svuotare la bozza?', 'Svuota', true)) { draft = newDraft(); S.draft = draft; save(); render(); } break;
    case 'pick': {
      const x = results[i]; if (!x) break;
      const o = curObj(); o.pos = {lat: +(+x.lat).toFixed(6), lng: +(+x.lon).toFixed(6), label: shortLabel(x)};
      results = []; saveDraft(); render(); focusOn(o.pos, 16.5); break;
    }
    case 'clearPos': curObj().pos = null; saveDraft(); render(); break;
    case 'usePos': if (userPos) { const o = curObj(); o.pos = {lat: +userPos[0].toFixed(6), lng: +userPos[1].toFixed(6), label: 'La mia posizione'}; saveDraft(); render(); focusOn(o.pos, 16.5); labelPos(o); } break;
    case 'share': shareDraft(); break;
    case 'reshare': if (m) shareMission(m); break;
    case 'resendProof': if (m) shareResponse(m); break;
    case 'toggleObj': if (m) {
      m.done = m.done || []; m.done[i] = !m.done[i]; m.isNew = false; save(); SFX.click(); render();
      if (m.done[i] && m.objectives.every((_, k) => m.done[k]) && m.objectives.length > 1) toast('Tutti gli obiettivi fatti: completa la missione!');
    } break;
    case 'showObj': if (m) { sel = {id: m.id, i}; placeSel = null; refreshMap(); focusOn(m.objectives[i].pos, 16.5); if (!isDesk() && sheetI === 2) setSheet(1); } break;
    case 'complete': if (m) completeFlow(m); break;
    case 'del': if (await ask('Eliminare questa missione?', 'Elimina', true)) { S.missions = S.missions.filter(x => x.id !== id); save(); go('list'); } break;
    case 'buy': buy(i); break;
    case 'resendBuy': { const p = S.purchases.find(x => x.id === id); if (p) sharePurchase(p); break; }
    case 'redeemDone': { const r = S.redeems.find(x => x.id === id); if (r) { r.done = !r.done; save(); render(); } break; }
    case 'addRw': {
      const n = $('#rwN').value.trim(), c = Math.max(1, Math.min(99, Math.round(+$('#rwC').value) || 1)), em = $('#rwE').value.trim() || '🎁';
      if (!n) { $('#rwN').focus(); break; }
      S.myRewards.push({id: uid(), e: em, n, c}); save(); render(); toast('Premio aggiunto: partirà con la prossima missione'); break;
    }
    case 'delRw': S.myRewards = S.myRewards.filter(r => r.id !== id); save(); render(); break;
    case 'import': {
      const x = parseCode($('#impT').value);
      if (!x) { toast('Nessun codice trovato nel testo', 'err'); break; }
      handleCode(x[0], x[1], false); break;
    }
    case 'install': if (installEvt) { installEvt.prompt(); try { await installEvt.userChoice; } catch (_) {} installEvt = null; render(); } break;
    case 'export': {
      const blob = new Blob([JSON.stringify(S, null, 1)], {type: 'application/json'});
      const u = URL.createObjectURL(blob), l = document.createElement('a');
      l.href = u; l.download = 'rione-backup.json'; document.body.appendChild(l); l.click(); l.remove();
      setTimeout(() => URL.revokeObjectURL(u), 2000); break;
    }
    case 'reset':
      if (await ask('Cancellare missioni, cuori, crediti e impostazioni?', 'Azzera', true)) { resetAll(); location.reload(); }
      break;
  }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.f && draft) { draft[t.dataset.f] = t.value; saveDraft(); updateDraftCard(); }
  else if (t.dataset.o && draft) { curObj()[t.dataset.o] = t.value; saveDraft(); updateDraftCard(); }
  else if (t.id === 'fSearch' && t.value.trim().length < 3) { const bx = $('#results'); if (bx) bx.innerHTML = ''; }
  // niente ricerca mentre si scrive: la policy di Nominatim vieta l'autocompletamento
});
document.addEventListener('keydown', e => {
  if (e.target.id === 'fSearch' && e.key === 'Enter') { e.preventDefault(); queueSearch(e.target.value, true); }
  if (e.key === 'Escape' && !$('#modal').hidden && !$('#modal').dataset.locked) closeModal();
});
document.addEventListener('change', e => {
  if (e.target.dataset.mp) { MP.change(e.target); return; }
  const t = e.target, path = t.dataset.s; if (!path) return;
  const [a, b] = path.split('.');
  S[a][b] = t.type === 'checkbox' ? t.checked : t.value.trim();
  save();
  if (path === 'settings.threeD') apply3D(t.checked);
  if (path === 'settings.poiLabels' && mapReady) setPlaceLabels(map, t.checked);
  if (path === 'settings.sound' && t.checked) SFX.blip();
  if (path === 'settings.demo') { if (!t.checked) S.placeMissions = S.placeMissions.filter(pm => !pm.demo); save(); loadSponsored(); refreshMap(); }
  renderHdr();
  if (path === 'settings.publicUrl') render();
});
function updateDraftCard() {
  if (view !== 'edit' || !map) return;
  const o = curObj();
  if (o.pos) { $('#card').innerHTML = cardDraft(); placeCard(); }
}
window.addEventListener('hashchange', () => { const x = readHash(); if (x) handleCode(x[0], x[1], false); });
window.addEventListener('resize', () => { setSheet(sheetI); placeCard(); });
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (view === 'profile') render(); });

/* ================= HUD: pulsanti ================= */
$('#locBtn').innerHTML = ic('locate');
$('#locBtn').onclick = locate;
$('#scanBtn').innerHTML = ic('radar');
$('#scanBtn').onclick = scan;
$('#b3d').innerHTML = `${ic('cube')}<b>3D</b>`;
$('#b3d').onclick = () => { S.settings.threeD = !S.settings.threeD; save(); apply3D(S.settings.threeD); };
$('#compass').onclick = () => map && map.easeTo({bearing: 0, duration: 500});
$('#hCr .coin-slot').innerHTML = COIN;
$('#hHearts i').innerHTML = HEART;

/* ================= PWA ================= */
function setupPWA() {
  if ('serviceWorker' in navigator && /^https:|^http:\/\/(localhost|127\.)/.test(location.href)) {
    addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
}

/* ================= AVVIO ================= */
// pulizia: contratti più vecchi di 24 ore
S.placeMissions = S.placeMissions.filter(pm => Date.now() - pm.createdAt < 24 * 3600e3);
initMap();
setupPWA();
render();
setSheet(1);
startGeo();
updateCompass();
const incoming = readHash();
if (incoming) { focused = true; handleCode(incoming[0], incoming[1], true); }
else {
  const act = S.missions.filter(m => m.status === 'attiva').flatMap(m => m.objectives.filter(o => o.pos).map(o => o.pos));
  if (act.length) setTimeout(() => fitPositions(act), 400);
  if (!S.me.name) onboarding();
}
// Multigiocatore: si accende solo se js/config.js ha supabaseUrl + anonKey
const mpCtx = {
  map: () => map, userPos: () => (gpsTest ? null : userPos), toast, banner, fx, modal, closeModal, ask, prompt: promptText, openShare, SFX,
  render, renderHUD: () => renderHdr(), myName: () => S.me.name, go, focusOn, visiblePlaces, baseUrl, view: () => view,
  selectedPlace: () => placeSel ? (placeSel.place || (placeSel.pm && {id: placeSel.pm.placeId, name: placeSel.pm.name, cat: placeSel.pm.cat, lat: placeSel.pm.lat, lng: placeSel.pm.lng})) : null,
  refreshCard: () => { if (placeSel && view !== 'edit') refreshMap(); },
  renderIfView: vs => {
    const ae = document.activeElement;
    if (ae && $('#body').contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)) return;   // non disturbare chi sta scrivendo
    if (vs.includes(view)) render();
  }
};
// modalità demo spenta: niente missioni sul locale finto
if (!S.settings.demo) S.placeMissions = S.placeMissions.filter(pm => !pm.demo);
MP.initMP(mpCtx).then(on => { if (on) { render(); if (location.hash === '' && MP.MP.pendingJoin) go('group'); if (S.me.name) MP.autoGuest(); } });
// API di debug per i test automatici (nessun effetto in uso normale)
window.__missioni = {S, get map() { return map; }, get ready() { return mapReady; }, refreshContracts, completePlace, selectPlace, selectPlaceMission, fx, visiblePlaces, render, go, MP: MP.MP, mpRefresh: MP.refresh, get userPos() { return userPos; }, get view() { return view; }, hereRefresh: () => refreshHere(true), loadSponsored, get sponsored() { return sponsoredList; }};
