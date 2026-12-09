// Pagina dei locali: adesione, stato dell'approvazione, QR, statistiche aggregate, offerte, eventi, convalida codici.
// Il proprietario vede SOLO il proprio locale e numeri aggregati (RLS + funzioni in supabase/migrations/003).
import {CONFIG} from './config.js';
import {features} from './rest.js';
import {qrSVG, checkinUrl} from './qr.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const CATS = [['bar', 'Bar / pub'], ['caffe', 'Caffè / pasticceria'], ['ristorante', 'Ristorante / pizzeria'], ['negozio', 'Negozio'], ['palestra', 'Palestra / sport'], ['parco', 'Parco / svago'], ['monumento', 'Cultura / altro']];
const KINDS = [['evento', 'Evento'], ['quiz', 'Quiz'], ['sfida', 'Sfida'], ['musica', 'Musica dal vivo'], ['sport', 'Partita / sport']];
const ST = {in_attesa: 'In attesa di approvazione', approvato: 'Approvato', rifiutato: 'Non approvato', sospeso: 'Sospeso'};
const app = $('#app');
let pendingR = (() => { const m = location.hash.match(/[#&]r=([A-Za-z0-9]{5})/); const v = location.hash.match(/[#&]v=([0-9a-f-]{36})/); return m ? {code: m[1].toUpperCase(), venue: v ? v[1] : ''} : null; })();
let be = null, sb = null, session = null, feat = {}, venues = [], pos = null, sent = '', showForm = false, scrolled = false;

function toast(m, err) { const t = document.createElement('div'); t.className = 'toast-p' + (err ? ' err' : ''); t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }
const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString('it-IT', {weekday: 'short', day: 'numeric', month: 'short'});
const fmtDT = t => t ? new Date(t).toLocaleString('it-IT', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';

async function boot() {
  const cfg = window.__MISSIONI_CONFIG__ || CONFIG;
  if (!cfg.supabaseUrl) { app.innerHTML = '<p class="mu">Servizio non configurato.</p>'; return; }
  feat = await features();
  const {createSupabaseBackend} = await import('./supabase.js');
  be = await createSupabaseBackend(cfg); sb = be.client;
  be.onAuth((ev, s) => { if (['SIGNED_IN', 'SIGNED_OUT', 'INITIAL_SESSION', 'TOKEN_REFRESHED'].includes(ev)) { const ch = (s && s.user && s.user.id) !== (session && session.user && session.user.id); session = s; if (ch) load(); } });
  session = await be.session().catch(() => null);
  await load();
}
async function load() {
  if (!session) return render();
  if (!feat.venues) return render();
  try {
    const {data, error} = await sb.from('venues').select('*').order('created_at');
    if (error) throw error;
    const list = data || [];
    for (const v of list) if (v.status === 'approvato') {
      const [red, sum, stats, offers, events] = await Promise.all([
        feat.redeem ? be.rpc('venue_redemptions', {p_venue: v.id, p_days: 30}).catch(() => null) : null,
        be.rpc('venue_summary', {p_venue: v.id}), be.rpc('venue_stats', {p_venue: v.id, p_days: 14}),
        sb.from('venue_offers').select('*').eq('venue_id', v.id).order('created_at', {ascending: false}),
        sb.from('venue_events').select('*').eq('venue_id', v.id).order('starts_at', {ascending: false}).limit(20)]);
      Object.assign(v, {red, sum, stats: stats || [], offers: offers.data || [], events: events.data || []});
    }
    venues = list;
  } catch (e) { venues = []; toast(e.message || 'Errore', true); }
  render();
}

function render() {
  if (!feat.venues) {
    app.innerHTML = `<div class="card"><h3 style="margin-top:0">Le adesioni aprono a breve</h3><p class="mu">Stiamo attivando il servizio per i locali. Torna su questa pagina tra qualche giorno: il modulo comparirà qui.</p></div>`;
    return;
  }
  if (!session) {
    app.innerHTML = `<div class="card"><p>Per aderire e poi gestire il locale serve un accesso. Niente password: ricevi un link via email.</p>
      ${sent ? `<div class="okbox">Link inviato a <b>${esc(sent)}</b>. Aprilo da questo dispositivo.</div>` : ''}
      <div class="fld"><label class="k" for="lEmail">Email del locale</label><input id="lEmail" class="in" type="email" autocomplete="email" placeholder="info@illocale.it"></div>
      <button class="btn" id="lSend">Mandami il link di accesso</button>
      <button class="btn txt mt8" id="lAnon">Continua senza email (solo su questo dispositivo)</button>
      <p class="small">Senza email l'accesso resta solo su questo browser: se cancelli i dati perdi il pannello. Consigliamo l'email.</p></div>`;
    $('#lSend').onclick = async () => {
      const v = $('#lEmail').value.trim(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return toast('Email non valida', true);
      try { await be.signInEmail(v); sent = v; render(); } catch (e) { toast(e.message, true); }
    };
    $('#lAnon').onclick = async () => { try { const r = await be.signInAnon(); session = r && r.session; await load(); } catch (e) { toast('Accesso senza email non disponibile: usa l\'email', true); } };
    return;
  }
  let h = venues.map(panel).join('');
  if (!venues.length || showForm) h += form();
  else if (venues.length < 3) h += `<button class="btn ghost" id="lMore" style="max-width:320px">Aggiungi un altro locale</button>`;
  h += `<p class="small mt">Accesso: ${esc(session.user.email || 'senza email, solo su questo dispositivo')} · <button class="lnk" id="lOut">esci</button></p>`;
  app.innerHTML = h;
  wire();
  if (venues.length && !scrolled) { scrolled = true; document.getElementById('aderisci').scrollIntoView(); }
}
function form() {
  return `<div class="card" id="regCard"><h3 style="margin-top:0">Dati del locale</h3>
    <div class="row2"><div class="fld"><label class="k" for="rN">Nome del locale</label><input id="rN" class="in" maxlength="60" placeholder="Bar Centrale"></div>
      <div class="fld"><label class="k" for="rC">Tipo</label><select id="rC" class="in">${CATS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>
    <div class="row2"><div class="fld"><label class="k" for="rA">Indirizzo</label><input id="rA" class="in" maxlength="120" placeholder="Via Roma 1"></div>
      <div class="fld"><label class="k" for="rT">Città</label><input id="rT" class="in" maxlength="60" placeholder="Massa"></div></div>
    <div class="fld"><span class="k">Posizione sulla mappa</span><div class="btnrow"><button class="btn ghost sm" id="rGeo" type="button">Cerca l'indirizzo</button><button class="btn ghost sm" id="rMe" type="button">Usa la mia posizione (se sei nel locale)</button></div>
      <p class="small" id="rPos">${pos ? `Posizione: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} ${pos.label ? '· ' + esc(pos.label) : ''}` : 'Nessuna posizione ancora: serve per il controllo dei 150 m del QR.'}</p></div>
    <div class="row2"><div class="fld"><label class="k" for="rR">Referente</label><input id="rR" class="in" maxlength="60" placeholder="Nome e cognome"></div>
      <div class="fld"><label class="k" for="rP">Telefono</label><input id="rP" class="in" type="tel" maxlength="30" placeholder="+39 …"></div></div>
    <div class="fld"><label class="k" for="rE">Email di contatto</label><input id="rE" class="in" type="email" maxlength="120" value="${esc(session.user.email || '')}"></div>
    <label class="tog"><input type="checkbox" id="rOk"> <span>Confermo di rappresentare questo locale e ho letto l'<a class="lnk" href="privacy.html" target="_blank">informativa privacy</a></span></label>
    <button class="btn mt8" id="rSend">Invia la richiesta di adesione</button>
    <p class="small">Gratis. Approviamo a mano ogni locale. Telefono ed email servono solo a noi per verificarlo e non compaiono nell'app.</p></div>`;
}
function panel(v) {
  let h = `<div class="card" data-v="${v.id}"><div class="top" style="margin:0"><div><span class="k">Il tuo locale</span><h3 style="margin:2px 0 0;font-family:var(--cond);font-size:28px;text-transform:uppercase">${esc(v.name)}</h3><div class="small">${esc([v.address, v.city].filter(Boolean).join(', '))}</div></div><span class="st-chip ${v.status}">${ST[v.status] || v.status}</span></div>`;
  if (v.status === 'in_attesa') return h + `<p>Abbiamo ricevuto la richiesta. Ti contatteremo per una verifica veloce e poi qui compariranno il QR, le statistiche e le offerte.</p></div>`;
  if (v.status !== 'approvato') return h + `<p>${v.admin_note ? esc(v.admin_note) : 'Per informazioni scrivici dal contatto nell\'informativa privacy.'}</p></div>`;
  const s = v.sum || {}, url = checkinUrl(v.qr_token);
  h += `<div class="nums">
    <div class="num"><b>${s.here_now ?? 0}</b><span>dentro adesso (col QR)</span></div>
    <div class="num"><b>${s.visits_30d ?? 0}</b><span>visite verificate · 30 gg</span></div>
    <div class="num"><b>${s.players_30d ?? 0}</b><span>giocatori unici · 30 gg</span></div>
    <div class="num"><b>${s.returning_30d ?? 0}</b><span>tornati 2+ volte · 30 gg</span></div>
    <div class="num"><b>${s.claims_30d ?? 0}/${s.redeemed_30d ?? 0}</b><span>offerte riscattate/consegnate</span></div></div>
    <p class="small">Solo numeri aggregati: non vedi mai chi sono i giocatori. Con pochissime visite al giorno anche un numero può far intuire qualcosa: usali per capire l'andamento, non per identificare clienti.</p>
    ${redeemBlock(v)}
    <span class="k mt">Adesivo col QR</span>
    <div class="qrbox"><div class="qr">${qrSVG(url)}</div><div><div class="btnrow"><a class="btn sm" target="_blank" href="qr.html?t=${encodeURIComponent(v.qr_token)}&n=${encodeURIComponent(v.name)}">Stampa adesivo A6</a><button class="btn ghost sm" data-rotate="${v.id}">Rigenera QR</button></div>
      <p class="small">Il QR funziona solo a meno di 150 m dal locale, una volta ogni 20 ore per giocatore. Se qualcuno lo fotografa e lo diffonde, rigeneralo: il vecchio adesivo smette di funzionare.</p></div></div>
    <span class="k mt">Ultimi 14 giorni</span>
    ${v.stats.length ? `<table class="t"><tr><th>Giorno</th><th>Visite</th><th>Giocatori</th><th>Nuovi</th><th>Offerte</th><th>Consegnate</th></tr>${v.stats.map(r => `<tr><td>${fmtDay(r.day)}</td><td>${r.visits}</td><td>${r.players}</td><td>${r.new_players}</td><td>${r.claims}</td><td>${r.redeemed}</td></tr>`).join('')}</table>` : '<p class="small">Ancora nessuna visita verificata.</p>'}
    <span class="k mt">Offerte</span>
    ${v.offers.map(o => `<div class="item"><div><b>${esc(o.title)}</b> · ${esc(o.reward || '')}<div class="small">${o.needs_people > 1 ? `servono ${o.needs_people} persone · ` : ''}${o.cost ? `<b>${o.cost} crediti</b> · ` : feat.redeem ? 'gratis · ' : ''}${!feat.redeem && o.credits ? `+${o.credits} crediti · ` : ''}fino al ${fmtDT(o.valid_to)}${o.active ? '' : ' · <b>sospesa</b>'}</div></div><div class="btnrow"><button class="btn ghost sm" data-otog="${o.id}" data-on="${o.active ? 0 : 1}">${o.active ? 'Sospendi' : 'Riattiva'}</button><button class="btn txt sm" data-odel="${o.id}">Elimina</button></div></div>`).join('') || '<p class="small">Nessuna offerta.</p>'}
    <details><summary class="lnk" style="cursor:pointer;margin:8px 0">+ Nuova offerta</summary>
      <div class="row2"><div class="fld"><label class="k">Titolo</label><input class="in" id="oT-${v.id}" maxlength="60" placeholder="Vieni con 3 amici"></div><div class="fld"><label class="k">Premio</label><input class="in" id="oR-${v.id}" maxlength="80" placeholder="Dessert gratis"></div></div>
      <div class="row2"><div class="fld"><label class="k">Quante persone insieme</label><select class="in" id="oN-${v.id}">${[1, 2, 3, 4, 5, 6].map(n => `<option value="${n}" ${n === 4 ? 'selected' : ''}>${n === 1 ? '1 (chiunque)' : n + ' (gruppo col QR)'}</option>`).join('')}</select></div>
        <div class="fld"><label class="k">Valida fino al</label><input class="in" type="date" id="oV-${v.id}" value="${new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)}"></div></div>
      ${feat.redeem ? `<div class="fld"><label class="k">Costo per il giocatore, in crediti (0 = gratis)</label><input class="in" type="number" min="0" max="5000" step="10" value="100" id="oC-${v.id}"><p class="small">Il giocatore spende i crediti guadagnati giocando e riceve un codice valido 15 minuti: tu lo convalidi dal telefono con un tap. Un caffè vale circa 80-150 crediti.</p></div>`
        : `<div class="fld"><label class="k">Crediti di gioco extra (0-100)</label><input class="in" type="number" min="0" max="100" value="20" id="oC-${v.id}"></div>`}
      <button class="btn sm" data-onew="${v.id}" style="max-width:240px">Pubblica offerta</button></details>
    <span class="k mt">Eventi e serate</span>
    ${v.events.map(e => `<div class="item"><div><b>${esc(e.title)}</b> · ${esc((KINDS.find(k => k[0] === e.kind) || [, e.kind])[1])}<div class="small">${fmtDT(e.starts_at)}${e.ends_at ? ' → ' + fmtDT(e.ends_at) : ''}${e.details ? ' · ' + esc(e.details) : ''}</div></div><button class="btn txt sm" data-edel="${e.id}">Elimina</button></div>`).join('') || '<p class="small">Nessun evento.</p>'}
    <details><summary class="lnk" style="cursor:pointer;margin:8px 0">+ Nuovo evento</summary>
      <div class="row2"><div class="fld"><label class="k">Titolo</label><input class="in" id="eT-${v.id}" maxlength="60" placeholder="Quiz del giovedì"></div><div class="fld"><label class="k">Tipo</label><select class="in" id="eK-${v.id}">${KINDS.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div></div>
      <div class="row2"><div class="fld"><label class="k">Inizio</label><input class="in" type="datetime-local" id="eS-${v.id}"></div><div class="fld"><label class="k">Fine (facoltativa)</label><input class="in" type="datetime-local" id="eE-${v.id}"></div></div>
      <div class="fld"><label class="k">Dettagli</label><input class="in" id="eD-${v.id}" maxlength="140" placeholder="Squadre da 4, premio per i primi"></div>
      <button class="btn sm" data-enew="${v.id}" style="max-width:240px">Pubblica evento</button></details>
  </div>`;
  return h;
}
const STCH = {attivo: ['In attesa', 'wait'], usato: ['Consegnato', 'ok'], scaduto: ['Scaduto', 'no']};
const hm = t => t ? new Date(t).toLocaleTimeString('it-IT', {hour: '2-digit', minute: '2-digit'}) : '';
function redeemBlock(v) {
  if (!feat.redeem) return `<span class="k mt">Convalida un codice offerta</span>
    <div class="btnrow"><input id="cd-${v.id}" class="in cdin" maxlength="5" placeholder="ABCDE" data-v="${v.id}"><button class="btn sm" data-redeem="${v.id}">Convalida</button></div><div id="cr-${v.id}"></div>`;
  const r = v.red || {rows: [], used: 0, pending: 0};
  return `<div class="redeem"><span class="k">Convalida un premio</span>
    <p class="small">Il giocatore ti mostra un codice di 5 caratteri (o un QR). Scrivilo o scansionalo, controlla e tocca «Convalida».</p>
    <div class="btnrow"><input id="cd-${v.id}" class="in cdin" data-v="${v.id}" maxlength="5" placeholder="ABCDE" autocomplete="off" autocapitalize="characters" inputmode="text"><button class="btn sm" data-check="${v.id}">Controlla</button>
      ${'BarcodeDetector' in window ? `<button class="btn ghost sm" data-scan="${v.id}">Scansiona QR</button>` : ''}</div>
    <div id="cr-${v.id}" aria-live="polite"></div>
    <span class="k mt">Ultimi riscatti <span class="small">· ${r.used} consegnati, ${r.pending} in attesa (30 gg)</span></span>
    ${r.rows.length ? `<table class="t"><tr><th>Ora</th><th>Codice</th><th>Offerta</th><th>Stato</th></tr>${r.rows.slice(0, 15).map(x => `<tr><td>${fmtDT(x.created_at)}</td><td><code>${esc(x.code)}</code></td><td>${esc(x.title)}${x.cost ? ` <span class="small">${x.cost} cr.</span>` : ''}</td><td><span class="st-chip ${STCH[x.state][1]}">${STCH[x.state][0]}${x.state === 'usato' ? ' ' + hm(x.redeemed_at) : ''}</span></td></tr>`).join('')}</table>
    <p class="small">Lo storico non mostra mai chi ha riscattato: solo codice, offerta e orario.</p>` : '<p class="small">Ancora nessun riscatto.</p>'}</div>`;
}
async function checkCode(id, raw) {
  const code = String(raw || '').trim().toUpperCase(), out = $('#cr-' + id);
  if (code.length !== 5) return toast('Il codice ha 5 caratteri', true);
  out.innerHTML = '<p class="small">Controllo…</p>';
  try {
    const r = await be.rpc('check_claim', {p_venue: id, p_code: code});
    if (r.state === 'attivo') {
      out.innerHTML = `<div class="res wait"><div class="rs-t">${esc(r.title)}</div><div>${esc(r.reward || '')}</div><div class="small">Codice <code>${esc(code)}</code> · valido ancora ${Math.floor(r.seconds_left / 60)}:${String(r.seconds_left % 60).padStart(2, '0')}</div>
        <button class="btn big mt8" id="cf-${id}">Convalida · consegna il premio</button></div>`;
      $('#cf-' + id).onclick = async () => {
        $('#cf-' + id).disabled = true;
        try { const x = await be.rpc('redeem_claim', {p_venue: id, p_code: code});
          out.innerHTML = `<div class="res ${x.ok ? 'ok' : 'no'}"><div class="rs-t">${x.ok ? '✓ Convalidato' : esc(x.msg)}</div><div>${esc(x.title || '')}: ${esc(x.reward || '')}</div></div>`;
          if (x.ok) { $('#cd-' + id).value = ''; setTimeout(load, 2500); } }
        catch (e) { out.innerHTML = `<div class="res no">${esc(e.message)}</div>`; }
      };
    } else if (r.state === 'usato') out.innerHTML = `<div class="res no"><div class="rs-t">Già usato</div><div>${esc(r.title)} · consegnato alle ${hm(r.redeemed_at)}</div></div>`;
    else if (r.state === 'scaduto') out.innerHTML = `<div class="res no"><div class="rs-t">Scaduto</div><div>${esc(r.title)} · il giocatore ha riavuto i crediti</div></div>`;
    else out.innerHTML = `<div class="res no"><div class="rs-t">Codice non trovato</div><div class="small">Controlla le lettere (O e 0, I e 1 non si usano).</div></div>`;
  } catch (e) { out.innerHTML = `<div class="res no">${esc(e.message)}</div>`; }
}
let scanStream = null;
async function scan(id) {
  const ov = document.createElement('div'); ov.className = 'scanov';
  ov.innerHTML = '<video playsinline muted></video><div class="scanframe"></div><p>Inquadra il QR del giocatore</p><button class="btn">Chiudi</button>'; document.body.appendChild(ov);
  const stop = () => { if (scanStream) scanStream.getTracks().forEach(t => t.stop()); scanStream = null; ov.remove(); };
  ov.querySelector('button').onclick = stop;
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({video: {facingMode: 'environment'}, audio: false});
    const vid = ov.querySelector('video'); vid.srcObject = scanStream; await vid.play();
    const det = new BarcodeDetector({formats: ['qr_code']});
    const loop = async () => {
      if (!scanStream) return;
      try {
        const f = await det.detect(vid);
        for (const x of f) {
          const m = String(x.rawValue).match(/[#&]r=([A-Za-z0-9]{5})/) || String(x.rawValue).match(/^([A-Za-z0-9]{5})$/);
          if (m) { stop(); $('#cd-' + id).value = m[1].toUpperCase(); return checkCode(id, m[1]); }
        }
      } catch (_) {}
      setTimeout(loop, 250);
    };
    loop();
  } catch (e) { stop(); toast('Fotocamera non disponibile: scrivi il codice a mano', true); }
}
function wire() {
  const on = (sel, fn) => document.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
  if ($('#lOut')) $('#lOut').onclick = async () => { await be.signOut(); session = null; venues = []; render(); };
  if ($('#lMore')) $('#lMore').onclick = () => { showForm = true; render(); $('#regCard').scrollIntoView({behavior: 'smooth'}); };
  if ($('#rGeo')) $('#rGeo').onclick = geocode;
  if ($('#rMe')) $('#rMe').onclick = () => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => { pos = {lat: p.coords.latitude, lng: p.coords.longitude, label: 'la mia posizione'}; $('#rPos').textContent = `Posizione: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} · la mia posizione`; }, () => toast('Posizione non disponibile', true), {enableHighAccuracy: true, timeout: 15000}) : toast('GPS non disponibile', true);
  if ($('#rSend')) $('#rSend').onclick = register;
  on('[data-check]', b => checkCode(b.dataset.check, $('#cd-' + b.dataset.check).value));
  on('[data-scan]', b => scan(b.dataset.scan));
  on('[data-redeem]', async b => {          // vecchio flusso (server senza 006)
    const id = b.dataset.redeem, code = $('#cd-' + id).value.trim().toUpperCase(), out = $('#cr-' + id);
    if (code.length !== 5) return toast('Il codice ha 5 caratteri', true);
    try { const r = await be.rpc('redeem_claim', {p_venue: id, p_code: code}); out.innerHTML = `<div class="res ${r.ok ? 'ok' : 'no'}">${esc(r.msg)}${r.title ? ` · ${esc(r.title)}: ${esc(r.reward || '')}` : ''}</div>`; if (r.ok) setTimeout(load, 1500); }
    catch (e) { out.innerHTML = `<div class="res no">${esc(e.message)}</div>`; }
  });
  document.querySelectorAll('.cdin').forEach(i => { i.onkeydown = e => { if (e.key === 'Enter') checkCode(i.dataset.v, i.value); }; i.oninput = () => { i.value = i.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }; });
  if (pendingR) { const p = pendingR; pendingR = null; const vid = venues.find(v => v.id === p.venue && v.status === 'approvato') || venues.find(v => v.status === 'approvato'); if (vid) { $('#cd-' + vid.id).value = p.code; checkCode(vid.id, p.code); } try { history.replaceState(null, '', location.pathname); } catch (_) {} }
  on('[data-rotate]', async b => {
    if (!confirm('Rigenerare il QR? Il vecchio adesivo smetterà subito di funzionare e dovrai stamparne uno nuovo.')) return;
    try { await be.rpc('rotate_venue_token', {p_venue: b.dataset.rotate}); toast('Nuovo QR pronto: stampa il nuovo adesivo'); load(); } catch (e) { toast(e.message, true); }
  });
  on('[data-onew]', async b => {
    const id = b.dataset.onew, t = $('#oT-' + id).value.trim(), r = $('#oR-' + id).value.trim();
    if (t.length < 3 || r.length < 2) return toast('Scrivi titolo e premio', true);
    const vt = $('#oV-' + id).value ? new Date($('#oV-' + id).value + 'T23:59:00').toISOString() : null;
    const row = {venue_id: id, title: t, reward: r, needs_people: +$('#oN-' + id).value};
    if (feat.redeem) row.cost = Math.max(0, Math.min(5000, Math.round(+$('#oC-' + id).value || 0))); else row.credits = Math.max(0, Math.min(100, +$('#oC-' + id).value || 0));
    if (vt) row.valid_to = vt;
    const {error} = await sb.from('venue_offers').insert(row); if (error) return toast(error.message, true); toast('Offerta pubblicata'); load();
  });
  on('[data-otog]', async b => { const {error} = await sb.from('venue_offers').update({active: b.dataset.on === '1'}).eq('id', b.dataset.otog); if (error) toast(error.message, true); load(); });
  on('[data-odel]', async b => { if (!confirm('Eliminare l\'offerta?')) return; const {error} = await sb.from('venue_offers').delete().eq('id', b.dataset.odel); if (error) toast(error.message, true); load(); });
  on('[data-enew]', async b => {
    const id = b.dataset.enew, t = $('#eT-' + id).value.trim(), st = $('#eS-' + id).value;
    if (t.length < 3 || !st) return toast('Scrivi titolo e inizio', true);
    const row = {venue_id: id, title: t, kind: $('#eK-' + id).value, starts_at: new Date(st).toISOString(), details: $('#eD-' + id).value.trim() || null};
    if ($('#eE-' + id).value) row.ends_at = new Date($('#eE-' + id).value).toISOString();
    const {error} = await sb.from('venue_events').insert(row); if (error) return toast(error.message, true); toast('Evento pubblicato'); load();
  });
  on('[data-edel]', async b => { if (!confirm('Eliminare l\'evento?')) return; const {error} = await sb.from('venue_events').delete().eq('id', b.dataset.edel); if (error) toast(error.message, true); load(); });
}
async function geocode() {
  const q = [$('#rN').value, $('#rA').value, $('#rT').value].filter(x => x.trim()).join(', ');
  if (!$('#rA').value.trim() || !$('#rT').value.trim()) return toast('Scrivi indirizzo e città', true);
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=it&accept-language=it&q=' + encodeURIComponent($('#rA').value + ', ' + $('#rT').value));
    const j = await r.json(); if (!j[0]) return toast('Indirizzo non trovato: prova «Usa la mia posizione» dal locale', true);
    pos = {lat: +j[0].lat, lng: +j[0].lon, label: j[0].display_name.split(',').slice(0, 3).join(',')};
    $('#rPos').textContent = `Posizione: ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)} · ${pos.label}`;
  } catch (e) { toast('Ricerca non disponibile ora', true); }
}
async function register() {
  const v = id => $(id).value.trim();
  if (v('#rN').length < 2) return toast('Scrivi il nome del locale', true);
  if (!pos) return toast('Indica la posizione: «Cerca l\'indirizzo» o «Usa la mia posizione»', true);
  if (!v('#rP') && !v('#rE')) return toast('Serve un telefono o una email', true);
  if (!$('#rOk').checked) return toast('Serve la conferma', true);
  try {
    await be.rpc('register_venue', {p_name: v('#rN'), p_cat: $('#rC').value, p_address: v('#rA'), p_city: v('#rT'), p_lat: pos.lat, p_lng: pos.lng,
      p_contact_name: v('#rR'), p_phone: v('#rP'), p_email: v('#rE')});
    showForm = false; pos = null; toast('Richiesta inviata: ti contatteremo per l\'approvazione'); await load();
  } catch (e) { toast(e.message, true); }
}
window.__locali = {get venues() { return venues; }, load, setPos: p => { pos = p; }};
boot().catch(e => { app.innerHTML = `<div class="warn"><div>Servizio non raggiungibile: ${esc(e.message)}</div></div>`; });
