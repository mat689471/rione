// Chiamate pubbliche al database SENZA caricare supabase-js (più leggero all'avvio):
// elenco dei locali aderenti e versione delle funzioni installate (app_features).
import {CONFIG} from './config.js';
const cfg = () => window.__MISSIONI_CONFIG__ || CONFIG;
export const hasCloud = () => { const c = cfg(); return !!(c && c.supabaseUrl && c.anonKey); };

async function rpc(name, body, ms = 8000) {
  const c = cfg(); if (!hasCloud()) throw new Error('offline');
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(`${c.supabaseUrl}/rest/v1/rpc/${name}`, {method: 'POST', signal: ctl.signal,
      headers: {apikey: c.anonKey, Authorization: `Bearer ${c.anonKey}`, 'Content-Type': 'application/json'}, body: JSON.stringify(body || {})});
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

// Funzioni presenti sul server: finché APPLY_LIVE.sql non è applicato torna {} e le novità restano spente.
let featP = null;
export function features() {
  if (!featP) featP = rpc('app_features', {}, 6000).then(f => (f && typeof f === 'object' ? f : {})).catch(() => ({}));
  return featP;
}

// Provider di accesso attivi sul progetto (Google sì/no): endpoint pubblico di GoTrue. Se non risponde, Google resta nascosto.
let provP = null;
export function authProviders() {
  if (!provP) provP = (async () => {
    const c = cfg(); if (!hasCloud()) return {};
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(`${c.supabaseUrl}/auth/v1/settings`, {headers: {apikey: c.anonKey}, signal: ctl.signal});
      const j = await r.json(); return {google: !!(j.external && j.external.google), email: !(j.external && j.external.email === false), anonymous: j.external ? j.external.anonymous_users !== false : true};
    } catch (_) { return {}; } finally { clearTimeout(t); }
  })();
  return provP;
}

let cache = {key: '', at: 0, list: []};
export async function listVenues(bbox) {
  const f = await features();
  if (!f.venues) return [];
  const [w, s, e, n] = bbox.map(x => Math.round(x * 50) / 50);
  const key = [w, s, e, n].join(',');
  if (cache.key === key && Date.now() - cache.at < 60000) return cache.list;
  const rows = await rpc('venues_public', {p_w: w - .02, p_s: s - .02, p_e: e + .02, p_n: n + .02});
  const list = (rows || []).map(v => ({id: v.place_id, venueId: v.id, name: v.name, cat: v.cat, lat: +v.lat, lng: +v.lng, venue: true, sponsor: true, mult: 1,
    address: v.address, city: v.city, offers: v.offers || [], events: v.events || [],
    offer: (v.offers || [])[0] ? `${v.offers[0].title}: ${v.offers[0].reward || ''}` : ''}));
  cache = {key, at: Date.now(), list};
  return list;
}
