// Multigiocatore (fase 2): account, gruppi con ruoli, amici sulla mappa, presenza nei posti, missioni di gruppo.
// Attivo SOLO se js/config.js contiene supabaseUrl + anonKey; altrimenti l'app resta locale.
import {CONFIG} from './config.js';
import {useBackend} from './store.js';
import {ic, COIN, cr} from './icons.js';
import {CATS, distM} from './places.js';
import {hasCloud, features} from './rest.js';
import {handleLive, safetyBtn, blocksSection, refreshHere, resetHere, stopHerePoll, notReady} from './live.js';

export const ROLES = [['amico', 'Amico'], ['amica', 'Amica'], ['fidanzata', 'Fidanzata'], ['fidanzato', 'Fidanzato'], ['moglie', 'Moglie'], ['marito', 'Marito'],
  ['padre', 'Padre'], ['madre', 'Madre'], ['fratello', 'Fratello'], ['sorella', 'Sorella'], ['figlio', 'Figlio'], ['figlia', 'Figlia'], ['altro', 'Altro…']];
const ROLE_LABEL = Object.fromEntries(ROLES);
export const AVATARS = ['🦊', '🐺', '🐻', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐲', '👻', '🤖', '👽', '🌸', '🔥', '⚡', '🌙', '⭐', '🍀', '🍕', '☕', '🎮', '🎧', '🛵', '⚽', '🎯', '💎', '🦋'];
const SEND_MIN_MS = 12000, SEND_MOVE_M = 25, ONLINE_MS = 2 * 60e3, DWELL_MS = 90e3, ENTER_M = 50, LEAVE_M = 120;

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const hue = id => { let h = 0; for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const roleText = m => m.role ? (m.role === 'altro' ? (m.custom_label || 'Altro') : ROLE_LABEL[m.role]) : '';
export function ago(t) {
  if (!t) return '';
  const s = (Date.now() - new Date(t).getTime()) / 1000;
  if (s < 90) return 'ora';
  if (s < 3600) return `${Math.round(s / 60)} min fa`;
  if (s < 86400) return `${Math.round(s / 3600)} h fa`;
  return new Date(t).toLocaleDateString('it-IT', {day: 'numeric', month: 'short'});
}
export const avatarHTML = (av, id, cls = '') => `<span class="mav ${cls}" style="--h:${hue(id || av)}">${esc(av || '🙂')}</span>`;

export const MP = {
  enabled: false, be: null, session: null, uid: null, profile: null, needProfile: false,
  groups: [], missions: [], doneMissions: new Set(), here: [], herePlace: null, hereInfo: null,
  sentEmail: '', busy: false, live: 'off', pendingJoin: null, err: '',
  feat: {}, hereVerified: false, pendingQR: null, connecting: false, connErr: ''
};
export const ctx = () => C;
let C = null;                         // contesto passato da app.js
const friendMarkers = new Map();
let lastSent = null, dwell = null, pollT = null, refreshT = null, unsub = null;

/* ================= AVVIO ================= */
export async function initMP(c) {
  C = c;
  const m = location.hash.match(/[#&]g=([A-Za-z0-9]{6})/);
  if (m) { MP.pendingJoin = m[1].toUpperCase(); try { localStorage.setItem('missioni.pj', MP.pendingJoin); history.replaceState(null, '', location.href.split('#')[0]); } catch (_) {} }
  else { try { MP.pendingJoin = localStorage.getItem('missioni.pj') || null; } catch (_) {} } // sopravvive al link di accesso via email
  // QR del locale: /rione/?v=<token>
  try {
    const u = new URL(location.href), t = u.searchParams.get('v');
    if (t && /^[a-f0-9]{16,40}$/i.test(t)) {
      MP.pendingQR = t.toLowerCase(); localStorage.setItem('missioni.qr', JSON.stringify({t: MP.pendingQR, at: Date.now()}));
      u.searchParams.delete('v'); history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
    } else {
      const q = JSON.parse(localStorage.getItem('missioni.qr') || 'null');
      if (q && Date.now() - q.at < 30 * 60e3) MP.pendingQR = q.t; else localStorage.removeItem('missioni.qr');
    }
  } catch (_) {}
  if (!hasCloud()) {                                               // modalità locale
    if (MP.pendingJoin || MP.pendingQR) C.toast('Il gioco online non è attivo su questa versione', 'err');
    return false;
  }
  MP.enabled = true;
  features().then(f => { MP.feat = f || {}; C.render(); });
  // supabase-js (≈190 KB) si carica solo se serve: account già aperto, invito, QR, ritorno dal link email
  let hasAuth = false; try { hasAuth = !!localStorage.getItem('missioni.auth'); } catch (_) {}
  const fromLink = /access_token=|refresh_token=|error_description=/.test(location.hash) || /[?&]code=/.test(location.search);
  if (hasAuth || fromLink || MP.pendingJoin || MP.pendingQR) await connect();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && MP.be) { heartbeat(false); refreshAll(); } });
  return true;
}
let connP = null;
export function connect() {
  if (connP) return connP;
  MP.connecting = true; MP.connErr = '';
  connP = (async () => {
    const cfg = window.__MISSIONI_CONFIG__ || CONFIG;
    const {createSupabaseBackend} = await import('./supabase.js');
    MP.be = await createSupabaseBackend(cfg);
    useBackend(MP.be);
    MP.be.onAuth((ev, session) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT' || ev === 'TOKEN_REFRESHED' || ev === 'INITIAL_SESSION') setSession(session); });
    try { await setSession(await MP.be.session()); } catch (e) { console.warn('[mp]', e); }
  })().catch(e => { console.warn('[mp] backend non disponibile', e); MP.connErr = 'Connessione al gioco online non riuscita: riprova.'; connP = null; })
    .finally(() => { MP.connecting = false; C.render(); });
  return connP;
}
async function setSession(session) {
  const uid = session && session.user ? session.user.id : null;
  if (uid === MP.uid && MP.profile) return;
  MP.session = session; MP.uid = uid;
  if (!uid) { MP.profile = null; MP.groups = []; clearFriends(); stopLive(); C.render(); if (MP.pendingQR && !MP.qrAsked) { MP.qrAsked = true; C.go('group'); } return; }
  try { MP.profile = await MP.be.myProfile(uid); } catch (e) { MP.profile = null; }
  MP.needProfile = !MP.profile;
  if (MP.profile) await afterProfile();
  C.render();
}
async function afterProfile() {
  if (MP.pendingJoin) {
    const code = MP.pendingJoin; MP.pendingJoin = null; try { localStorage.removeItem('missioni.pj'); } catch (_) {}
    try { await MP.be.joinGroup(code); C.toast('Sei entrato nel gruppo'); C.go('group'); } catch (e) { C.toast(e.message, 'err'); }
  }
  heartbeat(true);
  await refreshAll();
  startLive();
  if (MP.pendingQR) qrCheckin();
}
/* ================= CHECK-IN COL QR ================= */
const waitPos = ms => new Promise(res => { const t0 = Date.now(); (function w() { const p = C.userPos(); if (p || Date.now() - t0 > ms) return res(p); setTimeout(w, 400); })(); });
export async function qrCheckin() {
  if (!MP.pendingQR || !loggedIn() || MP.qrBusy) return;
  MP.qrBusy = true;
  try {
    const pos = C.userPos() || (C.toast('Check-in col QR: attendo il GPS…'), await waitPos(25000));
    if (!pos) { C.toast('Serve il GPS per il check-in col QR: attivalo e riprova', 'err'); MP.qrFail = 'gps'; C.render(); return; }
    let r;
    try { r = await MP.be.qrCheckin(MP.pendingQR, pos[0], pos[1]); }
    catch (e) {
      if (notReady(e)) { clearQR(); C.toast('Il check-in col QR non è ancora attivo: entra dal posto sulla mappa', 'err'); return; }
      if (/non valido|non attivo|scaduto/i.test(e.message)) clearQR();
      MP.qrFail = e.message; C.toast(e.message, 'err'); C.render(); return;
    }
    clearQR();
    MP.herePlace = {id: r.place_id, name: r.name, lat: r.lat, lng: r.lng, cat: r.cat, venueId: r.venue_id, verified: true};
    MP.hereVerified = true; resetHere();
    if (r.total != null) { MP.profile.credits = r.total; MP.profile.xp = r.xp; }
    try { MP.here = await MP.be.whoIsHere(); } catch (_) {}
    C.go('here'); C.focusOn({lat: r.lat, lng: r.lng}, 17);
    await C.fx({kicker: 'Check-in col QR', t1: 'Sei', t2: 'Dentro', sub: r.name + (r.cooldown ? ' · crediti già presi oggi qui' : r.capped ? ' · limite crediti di oggi raggiunto' : r.mult_group > 1 ? ' · col gruppo ×2' : ''), credits: r.credits});
    C.renderHUD(); scheduleRefresh(300);
  } finally { MP.qrBusy = false; }
}
function clearQR() { MP.pendingQR = null; MP.qrFail = ''; try { localStorage.removeItem('missioni.qr'); } catch (_) {} }
// manda la posizione attuale anche da fermi (ogni ~60 s) così "online" e la presenza nel posto restano vivi
function heartbeat(force) {
  const pos = C.userPos();
  if (!loggedIn() || !pos || document.visibilityState !== 'visible') return;
  if (force || !lastSent || Date.now() - lastSent.t > 60000) { if (force) lastSent = null; onPos(pos[0], pos[1], null, null, true); }
}
export const loggedIn = () => !!(MP.enabled && MP.uid && MP.profile);

/* ================= DATI ================= */
async function refreshAll() {
  if (!loggedIn()) return;
  try {
    const [groups, missions, done] = await Promise.all([MP.be.overview(), MP.be.groupMissions(), MP.be.myMissionCompletions(MP.uid)]);
    MP.groups = groups || []; MP.missions = missions || []; MP.doneMissions = new Set((done || []).map(d => d.mission_id));
    const me = allMembers().find(m => m.user_id === MP.uid);
    if (me && me.place_id) { if (!MP.herePlace || MP.herePlace.id !== me.place_id) MP.herePlace = {id: me.place_id, name: me.place_name}; }
    else if (me && !me.place_id) MP.herePlace = null;
    if (MP.herePlace) MP.here = await MP.be.whoIsHere(); else { MP.here = []; resetHere(); }
    const meHere = MP.here.find(h => h.is_me); MP.hereVerified = !!(meHere && meHere.verified);
    MP.err = '';
  } catch (e) { MP.err = e.message; console.warn('[mp] refresh', e); }
  drawFriends(); C.refreshCard(); C.renderIfView(['group', 'list', 'here']); C.renderHUD();
}
const scheduleRefresh = (ms = 700) => { clearTimeout(refreshT); refreshT = setTimeout(refreshAll, ms); };
function startLive() {
  stopLive();
  unsub = MP.be.subscribe(ev => {
    if (ev.status) { MP.live = ev.status === 'SUBSCRIBED' ? 'realtime' : 'polling'; return; }
    scheduleRefresh();
  });
  // rete di sicurezza: aggiorna comunque ogni 15 s mentre l'app è aperta (anche se il realtime non va)
  pollT = setInterval(() => { if (document.visibilityState === 'visible') { heartbeat(false); refreshAll(); } }, 15000);
}
function stopLive() { if (unsub) unsub(); unsub = null; clearInterval(pollT); pollT = null; }
export function allMembers() {
  const seen = new Map();
  for (const g of MP.groups) for (const m of g.members || []) if (!seen.has(m.user_id)) seen.set(m.user_id, m);
  return [...seen.values()];
}
const peersAt = placeId => allMembers().filter(m => m.user_id !== MP.uid && m.place_id === placeId);

/* ================= POSIZIONE (solo in primo piano, a intervalli) ================= */
export function onPos(lat, lng, acc, heading, beat) {
  if (!loggedIn() || document.visibilityState !== 'visible') return;
  const now = Date.now();
  const moved = lastSent ? distM([lastSent.lat, lastSent.lng], [lat, lng]) : Infinity;
  if (!MP.profile.ghost && (!lastSent || (beat && now - lastSent.t > 55000) || (now - lastSent.t >= SEND_MIN_MS && moved >= 5) || (moved >= SEND_MOVE_M && now - lastSent.t >= 4000))) {
    lastSent = {t: now, lat, lng};
    MP.be.pushLocation(lat, lng, acc || null, Number.isFinite(heading) ? heading : null)
      .then(r => { if (r && r.presence === false && MP.herePlace) { MP.herePlace = null; MP.here = []; MP.hereVerified = false; resetHere(); C.toast('Sei uscito dal posto'); C.refreshCard(); C.renderIfView(['here']); } })
      .catch(e => console.warn('[mp] posizione', e.message));
  }
  // uscita dal posto
  if (MP.herePlace && MP.herePlace.lat != null && distM([lat, lng], [MP.herePlace.lat, MP.herePlace.lng]) > (MP.herePlace.manual ? 250 : LEAVE_M)) {
    MP.herePlace = null; MP.here = []; MP.hereVerified = false; resetHere(); MP.be.checkout().catch(() => {}); C.refreshCard(); C.renderIfView(['here']);
  }
  // ingresso automatico: fermo da ~90 s entro 50 m da un posto
  if (!dwell || distM([dwell.lat, dwell.lng], [lat, lng]) > 30) dwell = {t: now, lat, lng};
  else if (now - dwell.t > DWELL_MS && !MP.herePlace && !MP.busy) {
    const near = C.visiblePlaces().map(p => ({p, d: distM([lat, lng], [p.lat, p.lng])})).filter(x => x.d <= ENTER_M).sort((a, b) => a.d - b.d)[0];
    if (near) { dwell.t = now + 10 * 60e3; checkin(near.p, false, true); }
  }
}

/* ================= PRESENZA NEI POSTI ================= */
export async function checkin(pl, manual, quiet) {
  const pos = C.userPos();
  if (!pos) { C.toast('Serve la posizione GPS per entrare in un posto', 'err'); return false; }
  MP.busy = true;
  try {
    const r = await MP.be.checkin(pl, pos[0], pos[1], manual);
    if (!MP.herePlace || MP.herePlace.id !== pl.id) resetHere();
    MP.herePlace = {id: pl.id, name: pl.name, lat: pl.lat, lng: pl.lng, cat: pl.cat, manual: !!manual};
    MP.here = await MP.be.whoIsHere();
    const meHere = MP.here.find(h => h.is_me); MP.hereVerified = !!(meHere && meHere.verified);
    if (!quiet || r.here > 1) C.toast(r.here > 1 ? `Sei dentro ${pl.name}: ${r.here - 1} ${r.here - 1 === 1 ? 'altro giocatore' : 'altri giocatori'} qui` : `Sei dentro ${pl.name}`);
    C.SFX.blip();
    scheduleRefresh(300);
    return true;
  } catch (e) { if (!quiet) C.toast(e.message, 'err'); return false; }
  finally { MP.busy = false; C.refreshCard(); }
}
export async function completePlace(pm) {
  const pos = C.userPos();
  if (!pos) throw new Error('Serve il GPS per i crediti online');
  if (!MP.herePlace || MP.herePlace.id !== pm.placeId) {
    const ok = await checkin({id: pm.placeId, name: pm.name, cat: pm.cat, lat: pm.lat, lng: pm.lng}, false, true);
    if (!ok) throw new Error('Non risulti dentro il posto: avvicinati (≤ 50 m)');
  }
  const r = await MP.be.awardCredits(pm.placeId, pos[0], pos[1]);
  MP.profile.credits = r.total; MP.profile.xp = r.xp;
  return r;
}
export const credits = () => loggedIn() ? MP.profile.credits : null;
export const xp = () => loggedIn() ? MP.profile.xp : null;

// Sezione "Chi c'è ora" nella card di un posto
export function placeSection(pl) {
  if (!MP.enabled) return '';
  if (!loggedIn()) return `<div class="whohere"><div class="wh-h">${ic('users', 'sm')} Chi c'è ora</div><p class="mu sm">Accedi (scheda Gruppo) per vedere amici e giocatori qui dentro${pl.venue ? ', fare il check-in col QR e giocare ai quiz del locale' : ''}.</p></div>`;
  const inside = MP.herePlace && MP.herePlace.id === pl.id;
  const peers = peersAt(pl.id);
  if (!inside) {
    return `<div class="whohere"><div class="wh-h">${ic('users', 'sm')} Chi c'è ora</div>
      ${peers.length ? `<div class="wh-list">${peers.map(m => memberRow(m)).join('')}</div>` : ''}
      <button class="btn ghost sm" data-act="mp:checkin">${ic('login')} Entra nel posto</button>
      <p class="mu sm wh-note">Entra per vedere anche gli altri giocatori presenti. Si esce da soli allontanandosi.</p></div>`;
  }
  const others = MP.here.filter(h => !h.is_me), grp = others.filter(h => h.is_group), str = others.filter(h => !h.is_group);
  const bonus = grp.length ? `<div class="gbonus">${ic('users', 'sm')} Siete in ${grp.length + 1} qui: crediti ×2</div>` : '';
  return `<div class="whohere in"><div class="wh-h">${ic('users', 'sm')} Chi c'è ora <span class="live-dot"></span><span class="wh-c">${others.length ? `${others.length + 1} giocatori qui ora` : 'solo tu, per ora'}</span></div>
    ${bonus}
    <div class="wh-list">
      ${grp.map(h => `<div class="wh-row">${avatarHTML(h.avatar, h.user_id)}<b>${esc(h.nickname)}</b>${h.role ? `<span class="rbadge">${esc(h.role === 'altro' ? h.custom_label || 'Altro' : ROLE_LABEL[h.role])}</span>` : '<span class="rbadge g">Gruppo</span>'}<small>${ago(h.since)}</small>${safetyBtn({uid: h.user_id, handle: h.handle, nick: h.nickname, c: 'presenza'})}</div>`).join('')}
      ${str.map(h => `<div class="wh-row wst">${avatarHTML(h.avatar, h.handle || h.nickname)}<b>${esc(h.nickname)}</b><span class="rbadge s">Giocatore</span>${h.open ? '<span class="rbadge o">🤝</span>' : ''}${safetyBtn({handle: h.handle, nick: h.nickname, c: 'presenza'})}</div>`).join('')}
    </div>
    <div class="two"><button class="btn sm" data-act="go" data-v="here">${ic('users', 'sm')} Giochi e persone qui</button><button class="btn txt sm" data-act="mp:checkout">Esci dal posto</button></div>
    ${MP.hereVerified ? '' : `<p class="mu sm wh-note">Check-in solo GPS: crediti a metà.${pl.venue ? ' Inquadra il QR al bancone per i crediti pieni.' : ''}</p>`}</div>`;
}
export function pmBonus(pm) {
  if (!loggedIn()) return '';
  const n = peersAt(pm.placeId).length;
  return n ? `<div class="gbonus">${ic('users', 'sm')} Siete in ${n + 1} qui: crediti ×2</div>` : '';
}
function memberRow(m) {
  return `<div class="wh-row">${avatarHTML(m.avatar, m.user_id)}<b>${esc(m.nickname)}</b>${roleText(m) ? `<span class="rbadge">${esc(roleText(m))}</span>` : ''}</div>`;
}

/* ================= AMICI SULLA MAPPA ================= */
function clearFriends() { friendMarkers.forEach(m => m.remove()); friendMarkers.clear(); }
function drawFriends() {
  const map = C.map(); if (!map || !window.maplibregl) return;
  const keep = new Set();
  for (const m of allMembers()) {
    if (m.user_id === MP.uid || m.lat == null) continue;
    keep.add(m.user_id);
    const online = m.loc_at && Date.now() - new Date(m.loc_at).getTime() < ONLINE_MS;
    let mk = friendMarkers.get(m.user_id);
    if (!mk) {
      const el = document.createElement('div'); el.className = 'friend';
      el.addEventListener('click', e => { e.stopPropagation(); C.focusOn({lat: m.lat, lng: m.lng}, 17); C.go('group'); });
      mk = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([m.lng, m.lat]).addTo(map);
      friendMarkers.set(m.user_id, mk);
    }
    mk.setLngLat([m.lng, m.lat]);
    const el = mk.getElement();
    el.classList.toggle('off', !online);
    el.innerHTML = `<div class="fr-av" style="--h:${hue(m.user_id)}">${esc(m.avatar)}<i class="dot ${online ? 'on' : ''}"></i></div>
      <div class="fr-tag"><b>${esc(m.nickname)}</b>${roleText(m) ? `<span>${esc(roleText(m))}</span>` : ''}</div>
      <div class="fr-seen">${online ? (m.place_name ? 'dentro ' + esc(m.place_name) : 'online') : ago(m.loc_at)}</div>`;
  }
  for (const [id, mk] of friendMarkers) if (!keep.has(id)) { mk.remove(); friendMarkers.delete(id); }
}

/* ================= SCHEDA GRUPPO ================= */
export function viewGroup() {
  if (!MP.enabled) return '';
  if (!MP.be) {
    if (!MP.connecting && !MP.connErr) connect();
    return `<div class="k">Gruppo</div><div class="h1">Gioca con gli amici</div>
      ${MP.connErr ? `<div class="warn">${ic('alert')}<div>${esc(MP.connErr)}</div></div><button class="btn" data-act="mp:connect">Riprova</button>` : '<p class="mu">Collegamento al gioco online…</p>'}`;
  }
  if (!MP.uid) return `<div class="k">Gruppo</div><div class="h1">Gioca con gli amici</div>
    ${MP.pendingQR ? `<div class="okbox">${ic('pin')} <div>Hai inquadrato il QR di un locale. Accedi (anche senza email) e il check-in parte da solo.</div></div>` : ''}
    <p class="mu">Accedi per creare un gruppo (famiglia, amici, squadra), vedervi sulla mappa, sapere chi c'è nei posti e giocare ai quiz nei locali.</p>
    ${MP.sentEmail ? `<div class="okbox">${ic('mail')} <div>Link inviato a <b>${esc(MP.sentEmail)}</b>. Aprilo da questo telefono per entrare.</div></div>` : ''}
    <div class="fld"><label class="k" for="mpEmail">Email</label><input id="mpEmail" class="in" type="email" inputmode="email" autocomplete="email" placeholder="nome@esempio.it"></div>
    <button class="btn" data-act="mp:email">${ic('mail')} Mandami il link di accesso</button>
    <button class="btn ghost mt8" data-act="mp:google">Accedi con Google</button>
    <button class="btn txt mt8" data-act="mp:anon">Gioca subito senza email</button>
    <p class="mu sm mt">Niente password: ricevi un link via email. «Senza email» crea un account solo su questo telefono (se cancelli i dati del browser lo perdi). La posizione si condivide solo col tuo gruppo e solo con l'app aperta. <a class="lnk" href="privacy.html" target="_blank" rel="noopener">Informativa privacy</a></p>`;
  if (MP.needProfile || !MP.profile) {
    if (!MP.draftAvatar) MP.draftAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
    const av = MP.draftAvatar;
    if (MP.draftNick == null) MP.draftNick = (C.myName && C.myName()) || '';
    return `<div class="k">Profilo giocatore</div><div class="h1">Chi sei in gioco?</div>
      <div class="fld"><label class="k" for="mpNick">Nickname</label><input id="mpNick" class="in" maxlength="24" placeholder="es. Mattia" value="${esc(MP.draftNick || '')}"></div>
      <div class="fld"><div class="k">Avatar</div><div class="avgrid">${AVATARS.map(a => `<button class="${a === av ? 'on' : ''}" data-act="mp:av" data-v="${a}">${a}</button>`).join('')}</div>
      <button class="btn txt sm" data-act="mp:avrand">${ic('refresh')} A caso</button></div>
      <button class="btn" data-act="mp:saveProfile">Salva e continua</button>`;
  }
  const p = MP.profile;
  const groups = MP.groups.map(g => {
    const mine = MP.missions.filter(m => m.group_id === g.id);
    return `<div class="grp">
      <div class="grp-h"><div><div class="k">Gruppo</div><div class="h2">${esc(g.name)}</div></div>
        <button class="btn ghost sm" data-act="mp:invite" data-id="${g.id}">${ic('share')} Invita</button></div>
      <div class="mu sm">Codice invito: <b class="code">${esc(g.invite_code)}</b> · ${g.members.length} ${g.members.length === 1 ? 'membro' : 'membri'}</div>
      <div class="mlist">${g.members.map(m => memberCard(m)).join('')}</div>
      <div class="k mt">Missioni di gruppo</div>
      ${mine.length ? mine.map(missionRow).join('') : '<p class="mu sm">Nessuna missione di gruppo attiva.</p>'}
      <button class="btn ghost sm mt8" data-act="mp:newMission" data-id="${g.id}">${ic('plus')} Missione per il gruppo</button>
      <button class="btn txt sm danger" data-act="mp:leave" data-id="${g.id}">Esci dal gruppo</button>
    </div>`;
  }).join('');
  return `<div class="k">Gruppo</div>
    <div class="me-row">${avatarHTML(p.avatar, MP.uid, 'big')}<div><div class="h2" style="margin:0">${esc(p.nickname)}</div>
      <div class="mu sm">${cr(p.credits)} crediti · ${MP.live === 'realtime' ? 'aggiornamenti in tempo reale' : 'aggiornamento ogni 15 s'}</div></div></div>
    <label class="tog ghostt"><input type="checkbox" data-mp="ghost" ${p.ghost ? 'checked' : ''}> <span>${ic('ghost', 'sm')} Modalità Fantasma <small>(nessuno vede dove sei né in quale posto)</small></span></label>
    ${MP.herePlace ? `<div class="okbox">${ic('pin')} <div>Sei dentro <b>${esc(MP.herePlace.name || 'un posto')}</b>${MP.here.length > 1 ? ` con altri ${MP.here.length - 1}` : ''}</div></div>` : ''}
    ${MP.err ? `<div class="warn">${ic('alert')}<div>${esc(MP.err)}</div></div>` : ''}
    ${MP.pendingQR && MP.qrFail ? `<div class="warn">${ic('alert')}<div>Check-in col QR non riuscito: ${esc(MP.qrFail === 'gps' ? 'serve il GPS' : MP.qrFail)}</div></div><button class="btn sm" data-act="mp:qrRetry">Riprova il check-in</button>` : ''}
    ${MP.profile.banned ? `<div class="warn">${ic('alert')}<div>Account sospeso dopo una segnalazione: non puoi usare le funzioni social.</div></div>` : ''}
    ${groups || '<p class="mu">Non sei ancora in un gruppo. Creane uno e invita amici o famiglia, oppure entra con un codice.</p>'}
    <div class="two mt"><button class="btn sm" data-act="mp:create">${ic('plus')} Crea gruppo</button><button class="btn ghost sm" data-act="mp:join">Entra con codice</button></div>
    ${blocksSection()}
    <button class="btn txt sm mt" data-act="mp:logout">Esci dall'account</button>
    <button class="btn txt sm danger" data-act="mp:delacc">Elimina il mio account e i miei dati</button>
    <p class="mu sm"><a class="lnk" href="privacy.html" target="_blank" rel="noopener">Informativa privacy</a></p>`;
}
function memberCard(m) {
  const me = m.user_id === MP.uid;
  const online = m.loc_at && Date.now() - new Date(m.loc_at).getTime() < ONLINE_MS;
  const status = me ? 'tu' : m.lat == null ? 'posizione nascosta' : online ? (m.place_name ? 'dentro ' + m.place_name : 'online') : 'visto ' + ago(m.loc_at);
  return `<div class="mcard2 ${online ? 'on' : ''}">
    ${avatarHTML(m.avatar, m.user_id)}<i class="dot ${online ? 'on' : ''}"></i>
    <div class="mc2-main"><b>${esc(m.nickname)}${m.is_admin ? ' <small class="mu">admin</small>' : ''}</b><div class="mu sm">${esc(status)}</div></div>
    ${me ? '' : `<div class="mc2-r"><select class="in rsel" data-mp="role" data-uid="${m.user_id}" aria-label="Chi è per te">
        <option value="">Chi è per te?</option>${ROLES.map(([k, l]) => `<option value="${k}" ${m.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${m.role === 'altro' ? `<input class="in rcust" data-mp="custom" data-uid="${m.user_id}" maxlength="24" placeholder="es. cugino" value="${esc(m.custom_label || '')}">` : ''}
        ${m.lat != null ? `<button class="lnk" data-act="mp:show" data-uid="${m.user_id}">mappa</button>` : ''}${safetyBtn({uid: m.user_id, nick: m.nickname, c: 'gruppo'})}</div>`}
  </div>`;
}
function missionRow(m) {
  const done = MP.doneMissions.has(m.id), mine = m.created_by === MP.uid;
  const author = allMembers().find(x => x.user_id === m.created_by);
  return `<div class="gm ${done ? 'ok' : ''}"><div class="gm-main"><b>${esc(m.title)}</b>
    <div class="mu sm">${m.place_name ? ic('pin', 'sm') + ' ' + esc(m.place_name) + ' · ' : ''}${m.needs_together > 1 ? `servono ${m.needs_together} insieme · ` : ''}da ${esc(author ? author.nickname : '?')}</div></div>
    <div class="gm-r">${cr(m.reward_credits)}${done ? '<span class="chip ok">Fatta</span>' : mine ? `<button class="lnk" data-act="mp:closeMission" data-id="${m.id}">chiudi</button>` : `<button class="btn sm" data-act="mp:doMission" data-id="${m.id}">Completa</button>`}</div></div>`;
}

/* ================= AZIONI ================= */
export async function handle(a, el) {
  const id = el.dataset.id;
  if (a === 'mp:connect') { MP.connErr = ''; connect(); C.render(); return true; }
  if (!MP.be) { await connect(); if (!MP.be) return true; }
  if (await handleLive(a, el)) return true;
  switch (a) {
    case 'mp:qrRetry': MP.qrFail = ''; qrCheckin(); return true;
    case 'mp:email': {
      const v = (document.querySelector('#mpEmail') || {}).value || '';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim())) { C.toast('Email non valida', 'err'); return true; }
      try { await MP.be.signInEmail(v.trim()); MP.sentEmail = v.trim(); C.render(); } catch (e) { C.toast(e.message, 'err'); }
      return true;
    }
    case 'mp:anon': try { const r = await MP.be.signInAnon(); await setSession(r && r.session); } catch (e) { C.toast('Accesso senza email non attivo: usa l\'email', 'err'); } return true;
    case 'mp:google': try { await MP.be.signInGoogle(); } catch (e) { C.toast('Accesso con Google non ancora attivo: usa l\'email', 'err'); } return true;
    case 'mp:av': MP.draftNick = (document.querySelector('#mpNick') || {}).value; MP.draftAvatar = el.dataset.v; C.render(); return true;
    case 'mp:avrand': MP.draftNick = (document.querySelector('#mpNick') || {}).value; MP.draftAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)]; C.render(); return true;
    case 'mp:saveProfile': {
      const n = ((document.querySelector('#mpNick') || {}).value || '').trim();
      if (n.length < 2) { C.toast('Nickname di almeno 2 caratteri', 'err'); return true; }
      try { MP.profile = await MP.be.saveProfile(n, MP.draftAvatar || AVATARS[0]); MP.needProfile = false; await afterProfile(); C.render(); C.toast('Profilo salvato'); }
      catch (e) { C.toast(e.message, 'err'); }
      return true;
    }
    case 'mp:logout': {
      const anon = MP.session && MP.session.user && MP.session.user.is_anonymous;
      if (!await C.ask(anon ? 'Account senza email: se esci perdi crediti e gruppi per sempre. Uscire?' : 'Uscire dall\'account?', 'Esci', true)) return true;
    }
      stopLive(); clearFriends(); await MP.be.signOut(); MP.uid = null; MP.profile = null; MP.groups = []; C.render(); return true;
    case 'mp:create': {
      const name = await C.prompt('Nome del gruppo', 'Famiglia, Amici del calcetto…');
      if (!name) return true;
      try { await MP.be.createGroup(name); await refreshAll(); C.toast('Gruppo creato: invita gli altri'); } catch (e) { C.toast(e.message, 'err'); }
      return true;
    }
    case 'mp:join': {
      const code = await C.prompt('Codice invito (6 caratteri)', 'ABC234');
      if (!code) return true;
      try { await MP.be.joinGroup(code.trim()); await refreshAll(); C.toast('Sei entrato nel gruppo'); } catch (e) { C.toast(e.message, 'err'); }
      return true;
    }
    case 'mp:invite': {
      const g = MP.groups.find(x => x.id === id); if (!g) return true;
      const link = `${C.baseUrl()}#g=${g.invite_code}`;
      C.openShare({kicker: 'Invita nel gruppo', title: g.name, intro: 'Chi apre il link (o inserisce il codice ' + g.invite_code + ') entra nel gruppo dopo aver fatto l\'accesso.',
        text: `🎮 Entra nel mio gruppo «${g.name}» su Rione`, link, code: g.invite_code});
      return true;
    }
    case 'mp:delacc':
      if (await C.ask('Eliminare account, crediti, gruppi e posizione? Non si torna indietro.', 'Elimina', true)) {
        try { await MP.be.deleteAccount(); stopLive(); clearFriends(); MP.uid = null; MP.profile = null; MP.groups = []; MP.herePlace = null; MP.here = []; C.render(); C.toast('Account eliminato'); }
        catch (e) { C.toast('Eliminazione non riuscita: ' + e.message, 'err'); }
      }
      return true;
    case 'mp:leave': if (await C.ask('Uscire dal gruppo?', 'Esci', true)) { try { await MP.be.leaveGroup(id); await refreshAll(); } catch (e) { C.toast(e.message, 'err'); } } return true;
    case 'mp:show': { const m = allMembers().find(x => x.user_id === el.dataset.uid); if (m && m.lat != null) C.focusOn({lat: m.lat, lng: m.lng}, 17); return true; }
    case 'mp:checkin': { const pl = C.selectedPlace(); if (pl) { const d = C.userPos() ? distM(C.userPos(), [pl.lat, pl.lng]) : null; await checkin(pl, d == null || d > ENTER_M, false); } return true; }
    case 'mp:checkout': MP.herePlace = null; MP.here = []; MP.hereVerified = false; resetHere(); stopHerePoll(); try { await MP.be.checkout(); } catch (_) {} C.refreshCard(); scheduleRefresh(200); return true;
    case 'mp:newMission': return newMission(id), true;
    case 'mp:doMission': {
      const m = MP.missions.find(x => x.id === id); if (!m) return true;
      const pos = C.userPos();
      if (m.lat != null && !pos) { C.toast('Serve il GPS: la missione è in un posto', 'err'); return true; }
      try {
        if (m.place_id && (!MP.herePlace || MP.herePlace.id !== m.place_id)) await checkin({id: m.place_id, name: m.place_name, cat: 'monumento', lat: m.lat, lng: m.lng}, false, true);
        const r = await MP.be.completeMission(id, pos ? pos[0] : null, pos ? pos[1] : null);
        MP.profile.credits = r.total; MP.profile.xp = r.xp; MP.doneMissions.add(id);
        C.render(); await C.fx({kicker: 'Missione di gruppo', sub: m.title, credits: r.credits});
      } catch (e) { C.toast(e.message, 'err'); }
      return true;
    }
    case 'mp:closeMission': try { await MP.be.closeMission(id); await refreshAll(); } catch (e) { C.toast(e.message, 'err'); } return true;
  }
  return false;
}
export async function change(t) {
  const k = t.dataset.mp;
  if (k === 'ghost') {
    try { await MP.be.setGhost(t.checked); MP.profile.ghost = t.checked; C.toast(t.checked ? 'Fantasma attivo: sei invisibile' : 'Sei di nuovo visibile al gruppo'); lastSent = null; }
    catch (e) { t.checked = !t.checked; C.toast(e.message, 'err'); }
  } else if (k === 'role' || k === 'custom') {
    const uid = t.dataset.uid, m = allMembers().find(x => x.user_id === uid); if (!m) return;
    const role = k === 'role' ? t.value : m.role, custom = k === 'custom' ? t.value : m.custom_label;
    if (!role) return;
    try { await MP.be.setRole(uid, role, custom); await refreshAll(); } catch (e) { C.toast(e.message, 'err'); }
  }
}
async function newMission(groupId) {
  const pl = MP.herePlace || C.selectedPlace();
  C.modal(`<div class="k">Missione per il gruppo</div><div class="h2">Nuova missione</div>
    <div class="fld"><label class="k" for="gmT">Cosa bisogna fare</label><input id="gmT" class="in" maxlength="80" placeholder="Pizza tutti insieme"></div>
    <div class="fld"><div class="k">Dove</div><div class="posl ${pl ? '' : 'mu'}">${ic('pin')} ${pl ? esc(pl.name) + ' <small class="mu">(posto in cui sei o selezionato)</small>' : 'Ovunque · per legarla a un posto, toccalo sulla mappa prima'}</div></div>
    <div class="row"><div class="fld"><label class="k" for="gmR">Crediti</label><select id="gmR" class="in">${[10, 20, 30, 50, 80].map(v => `<option ${v === 30 ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="fld"><label class="k" for="gmN">Insieme</label><select id="gmN" class="in" ${pl ? '' : 'disabled'}>${[1, 2, 3, 4].map(v => `<option value="${v}">${v === 1 ? 'basta 1' : v + ' membri'}</option>`).join('')}</select></div></div>
    <button class="btn" id="gmOk">${ic('check')} Crea missione</button><button class="btn txt" data-act="modalClose">Annulla</button>`);
  document.querySelector('#gmOk').onclick = async () => {
    const title = document.querySelector('#gmT').value.trim();
    if (title.length < 2) return C.toast('Scrivi la missione', 'err');
    const row = {group_id: groupId, created_by: MP.uid, title, reward_credits: +document.querySelector('#gmR').value, needs_together: pl ? +document.querySelector('#gmN').value : 1};
    if (pl) Object.assign(row, {place_id: pl.id, place_name: pl.name, lat: pl.lat ?? null, lng: pl.lng ?? null});
    if (pl && pl.lat == null) { delete row.lat; delete row.lng; }
    try { await MP.be.createMission(row); C.closeModal(); await refreshAll(); C.toast('Missione creata per il gruppo'); } catch (e) { C.toast(e.message, 'err'); }
  };
}
export const refresh = () => refreshAll();
