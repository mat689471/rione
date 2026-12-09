// v2.5 — "Qui": giochi e persone nel posto in cui sei (solo per chi ha fatto check-in).
// Quiz a squadre in tempo reale, sfida tra gruppi, Re del locale, offerte dei locali,
// «Aperto a conoscere» (opt-in, 18+, si spegne da solo), saluti/sfide, Segnala e Blocca.
// Ogni funzione si accende solo se il server ha le migrazioni (MP.feat da app_features()).
import {MP, esc, avatarHTML, ago, refresh as mpRefresh, ctx} from './mp.js';
import {ic, cr} from './icons.js';

export const OPEN_TAGS = ['Calcio', 'Musica', 'Viaggi', 'Cinema', 'Serie TV', 'Videogiochi', 'Cucina', 'Vino', 'Sport', 'Palestra', 'Arte', 'Libri',
  'Tecnologia', 'Moda', 'Animali', 'Fotografia', 'Ballo', 'Montagna', 'Mare', 'Giochi da tavolo'];
const REASONS = [['molestie', 'Molestie o insulti'], ['spam', 'Spam o pubblicità'], ['contenuti_inappropriati', 'Nickname o frase inappropriati'],
  ['profilo_falso', 'Profilo falso'], ['minorenne', 'Sembra minorenne'], ['altro', 'Altro']];
const TEAMS = [['rossa', '#ff4d5e'], ['blu', '#3d8bff'], ['verde', '#2ecc71'], ['gialla', '#ffc83d']];

export const L = {claims: [], open: null, people: [], pokes: {incoming: [], outgoing: []}, quizzes: [], king: null, kingErr: '', blocks: null, at: 0, busy: false};
let pollT = null, tags = new Set(), seenAccepted = new Set();
const C = () => ctx();
const f = k => !!(MP.feat && MP.feat[k]);
const notReady = e => /function|schema cache|does not exist|PGRST20/i.test(String(e && e.message || e));

/* ================= DATI ================= */
export async function refreshHere(force) {
  if (!MP.herePlace || !MP.be || L.busy) return;
  if (!force && Date.now() - L.at < 2500) return;
  L.busy = true; L.at = Date.now();
  const be = MP.be, pid = MP.herePlace.id, jobs = [];
  jobs.push(f('open') ? be.myOpen().then(v => { L.open = v; }) : null);
  jobs.push(f('open') ? be.myPokes().then(v => { L.pokes = v || {incoming: [], outgoing: []}; }) : null);
  jobs.push(f('quiz') ? be.quizActive().then(v => { L.quizzes = v || []; }) : null);
  jobs.push(f('redeem') ? be.myClaims().then(async v => { L.claims = v || []; if (L.claims.some(c => c.refunded)) { const p = await be.myProfile(MP.uid); if (p && MP.profile && p.credits !== MP.profile.credits) { MP.profile = p; C().renderHUD(); } } }, () => {}) : null);
  jobs.push(f('king') ? be.king(pid).then(v => { L.king = v; L.kingErr = ''; }, e => { L.king = null; L.kingErr = e.message; }) : null);
  await Promise.allSettled(jobs.filter(Boolean));
  if (L.open && f('open')) { try { L.people = await be.openPeople(); } catch (_) { L.people = []; } } else L.people = [];
  L.busy = false;
  // una sfida che ho lanciato è stata accettata: avviso
  for (const o of (L.pokes.outgoing || [])) if (o.kind === 'sfida' && o.status === 'accettato' && o.quiz_id && !seenAccepted.has(o.id)) {
    seenAccepted.add(o.id); C().banner('Sfida accettata', `${o.nickname} ha accettato: si gioca!`); openQuiz(o.quiz_id);
  }
  C().renderIfView(['here']); C().renderHUD();
}
export function startHerePoll() {
  stopHerePoll();
  refreshHere(true);
  pollT = setInterval(() => { if (document.visibilityState === 'visible' && MP.herePlace) refreshHere(); }, 6000);
}
export function stopHerePoll() { clearInterval(pollT); pollT = null; }
export function resetHere() { Object.assign(L, {claims: [], open: null, people: [], pokes: {incoming: [], outgoing: []}, quizzes: [], king: null, kingErr: ''}); }

/* ================= BUONO (codice + QR + 15 minuti) ================= */
const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
let cdT = null;
function tickCountdowns() {
  document.querySelectorAll('[data-cd]').forEach(e => { const ms = new Date(e.dataset.cd) - Date.now(); e.textContent = ms > 0 ? 'scade tra ' + mmss(ms) : 'scaduto'; });
  const box = document.getElementById('clmBox');
  if (box) {
    const ms = new Date(box.dataset.exp) - Date.now(), t = document.getElementById('clmT');
    if (t) t.textContent = ms > 0 ? mmss(ms) : '00:00';
    box.classList.toggle('warn', ms > 0 && ms < 120000);
    if (ms <= 0 && !box.classList.contains('dead')) {
      box.classList.add('dead'); const h = document.getElementById('clmHint'); if (h) h.textContent = 'Buono scaduto: i crediti sono stati restituiti.';
      MP.be && MP.be.myClaims().then(v => { L.claims = v || []; }).catch(() => {});
      MP.be && MP.be.myProfile(MP.uid).then(p => { if (p) { MP.profile = p; C().renderHUD(); } }).catch(() => {});
    }
  }
  if (!document.querySelector('[data-cd]') && !box) { clearInterval(cdT); cdT = null; }
}
export const startCountdowns = () => { if (!cdT) cdT = setInterval(tickCountdowns, 1000); tickCountdowns(); };
async function showClaim(c, r) {
  const {qrSVG, appUrl} = await import('./qr.js');
  const link = `${appUrl()}locali.html#r=${encodeURIComponent(c.code)}&v=${encodeURIComponent(c.venue_id || '')}`;
  const act = c.state === 'attivo';
  C().modal(`<div class="k">${esc(c.venue_name || (venueOf(MP.herePlace && MP.herePlace.id) || {}).name || 'Buono')}</div><div class="h2">${esc(c.title)}</div><p class="mu">${esc(c.reward || '')}</p>
    <div id="clmBox" class="clm ${act ? '' : 'dead'}" data-exp="${esc(c.expires_at)}">
      <div class="claimcode">${esc(c.code)}</div>
      <div class="clm-qr">${qrSVG(link)}</div>
      <div class="clm-t"><span id="clmT">--:--</span><small>per mostrarlo</small></div></div>
    <p class="mu sm" id="clmHint">${act ? 'Mostra il codice (o fai scansionare il QR) al bancone: lo staff lo convalida con un tap. Vale una volta sola.' : c.state === 'usato' ? 'Buono già usato.' : 'Buono scaduto: i crediti sono stati restituiti.'}</p>
    ${r && r.cost ? `<p class="mu sm">${cr('−' + r.cost)} spesi · te ne restano ${cr(r.total)}</p>` : ''}
    ${act ? `<button class="btn ghost sm" data-act="mp:claimCancel" data-id="${esc(c.id)}">Annulla e riprendi i crediti</button>` : ''}
    <button class="btn" data-act="modalClose">Chiudi</button>`);
  startCountdowns();
}
/* ================= PULSANTE ⋯ (Segnala / Blocca) ================= */
export function safetyBtn({uid = '', handle = '', nick = '', c = 'presenza'}) {
  if (!uid && !handle) return '';
  return `<button class="kebab" data-act="mp:safe" data-uid="${esc(uid)}" data-h="${esc(handle)}" data-n="${esc(nick)}" data-c="${c}" aria-label="Segnala o blocca ${esc(nick)}">⋯</button>`;
}
async function safetyMenu(el) {
  const d = el.dataset, nick = d.n || 'questa persona';
  C().modal(`<div class="k">Sicurezza</div><div class="h2">${esc(nick)}</div>
    <p class="mu sm">Blocca: non vi vedrete più da nessuna parte (presenze, gruppo, classifiche, quiz). Segnala: un moderatore controlla e, se serve, sospende l'account.</p>
    <button class="btn danger-b" id="sfBlock">${ic('x')} Blocca ${esc(nick)}</button>
    <button class="btn ghost mt8" id="sfRep">${ic('alert')} Segnala ${esc(nick)}</button>
    <button class="btn txt" data-act="modalClose">Annulla</button>`);
  document.querySelector('#sfBlock').onclick = () => doBlock(d);
  document.querySelector('#sfRep').onclick = () => reportForm(d);
}
function needSafety() {
  if (f('safety')) return true;
  C().closeModal(); C().toast('Segnala/Blocca si attivano con l\'aggiornamento del server. Nel frattempo usa il contatto nell\'Informativa privacy.', 'err');
  return false;
}
async function doBlock(d) {
  if (!needSafety()) return;
  C().closeModal();
  if (!await C().ask(`Bloccare ${d.n || 'questa persona'}? Sparirà dalla tua app e tu dalla sua.`, 'Blocca', true)) return;
  try { await MP.be.blockUser(d.uid || null, d.h || null); L.blocks = null; C().toast('Bloccato'); await mpRefresh(); await refreshHere(true); C().render(); }
  catch (e) { C().toast(e.message, 'err'); }
}
function reportForm(d) {
  if (!needSafety()) return;
  C().modal(`<div class="k">Segnala</div><div class="h2">${esc(d.n || 'Utente')}</div>
    <div class="fld"><div class="k">Motivo</div>${REASONS.map(([k, l], i) => `<label class="radio"><input type="radio" name="rpR" value="${k}" ${i === 0 ? 'checked' : ''}> ${l}</label>`).join('')}</div>
    <div class="fld"><label class="k" for="rpD">Dettagli <span class="opt">opzionale</span></label><textarea id="rpD" class="in" rows="2" maxlength="300"></textarea></div>
    <label class="tog"><input type="checkbox" id="rpB" checked> <span>Blocca anche</span></label>
    <button class="btn mt8" id="rpOk">Invia segnalazione</button><button class="btn txt" data-act="modalClose">Annulla</button>`);
  document.querySelector('#rpOk').onclick = async () => {
    const reason = (document.querySelector('input[name=rpR]:checked') || {}).value || 'altro', det = document.querySelector('#rpD').value.trim(), blk = document.querySelector('#rpB').checked;
    try {
      await MP.be.report(d.uid || null, d.h || null, d.c || 'altro', reason, det);
      if (blk) await MP.be.blockUser(d.uid || null, d.h || null);
      C().closeModal(); C().toast('Segnalazione inviata. Grazie.'); L.blocks = null; await mpRefresh(); await refreshHere(true); C().render();
    } catch (e) { C().toast(e.message, 'err'); }
  };
}
// elenco dei bloccati (nella scheda Gruppo → account)
export function blocksSection() {
  if (!f('safety')) return '';
  if (L.blocks == null) { L.blocks = []; MP.be.myBlocks().then(b => { L.blocks = b || []; C().renderIfView(['group']); }).catch(() => {}); }
  return `<details class="blk"><summary class="k">Persone bloccate (${L.blocks.length})</summary>
    ${L.blocks.length ? L.blocks.map(b => `<div class="wh-row">${avatarHTML(b.avatar, b.user_id)}<b>${esc(b.nickname)}</b><button class="lnk" data-act="mp:unblock" data-uid="${b.user_id}">sblocca</button></div>`).join('') : '<p class="mu sm">Nessuno.</p>'}</details>`;
}

/* ================= SCHEDA "QUI" ================= */
const venueOf = pid => (C().visiblePlaces().find(p => p.id === pid && p.venue)) || null;
export function hereChip() {
  if (!MP.herePlace) return '';
  const n = (L.pokes.incoming || []).length;
  return `<button class="herechip ${MP.hereVerified ? 'ver' : ''}" data-act="go" data-v="here">${ic('pin', 'sm')}<span>${esc(MP.herePlace.name || 'Qui')}</span>${n ? `<b>${n}</b>` : ''}</button>`;
}
export function viewHere() {
  const hp = MP.herePlace;
  if (!hp) return `<div class="k">Qui</div><div class="h1">Non sei dentro un posto</div>
    <p class="mu">Avvicinati a un posto sulla mappa ed entra, oppure inquadra il QR Rione al bancone di un locale aderente per i crediti pieni.</p>
    <button class="btn ghost" data-act="go" data-v="list">${ic('back')} Torna alle missioni</button>`;
  const v = venueOf(hp.id), others = MP.here.filter(h => !h.is_me);
  const ver = MP.hereVerified;
  const badge = ver ? `<span class="chip ok">${ic('check', 'sm')} Check-in col QR</span>` : `<span class="chip">Solo GPS · crediti a metà</span>`;
  let h = `<div class="k">Sei qui ${badge}</div><div class="h1">${esc(hp.name || 'Posto')}</div>`;
  if (!ver) h += `<p class="mu sm">${v ? 'Questo locale aderisce: inquadra il QR sull\'adesivo al bancone per crediti pieni, offerte e classifica.' : 'Con il solo GPS i crediti sono a metà. Nei locali aderenti c\'è un adesivo con il QR per i crediti pieni.'}</p>`;
  // offerte ed eventi del locale
  if (v && (v.offers.length || v.events.length)) {
    h += `<div class="k mt">Dal locale</div>`;
    const have = (MP.profile && MP.profile.credits) || 0, red = f('redeem');
    h += v.offers.map(o => {
      const cost = red ? (o.cost || 0) : 0, short = cost > have, act = L.claims.find(c => c.state === 'attivo' && c.title === o.title);
      const lab = act ? 'Mostra codice' : cost ? `${cost} crediti` : 'Riscatta';
      return `<div class="offer"><div><b>${esc(o.title)}</b><div class="mu sm">${esc(o.reward || '')}${o.needs_people > 1 ? ` · venite in ${o.needs_people}` : ''}${!red && o.credits ? ` · +${o.credits} crediti` : ''}${short && !act ? ` · ti mancano ${cost - have}` : ''}</div></div>
      <button class="btn sm ${cost && !act ? 'coin' : ''}" data-act="${act ? 'mp:claimShow' : 'mp:claim'}" data-id="${act ? act.id : o.id}" data-cost="${cost}" data-t="${esc(o.title)}" ${(ver && !short) || act ? '' : `disabled title="${ver ? 'Crediti insufficienti' : 'Serve il check-in col QR'}"`}>${cost && !act ? `<i class="cn"></i>` : ''}${lab}</button></div>`;
    }).join('');
    if (L.claims.some(c => c.state === 'attivo')) startCountdowns();
    const mine = L.claims.filter(c => c.state === 'attivo' && v.offers.every(o => o.title !== c.title));
    h += mine.map(c => `<div class="offer"><div><b>${esc(c.title)}</b><div class="mu sm">Codice attivo · <span data-cd="${esc(c.expires_at)}">${new Date(c.expires_at) > Date.now() ? 'scade tra ' + mmss(new Date(c.expires_at) - Date.now()) : 'scaduto'}</span></div></div><button class="btn sm" data-act="mp:claimShow" data-id="${c.id}">Mostra codice</button></div>`).join('');
    h += v.events.map(e => `<div class="offer ev"><div><b>${esc(e.title)}</b><div class="mu sm">${fmtWhen(e.starts_at)}${e.details ? ' · ' + esc(e.details) : ''}</div></div><span class="chip">${esc(e.kind)}</span></div>`).join('');
  }
  // saluti e sfide in arrivo
  const inc = L.pokes.incoming || [];
  if (inc.length) h += `<div class="k mt">Per te</div>` + inc.map(p => `<div class="poke">${avatarHTML(p.avatar, p.handle)}<div class="pk-m"><b>${esc(p.nickname)}</b> ${p.kind === 'sfida' ? 'ti sfida al quiz' : 'ti saluta 👋'}<small>${ago(p.created_at)}</small></div>
    <button class="btn sm" data-act="mp:poke-ok" data-id="${p.id}">${p.kind === 'sfida' ? 'Accetta' : 'Ricambia'}</button><button class="lnk" data-act="mp:poke-no" data-id="${p.id}">ignora</button>${safetyBtn({handle: p.handle, nick: p.nickname, c: 'saluto'})}</div>`).join('');
  // giochi
  if (f('quiz')) {
    const qs = L.quizzes || [];
    h += `<div class="k mt">Giochi nel locale</div>`;
    h += qs.map(q => `<div class="offer"><div><b>${q.mode === 'sfida' ? 'Sfida 1 contro 1' : q.mode === 'gruppi' ? 'Sfida tra gruppi' : 'Quiz a squadre'}</b><div class="mu sm">${q.players} ${q.players === 1 ? 'giocatore' : 'giocatori'} · ${new Date(q.starts_at) > new Date() ? 'parte ' + fmtIn(q.starts_at) : 'in corso'}</div></div>
      <button class="btn sm" data-act="mp:qopen" data-id="${q.id}">${q.joined ? 'Apri' : 'Entra'}</button></div>`).join('');
    h += `<div class="two"><button class="btn sm" data-act="mp:qnew" data-v="squadre">${ic('users', 'sm')} Quiz a squadre</button><button class="btn ghost sm" data-act="mp:qnew" data-v="gruppi" ${MP.groups.length ? '' : 'disabled title="Serve un gruppo"'}>Sfida tra gruppi</button></div>
      <p class="mu sm">8 domande, 20 secondi l'una, per chi è nel locale. Chi vince prende 40 crediti a testa.</p>`;
  }
  // Aperto a conoscere
  if (f('open')) h += openSection();
  // chi c'è
  h += `<div class="k mt">Chi c'è ora <span class="mu">(${others.length + 1})</span></div><div class="wh-list">` +
    MP.here.map(x => `<div class="wh-row ${x.is_group ? '' : 'wst'}">${avatarHTML(x.avatar, x.user_id || x.handle || x.nickname)}<b>${esc(x.nickname)}${x.is_me ? ' <small class="mu">tu</small>' : ''}</b>
      ${x.is_group ? '<span class="rbadge g">Gruppo</span>' : x.is_me ? '' : '<span class="rbadge s">Giocatore</span>'}${x.verified ? `<span class="vmark" title="Check-in col QR">${ic('check', 'sm')}</span>` : ''}
      ${x.is_me ? '' : safetyBtn({uid: x.user_id, handle: x.handle, nick: x.nickname, c: 'presenza'})}</div>`).join('') + `</div>`;
  // Re del locale
  if (f('king')) {
    const k = L.king;
    h += `<div class="k mt">👑 Re del locale <span class="mu">questa settimana</span></div>`;
    if (!k) h += `<p class="mu sm">${esc(L.kingErr || 'Caricamento…')}</p>`;
    else if (!k.top.length) h += `<p class="mu sm">Ancora nessuno: completa la missione qui o vinci un quiz per salire sul trono.</p>`;
    else h += `<div class="king">${k.top.map(r => `<div class="kr ${r.is_me ? 'mine' : ''}"><span class="kn">${r.rank === 1 ? '👑' : r.rank}</span>${avatarHTML(r.avatar, r.nickname)}<b>${esc(r.nickname)}</b><span class="kp">${r.points}</span>${r.is_me ? '' : safetyBtn({handle: r.handle, nick: r.nickname, c: 'classifica'})}</div>`).join('')}</div>
      ${k.me && k.me.rank > 10 ? `<p class="mu sm">Tu sei ${k.me.rank}° con ${k.me.points} punti.</p>` : ''}`;
  }
  h += `<button class="btn txt sm mt" data-act="mp:checkout">Esci dal posto</button>`;
  return h;
}
function openSection() {
  const o = L.open;
  if (!o) return `<div class="opencard"><div class="oc-h">🤝 Aperto a conoscere <span class="chip">spento</span></div>
    <p class="mu sm">Se lo accendi, ti vede SOLO chi è qui adesso e l'ha acceso anche lui: nickname, avatar, una frase e i tuoi interessi. Nessuna posizione, nessuna foto, niente chat: solo un saluto o una sfida al quiz. Si spegne da solo quando esci o dopo 3 ore. Solo maggiorenni.</p>
    <button class="btn sm" data-act="mp:open-on">Accendi</button></div>`;
  const ppl = L.people || [];
  return `<div class="opencard on"><div class="oc-h">🤝 Aperto a conoscere <span class="chip ok">acceso fino alle ${new Date(o.expires_at).toLocaleTimeString('it-IT', {hour: '2-digit', minute: '2-digit'})}</span></div>
    ${ppl.length ? ppl.map(p => `<div class="oprow">${avatarHTML(p.avatar, p.handle)}<div class="op-m"><b>${esc(p.nickname)}</b>${p.bio ? `<div class="sm">${esc(p.bio)}</div>` : ''}<div class="tags">${(p.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</div></div>
      <div class="op-a"><button class="btn sm" data-act="mp:poke" data-v="saluto" data-h="${esc(p.handle)}" data-n="${esc(p.nickname)}">👋 Saluta</button><button class="btn ghost sm" data-act="mp:poke" data-v="sfida" data-h="${esc(p.handle)}" data-n="${esc(p.nickname)}">Sfida al quiz</button></div>
      ${safetyBtn({handle: p.handle, nick: p.nickname, c: 'aperto'})}</div>`).join('')
      : '<p class="mu sm">Nessun altro ha acceso la modalità qui, per ora.</p>'}
    <button class="btn txt sm" data-act="mp:open-off">Spegni</button></div>`;
}
function fmtWhen(t) { const d = new Date(t); return d.toLocaleString('it-IT', {weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}); }
function fmtIn(t) { const s = Math.max(0, Math.round((new Date(t) - Date.now()) / 1000)); return s < 60 ? `tra ${s} s` : `tra ${Math.round(s / 60)} min`; }

function openForm() {
  if (MP.profile && MP.profile.ghost) return C().toast('Spegni prima la Modalità Fantasma', 'err');
  tags = new Set(L.open ? L.open.tags || [] : []);
  const adult = !!(MP.profile && MP.profile.adult_at);
  C().modal(`<div class="k">Aperto a conoscere</div><div class="h2">Fatti trovare da chi è qui</div>
    <p class="mu sm">Visibile solo a chi è in ${esc(MP.herePlace.name || 'questo posto')} ora e ha acceso la modalità. Si spegne quando esci o dopo 3 ore.</p>
    <div class="fld"><label class="k" for="opB">Una frase <span class="opt">max 80</span></label><input id="opB" class="in" maxlength="80" placeholder="Qui per la partita, chi fa il quiz?"></div>
    <div class="fld"><div class="k">Interessi <span class="opt">fino a 5</span></div><div class="tagpick">${OPEN_TAGS.map(t => `<button data-act="mp:tag" data-v="${esc(t)}" class="${tags.has(t) ? 'on' : ''}">${esc(t)}</button>`).join('')}</div></div>
    ${adult ? '' : '<label class="tog"><input type="checkbox" id="opA"> <span>Dichiaro di avere almeno 18 anni</span></label>'}
    <p class="mu sm">Niente chat: gli altri possono solo salutarti o sfidarti al quiz, e tu accetti o ignori. Puoi bloccare o segnalare chiunque col tasto ⋯.</p>
    <button class="btn" id="opOk">Accendi</button><button class="btn txt" data-act="modalClose">Annulla</button>`);
  document.querySelector('#opOk').onclick = async () => {
    try {
      if (!adult) {
        if (!document.querySelector('#opA').checked) return C().toast('Serve la conferma dei 18 anni', 'err');
        await MP.be.confirmAdult(true); MP.profile.adult_at = new Date().toISOString();
      }
      L.open = await MP.be.setOpen(true, document.querySelector('#opB').value.trim(), [...tags]);
      C().closeModal(); C().toast('Sei visibile a chi ha acceso la modalità qui'); await refreshHere(true); C().render();
    } catch (e) { C().toast(e.message, 'err'); }
  };
}

/* ================= QUIZ (finestra) ================= */
const Q = {id: null, st: null, at: 0, t: null, tick: null, chan: null, sending: false, claimed: false};
export async function openQuiz(id) {
  closeQuiz(true);
  Q.id = id; Q.st = null; Q.claimed = false;
  C().modal(`<div id="qz" class="qz"><p class="mu">Carico il quiz…</p></div>`, {onClose: () => closeQuiz(true)});
  try { Q.chan = MP.be.quizChannel(id, () => loadQ()); } catch (_) { Q.chan = null; }
  await loadQ();
  Q.t = setInterval(() => loadQ(), 1500);              // ripiego: polling (sempre attivo, il broadcast serve solo a essere più rapidi)
  Q.tick = setInterval(drawQ, 250);
}
function closeQuiz(silent) {
  clearInterval(Q.t); clearInterval(Q.tick); Q.t = Q.tick = null;
  if (Q.chan) Q.chan.close(); Q.chan = null; Q.id = null;
  if (!silent) C().closeModal();
}
async function loadQ() {
  if (!Q.id) return;
  try { Q.st = await MP.be.quizState(Q.id); Q.at = Date.now(); drawQ(); }
  catch (e) { const b = document.querySelector('#qz'); if (b) b.innerHTML = `<div class="warn">${ic('alert')}<div>${esc(e.message)}</div></div><button class="btn ghost" data-act="modalClose">Chiudi</button>`; clearInterval(Q.t); }
}
function drawQ() {
  const b = document.querySelector('#qz'), s = Q.st; if (!b || !s) return;
  const left = Math.max(0, s.left - Math.floor((Date.now() - Q.at) / 1000));
  const title = s.mode === 'sfida' ? 'Sfida 1 contro 1' : s.mode === 'gruppi' ? 'Sfida tra gruppi' : 'Quiz a squadre';
  const teams = `<div class="qteams">${s.teams.map(t => `<div class="qt ${s.me && s.me.team === t.team ? 'mine' : ''}" style="--tc:${teamColor(t.team)}"><b>${esc(t.label)}</b><span>${t.score}</span><small>${t.players} ${t.players === 1 ? 'giocatore' : 'giocatori'}</small></div>`).join('')}</div>`;
  let body = '';
  if (s.phase === 'lobby') {
    body = `<div class="qbig">Si parte tra <b>${left}</b> s</div>
      ${s.mode === 'squadre' && s.me ? `<div class="k">Scegli la squadra</div><div class="qpick">${TEAMS.map(([t, c]) => `<button style="--tc:${c}" class="${s.me.team === t ? 'on' : ''}" data-act="mp:qteam" data-v="${t}">${t}</button>`).join('')}</div>` : ''}
      ${!s.me ? `<button class="btn" data-act="mp:qjoin">Entra nel quiz</button>` : `<p class="mu sm">Sei nella ${esc(s.me.label)}. Invita chi è qui: il quiz compare nella scheda «Qui».</p>`}
      <div class="qplayers">${s.players.map(p => `<span class="qp" style="--tc:${teamColor(p.team)}">${esc(p.avatar)} ${esc(p.nickname)}${p.is_me ? '' : safetyBtn({handle: p.handle, nick: p.nickname, c: 'quiz'})}</span>`).join('')}</div>`;
  } else if (s.phase === 'domanda' || s.phase === 'risposta') {
    const q = s.question || {q: '', options: []}, rev = s.phase === 'risposta';
    body = `<div class="qhead"><span>Domanda ${s.idx + 1}/${s.n} · ${esc(q.cat || '')}</span><b class="${left <= 5 && !rev ? 'hot' : ''}">${rev ? 'risultato' : left + ' s'}</b></div>
      <div class="qbar"><i style="width:${rev ? 0 : left / s.q_secs * 100}%"></i></div>
      <div class="qq">${esc(q.q)}</div>
      <div class="qopts">${q.options.map((o, i) => {
        const cls = rev ? (i === s.correct ? 'ok' : i === s.my_choice ? 'no' : '') : (i === s.my_choice ? 'sel' : '');
        return `<button class="${cls}" data-act="mp:qa" data-i="${i}" ${s.my_choice != null || rev || !s.me ? 'disabled' : ''}>${esc(o)}</button>`;
      }).join('')}</div>
      ${rev ? `<p class="qres">${s.my_choice == null ? 'Nessuna risposta' : s.my_choice === s.correct ? `Giusto! +${s.my_points}` : 'Sbagliato'}</p>` : s.my_choice != null ? '<p class="mu sm">Risposta inviata, attendi…</p>' : ''}`;
  } else {
    const win = s.teams[0];
    body = `<div class="qbig">${win ? `Vince <b>${esc(win.label)}</b>` : 'Quiz finito'}</div>
      ${s.me ? (s.me.claimed || Q.claimed ? '<p class="mu">Premio già incassato.</p>' : `<button class="btn" data-act="mp:qclaim">${ic('check')} Incassa i crediti</button>`) : ''}
      <div class="qplayers">${s.players.slice(0, 12).map((p, i) => `<span class="qp" style="--tc:${teamColor(p.team)}">${i + 1}. ${esc(p.avatar)} ${esc(p.nickname)} · ${p.score}${p.is_me ? '' : safetyBtn({handle: p.handle, nick: p.nickname, c: 'quiz'})}</span>`).join('')}</div>`;
  }
  const html = `<div class="k">${title} · ${esc(s.place_name || '')}${Q.chan && Q.chan.live ? ' <span class="live-dot"></span>' : ''}</div>${teams}${body}<button class="btn txt sm" data-act="mp:qclose">Chiudi</button>`;
  if (b.dataset.h !== html) { b.innerHTML = html; b.dataset.h = html; }
}
function teamColor(t) { const x = TEAMS.find(([k]) => k === t); if (x) return x[1]; let h = 0; for (const ch of String(t)) h = (h * 31 + ch.charCodeAt(0)) % 360; return `hsl(${h} 80% 60%)`; }

/* ================= AZIONI ================= */
export async function handleLive(a, el) {
  const be = MP.be, id = el.dataset.id;
  switch (a) {
    case 'mp:safe': safetyMenu(el); return true;
    case 'mp:unblock': try { await be.unblockUser(el.dataset.uid); L.blocks = null; await mpRefresh(); C().render(); C().toast('Sbloccato'); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:open-on': openForm(); return true;
    case 'mp:open-off': try { await be.setOpen(false); L.open = null; L.people = []; C().render(); C().toast('Modalità spenta'); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:tag': {
      const t = el.dataset.v;
      if (tags.has(t)) tags.delete(t); else if (tags.size < 5) tags.add(t); else return C().toast('Massimo 5 interessi', 'err'), true;
      el.classList.toggle('on', tags.has(t)); return true;
    }
    case 'mp:poke': try { await be.sendPoke(el.dataset.h, el.dataset.v); C().toast(el.dataset.v === 'sfida' ? `Sfida mandata a ${el.dataset.n}` : `Saluto mandato a ${el.dataset.n}`); C().SFX.blip(); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:poke-ok': case 'mp:poke-no': {
      try {
        const r = await be.answerPoke(id, a === 'mp:poke-ok');
        L.pokes.incoming = (L.pokes.incoming || []).filter(p => p.id !== id); C().render();
        if (r && r.quiz_id) openQuiz(r.quiz_id);
      } catch (e) { C().toast(e.message, 'err'); }
      return true;
    }
    case 'mp:claim': {
      const pos = C().userPos(), cost = +el.dataset.cost || 0, t = el.dataset.t || 'questa offerta';
      if (cost > 0 && !await C().ask(`Spendere ${cost} crediti per «${t}»? Ti do un codice valido 15 minuti da mostrare al bancone.`, `Spendi ${cost}`)) return true;
      try {
        const r = await be.claimOffer(id, pos ? pos[0] : null, pos ? pos[1] : null);
        if (r.total != null) MP.profile.credits = r.total;
        try { L.claims = await be.myClaims(); } catch (_) {}
        showClaim(L.claims.find(c => c.id === r.claim_id) || {id: r.claim_id, code: r.code, title: r.title, reward: r.reward, cost: r.cost, state: 'attivo', expires_at: r.expires_at || new Date(Date.now() + 15 * 6e4).toISOString(), venue_id: ''}, r);
        C().renderHUD(); C().renderIfView(['here', 'group']);
      } catch (e) { C().toast(e.message, 'err'); }
      return true;
    }
    case 'mp:claimShow': { const c = L.claims.find(x => x.id === id); if (c) showClaim(c); return true; }
    case 'mp:claimCancel': {
      if (!await C().ask('Annullare il buono e riavere i crediti?', 'Annulla buono', true)) return true;
      try { const r = await be.cancelClaim(id); if (r.total != null) MP.profile.credits = r.total; C().closeModal(); L.claims = await be.myClaims(); C().toast('Buono annullato: crediti restituiti'); C().renderHUD(); C().renderIfView(['here', 'group']); } catch (e) { C().toast(e.message, 'err'); }
      return true;
    }
    case 'mp:qnew': try { const sid = await be.quizCreate(el.dataset.v); await refreshHere(true); openQuiz(sid); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:qopen': try { await be.quizJoin(id, null).catch(e => { if (!/privata/.test(e.message)) throw e; }); openQuiz(id); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:qjoin': try { await be.quizJoin(Q.id, null); Q.chan && Q.chan.ping(); loadQ(); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:qteam': try { await be.quizJoin(Q.id, el.dataset.v); Q.chan && Q.chan.ping(); loadQ(); } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:qa': {
      if (Q.sending || !Q.st) return true; Q.sending = true;
      try { await be.quizAnswer(Q.id, Q.st.idx, +el.dataset.i); Q.chan && Q.chan.ping(); C().SFX.click(); await loadQ(); } catch (e) { C().toast(e.message, 'err'); }
      finally { Q.sending = false; }
      return true;
    }
    case 'mp:qclaim': try {
      const r = await be.quizClaim(Q.id); Q.claimed = true;
      if (r.total != null) { MP.profile.credits = r.total; MP.profile.xp = r.xp; }
      const sub = Q.st ? (Q.st.mode === 'squadre' ? 'Quiz a squadre' : 'Sfida') : 'Quiz'; closeQuiz();
      await C().fx({kicker: r.won ? 'Avete vinto' : 'Bella partita', t1: 'Quiz', t2: r.won ? 'Vinto' : 'Finito', sub, credits: r.credits}); C().renderHUD(); refreshHere(true);
    } catch (e) { C().toast(e.message, 'err'); } return true;
    case 'mp:qclose': closeQuiz(); return true;
  }
  return false;
}
export const isQuizOpen = () => !!Q.id;
export {notReady};
