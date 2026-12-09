// Account che restano salvati: si entra subito come ospite (anonimo); al primo credito o gruppo compare «Salva il tuo account»:
// Google (linkIdentity: stesso utente, nessun dato perso) oppure email con CODICE a 6 cifre (niente link: funziona dentro la TWA).
// Accesso su un nuovo telefono: Google o codice via email su un account esistente.
import {MP, esc, ctx, setSession, connect, signOutQuiet} from './mp.js';
import {ic} from './icons.js';
import {authProviders} from './rest.js';

const C = () => ctx();
export const A = {open: undefined, code: null, msg: '', msgKind: '', busy: false, want: false, guestFail: '', auto: false, notice: ''};
const LS = 'rione.savePrompt';
export const isGuest = () => !!(MP.session && MP.session.user && MP.session.user.is_anonymous);
const G = `<svg class="gl" viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z"/><path fill="#FBBC05" d="M10.5 28.7c-.5-1.5-.8-3-.8-4.7s.3-3.2.8-4.7l-7.9-6.1C.9 16.4 0 20.1 0 24s.9 7.6 2.6 10.9l7.9-6.2z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.2C6.5 42.6 14.6 48 24 48z"/></svg>`;
const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || '').trim());

document.addEventListener('toggle', e => { const t = e.target; if (t && t.classList && t.classList.contains('acct') && t.classList.contains('guest')) A.open = t.open; }, true);
export function initAccount() { authProviders().then(p => { MP.prov = p || {}; C().render(); }); }

/* ---------- pezzi di interfaccia ---------- */
function googleBtn(mode) {
  if (!(MP.prov && MP.prov.google)) return '';
  return `<button class="btn gbtn" data-act="mp:google" data-m="${mode}">${G}<span>Continua con Google</span></button><div class="or"><span>oppure con l'email</span></div>`;
}
function emailBlock(mode) {
  const c = A.code && A.code.mode === mode ? A.code : null;
  const msg = A.msg && (!c || true) ? `<div class="${A.msgKind === 'ok' ? 'okbox' : 'warn'}">${ic(A.msgKind === 'ok' ? 'check' : 'alert')}<div>${A.msg}</div></div>` : '';
  if (!c) return `${msg}<div class="fld"><label class="k">Email</label><input class="in svE" type="email" inputmode="email" autocomplete="email" placeholder="nome@esempio.it"></div>
    <button class="btn" data-act="mp:ecode" data-m="${mode}">${ic('mail')} Mandami il codice</button>
    <p class="mu sm mt8">Ricevi un codice di 6 cifre: niente password e niente link da aprire.</p>`;
  return `<div class="okbox">${ic('mail')}<div>Codice inviato a <b>${esc(c.email)}</b>. Scrivilo qui sotto (controlla anche lo spam).</div></div>${msg}
    <div class="fld"><label class="k">Codice a 6 cifre</label><input class="in svC otp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="······" aria-label="Codice a 6 cifre"></div>
    <button class="btn" data-act="mp:vcode" data-m="${mode}">${ic('check')} Conferma</button>
    <div class="two mt8"><button class="btn txt sm" data-act="mp:ecode" data-m="${mode}" data-resend="1">Rimanda il codice</button><button class="btn txt sm" data-act="mp:ereset">Cambia email</button></div>`;
}
export function viewLogin() {
  if (!A.want && !A.guestFail && !A.auto && !(MP.prov && MP.prov.anonymous === false)) { A.auto = true; setTimeout(guestStart, 0); }
  if (A.auto && !A.want && !A.guestFail) return `<div class="k">Rione</div><div class="h1">Ci siamo quasi</div><p class="mu">Preparo il tuo profilo ospite…</p>`;
  return `<div class="k">Rione</div><div class="h1">${A.want ? 'Accedi al tuo account' : 'Entra nel gioco'}</div>
    ${MP.pendingQR ? `<div class="okbox">${ic('pin')} <div>Hai inquadrato il QR di un locale: appena entri, il check-in parte da solo.</div></div>` : ''}
    ${A.notice ? `<div class="warn">${ic('alert')}<div>${A.notice}</div></div>` : ''}
    <p class="mu">${A.want ? 'Su un nuovo telefono ritrovi crediti, gruppi e amici.' : 'Per i gruppi, il check-in nei locali e i quiz serve un profilo.'}</p>
    ${A.guestFail && !A.want ? `<div class="warn">${ic('alert')}<div>L'accesso come ospite non è disponibile: entra con Google o con l'email.</div></div>` : ''}
    ${googleBtn('login')}${emailBlock('login')}
    ${!A.want && !A.guestFail ? '' : `<button class="btn txt mt8" data-act="mp:guest">Gioca come ospite</button>`}
    <p class="mu sm mt">La posizione si condivide solo col tuo gruppo e solo con l'app aperta. <a class="lnk" href="privacy.html" target="_blank" rel="noopener">Privacy</a></p>`;
}
export function accountCard() {
  const u = MP.session && MP.session.user; if (!u) return '';
  if (isGuest()) {
    const worth = (MP.profile && MP.profile.credits > 0) || MP.groups.length;
    return `<details class="acct guest" ${(A.open === undefined ? worth || A.code || A.msg : A.open) ? 'open' : ''}><summary><span class="ico">${ic('user')}</span><span><b>Salva il tuo account</b><small>Ora giochi come ospite su questo telefono</small></span></summary>
      <p class="mu sm">Se cambi telefono o cancelli i dati del browser perdi crediti e gruppi. Salvalo in 20 secondi:</p>
      <div class="svform">${googleBtn('save')}${emailBlock('save')}</div>
      <button class="btn txt sm" data-act="mp:wantLogin">Ho già un account: accedi</button></details>`;
  }
  const email = u.email || '', prov = (u.app_metadata && u.app_metadata.provider) || '';
  const via = email ? esc(email) : prov === 'google' ? 'Google' : 'account salvato';
  return `<div class="acct saved">${ic('check', 'sm')}<span>Account salvato · ${via}</span></div>`;
}
export function openSavePrompt() {
  C().modal(`<div class="k">Rione</div><div class="h2">Salva il tuo account</div>
    <p class="mu">Stai giocando come ospite: se cambi telefono perdi crediti e gruppi. Salvalo ora, ci vuole poco.</p>
    <div class="svform">${googleBtn('save')}${emailBlock('save')}</div>
    <button class="btn txt mt8" data-act="mp:saveLater">Più tardi</button>`);
}
// invito: al primo credito o all'ingresso in un gruppo, al massimo una volta ogni 3 giorni
let promptT = null;
export function maybeSavePrompt() {
  if (!isGuest() || !MP.profile || !(MP.profile.credits > 0 || MP.groups.length)) return;
  try { if (Date.now() - (+localStorage.getItem(LS) || 0) < 3 * 864e5) return; } catch (_) {}
  clearTimeout(promptT);
  promptT = setTimeout(() => {
    const m = document.getElementById('modal'); if (!isGuest() || (m && !m.hidden)) return;
    try { localStorage.setItem(LS, String(Date.now())); } catch (_) {}
    openSavePrompt();
  }, 3500);
}

/* ---------- azioni ---------- */
let guestP = null;
export function guestStart() {
  if (MP.uid) return Promise.resolve();
  if (guestP) return guestP;
  guestP = (async () => {
    try { if (!MP.be) await connect(); if (MP.uid) return; const r = await MP.be.signInAnon(); await setSession(r && r.session); }
    catch (e) { A.guestFail = e.message || 'no'; }
    A.auto = false; C().render();
  })().finally(() => { guestP = null; });
  return guestP;
}
// ingresso immediato da ospite: appena il giocatore ha un nome (fine onboarding) e non ha ancora una sessione
export function autoGuest() { if (MP.enabled && !MP.uid && !MP.session && !A.want && !A.guestFail && !(MP.prov && MP.prov.anonymous === false)) guestStart(); }
const field = (el, sel) => { const root = el.closest('.svform') || el.closest('#mbox') || document; return (root.querySelector(sel) || document.querySelector(sel) || {}).value || ''; };
const reRender = () => { C().render(); const f = document.querySelector('#mbox .svform'); if (f) f.innerHTML = `${googleBtn('save')}${emailBlock('save')}`; };
function setMsg(m, kind) { A.msg = m || ''; A.msgKind = kind || ''; }
const inModal = el => !!el.closest('#mbox');
export async function handleAccount(a, el) {
  const mode = el && el.dataset ? el.dataset.m : '';
  switch (a) {
    case 'mp:guest': A.want = false; A.guestFail = ''; A.auto = true; guestStart(); C().render(); return true;
    case 'mp:wantLogin': {
      if (isGuest() && (MP.profile && (MP.profile.credits > 0 || MP.groups.length))) {
        if (!await C().ask('Se accedi con un altro account, i crediti e i gruppi di questo profilo ospite andranno persi. Continuare?', 'Accedi', true)) return true;
      }
      document.getElementById('modal').hidden = true; A.want = true; A.code = null; setMsg(''); await signOutQuiet(); C().render(); return true;
    }
    case 'mp:saveLater': try { localStorage.setItem(LS, String(Date.now())); } catch (_) {} C().closeModal(); return true;
    case 'mp:ereset': A.code = null; setMsg(''); reRender(); return true;
    case 'mp:ecode': {
      const email = el.dataset.resend && A.code ? A.code.email : field(el, '.svE').trim();
      if (!emailOk(email)) { setMsg('Scrivi un\'indirizzo email valido.'); reRender(); return true; }
      try {
        if (mode === 'save') await MP.be.saveEmail(email); else await MP.be.signInCode(email, false);
        A.code = {email, mode}; setMsg(el.dataset.resend ? 'Codice rimandato.' : '', 'ok');
      } catch (e) {
        const m = String(e.message || '');
        if (/already|registered|exists|taken|duplicate/i.test(m)) setMsg('Questa email ha già un account Rione. <button class="lnk" data-act="mp:wantLogin">Accedi con quella</button> (il profilo ospite verrà sostituito).');
        else if (/signups? not allowed|not found|no user|invalid login/i.test(m)) setMsg('Non c\'è nessun account con questa email. Controlla l\'indirizzo oppure gioca come ospite e salvalo dopo.');
        else if (/rate|seconds|too many|limit/i.test(m)) setMsg('Troppe richieste: aspetta un minuto e riprova (il servizio email gratuito ha dei limiti).');
        else setMsg(esc(m));
      }
      reRender(); return true;
    }
    case 'mp:vcode': {
      const tok = field(el, '.svC').replace(/\D/g, '');
      if (tok.length !== 6 || !A.code) { setMsg('Il codice ha 6 cifre.'); reRender(); return true; }
      try {
        const r = mode === 'save' ? await MP.be.verifySave(A.code.email, tok) : await MP.be.verifyCode(A.code.email, tok);
        const s = r && r.session; A.code = null; setMsg(''); A.want = false;
        if (s) await setSession(s);
        C().closeModal(); C().toast(mode === 'save' ? 'Account salvato: ora crediti e gruppi ti seguono ovunque' : 'Bentornato!'); C().render();
      } catch (e) { setMsg(/expired|invalid|token/i.test(e.message) ? 'Codice errato o scaduto: controlla le cifre o rimanda il codice.' : esc(e.message)); reRender(); }
      return true;
    }
    case 'mp:google': {
      try { if (mode === 'save') await MP.be.linkGoogle(); else await MP.be.signInGoogle(); }
      catch (e) {
        MP.prov = Object.assign({}, MP.prov, {google: false});      // provider non attivo o collegamento manuale spento: il pulsante sparisce
        C().toast('Accesso con Google non ancora disponibile: usa l\'email', 'err'); C().render();
      }
      return true;
    }
  }
  return false;
}
// ritorno da Google: se quell'account Google è già di un altro utente Rione
export function readAuthError() {
  const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = q.get('error_code') || h.get('error_code') || '', d = q.get('error_description') || h.get('error_description') || '';
  if (!code && !d) return;
  if (/identity_already_exists|already linked|already been registered/i.test(code + ' ' + d)) A.notice = 'Questo account Google ha già un profilo Rione. Usa «Continua con Google» qui sotto per entrarci (il profilo ospite attuale verrà sostituito).';
  else A.notice = 'Accesso non riuscito: ' + esc(d || code).slice(0, 140);
  try { history.replaceState(null, '', location.pathname); } catch (_) {}
}
