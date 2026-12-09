// Pagina admin minima: approvazione dei locali e segnalazioni (Blocca/Segnala). Tutto passa da funzioni che controllano is_admin().
import {CONFIG} from './config.js';
import {features} from './rest.js';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const REASON = {spam: 'Spam', molestie: 'Molestie', contenuti_inappropriati: 'Contenuti inappropriati', profilo_falso: 'Profilo falso', minorenne: 'Possibile minorenne', altro: 'Altro'};
const app = $('#app');
let be, session = null, venues = [], reports = [], tabV = 'in_attesa', tabR = 'aperta', sent = '', err = '';
const fmt = t => t ? new Date(t).toLocaleString('it-IT', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
function toast(m, e) { const t = document.createElement('div'); t.className = 'toast-p' + (e ? ' err' : ''); t.textContent = m; document.body.appendChild(t); setTimeout(() => t.remove(), 3200); }

async function boot() {
  const f = await features();
  if (!f.venues || !f.safety) { app.innerHTML = '<div class="warn"><div>Le funzioni di moderazione non sono ancora installate sul database: esegui <b>supabase/APPLY_LIVE.sql</b> nel SQL Editor di Supabase.</div></div>'; return; }
  const {createSupabaseBackend} = await import('./supabase.js');
  be = await createSupabaseBackend(window.__MISSIONI_CONFIG__ || CONFIG);
  be.onAuth((ev, s) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { session = s; load(); } });
  session = await be.session().catch(() => null);
  load();
}
async function load() {
  err = '';
  if (session) {
    try { [venues, reports] = await Promise.all([be.rpc('admin_venues', {p_status: tabV === 'tutti' ? null : tabV}), be.rpc('admin_reports', {p_status: tabR === 'tutte' ? null : tabR})]); }
    catch (e) { err = e.message; venues = []; reports = []; }
  }
  render();
}
function render() {
  if (!session) {
    app.innerHTML = `<div class="card"><p>Accedi con l'account admin (il tuo id deve essere nella tabella <code>admins</code>).</p>
      ${sent ? `<div class="okbox">Link inviato a ${esc(sent)}</div>` : ''}
      <div class="fld"><input id="aE" class="in" type="email" placeholder="email"></div><button class="btn" id="aS">Mandami il link</button></div>`;
    $('#aS').onclick = async () => { try { await be.signInEmail($('#aE').value.trim()); sent = $('#aE').value.trim(); render(); } catch (e) { toast(e.message, true); } };
    return;
  }
  if (err) { app.innerHTML = `<div class="warn"><div>${esc(err)}${/admin/i.test(err) ? `<br>Il tuo id utente: <code>${esc(session.user.id)}</code>. Aggiungilo con <code>insert into public.admins(user_id) values ('${esc(session.user.id)}');</code>` : ''}</div></div><button class="btn txt" id="aOut">Esci</button>`; $('#aOut').onclick = () => be.signOut(); return; }
  const tabs = (cur, list, key) => `<div class="btnrow">${list.map(([k, l]) => `<button class="btn ${k === cur ? '' : 'ghost'} sm" data-${key}="${k}">${l}</button>`).join('')}</div>`;
  app.innerHTML = `<h2 class="sec">Locali</h2>${tabs(tabV, [['in_attesa', 'In attesa'], ['approvato', 'Approvati'], ['sospeso', 'Sospesi'], ['rifiutato', 'Rifiutati'], ['tutti', 'Tutti']], 'tv')}
    ${venues.map(v => `<div class="card"><div class="top" style="margin:0"><div><b style="font-size:18px">${esc(v.name)}</b> <span class="small">${esc(v.cat)}</span><div class="small">${esc([v.address, v.city].filter(Boolean).join(', '))} · <a class="lnk" target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${v.lat}&mlon=${v.lng}#map=18/${v.lat}/${v.lng}">mappa ↗</a></div>
      <div class="small">Referente: ${esc(v.contact_name || '—')} · ${esc(v.contact_phone || '')} ${esc(v.contact_email || '')} · richiesto ${fmt(v.created_at)}</div></div><span class="st-chip ${v.status}">${esc(v.status)}</span></div>
      <div class="fld mt8"><input class="in" id="n-${v.id}" maxlength="200" placeholder="Nota per il locale (facoltativa)" value="${esc(v.admin_note || '')}"></div>
      <div class="btnrow">${v.status !== 'approvato' ? `<button class="btn sm" data-vs="approvato" data-id="${v.id}">Approva</button>` : ''}${v.status === 'in_attesa' ? `<button class="btn ghost sm" data-vs="rifiutato" data-id="${v.id}">Rifiuta</button>` : ''}${v.status === 'approvato' ? `<button class="btn ghost sm" data-vs="sospeso" data-id="${v.id}">Sospendi</button>` : ''}</div></div>`).join('') || '<p class="mu">Nessun locale.</p>'}
    <h2 class="sec">Segnalazioni</h2>${tabs(tabR, [['aperta', 'Aperte'], ['azione', 'Con azione'], ['chiusa', 'Chiuse'], ['tutte', 'Tutte']], 'tr')}
    ${reports.map(r => `<div class="card"><div class="top" style="margin:0"><div><b style="font-size:17px">${esc(REASON[r.reason] || r.reason)}</b> · ${esc(r.context)} · <span class="small">${fmt(r.created_at)}</span>
      <div>Segnalato: <b>${esc(r.reported_nick || '(account eliminato)')}</b> ${r.reported_banned ? '<span class="st-chip sospeso">bannato</span>' : ''} <span class="small">(${r.reported_total} segnalazioni in totale)</span></div>
      <div class="small">Da: ${esc(r.reporter_nick || '—')} · posto: ${esc(r.place_id || '—')}</div>
      ${r.details ? `<p>«${esc(r.details)}»</p>` : ''}${r.snapshot ? `<div class="small">Al momento della segnalazione: ${esc(r.snapshot.nickname || '')} ${esc(r.snapshot.bio || '')} ${(r.snapshot.tags || []).map(esc).join(', ')}</div>` : ''}</div><span class="st-chip">${esc(r.status)}</span></div>
      <div class="fld mt8"><input class="in" id="rn-${r.id}" maxlength="200" placeholder="Nota interna" value="${esc(r.admin_note || '')}"></div>
      <div class="btnrow"><button class="btn ghost sm" data-rs="chiusa" data-id="${r.id}">Chiudi (nessuna azione)</button><button class="btn sm danger-b" data-rs="azione" data-ban="1" data-id="${r.id}">Sospendi l'account</button>${r.reported_banned ? `<button class="btn txt sm" data-unban="${r.reported}">Togli sospensione</button>` : ''}</div></div>`).join('') || '<p class="mu">Nessuna segnalazione.</p>'}
    <p class="small mt">Admin: ${esc(session.user.email || session.user.id)} · <button class="lnk" id="aOut">esci</button></p>`;
  document.querySelectorAll('[data-tv]').forEach(b => b.onclick = () => { tabV = b.dataset.tv; load(); });
  document.querySelectorAll('[data-tr]').forEach(b => b.onclick = () => { tabR = b.dataset.tr; load(); });
  document.querySelectorAll('[data-vs]').forEach(b => b.onclick = async () => { try { await be.rpc('admin_set_venue_status', {p_venue: b.dataset.id, p_status: b.dataset.vs, p_note: $('#n-' + b.dataset.id).value}); toast('Fatto'); load(); } catch (e) { toast(e.message, true); } });
  document.querySelectorAll('[data-rs]').forEach(b => b.onclick = async () => {
    if (b.dataset.ban && !confirm('Sospendere l\'account segnalato? Sparirà dalle funzioni social per tutti.')) return;
    try { await be.rpc('admin_resolve_report', {p_id: +b.dataset.id, p_status: b.dataset.rs, p_note: $('#rn-' + b.dataset.id).value, p_ban: !!b.dataset.ban}); toast('Fatto'); load(); } catch (e) { toast(e.message, true); }
  });
  document.querySelectorAll('[data-unban]').forEach(b => b.onclick = async () => { try { await be.rpc('admin_set_ban', {p_user: b.dataset.unban, p_ban: false}); load(); } catch (e) { toast(e.message, true); } });
  $('#aOut').onclick = () => be.signOut();
}
boot().catch(e => { app.innerHTML = `<div class="warn"><div>${esc(e.message)}</div></div>`; });
