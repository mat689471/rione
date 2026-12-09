// Stato dell'app dietro un'interfaccia "backend".
// Fase 1: backend locale (localStorage, un solo dispositivo).
// Fase 2: si sostituisce con createSupabaseBackend() da supabase.js senza toccare la UI.
//
// Interfaccia backend (tutti i metodi possono restituire Promise):
//   name                         'local' | 'supabase'
//   loadState()                  -> oggetto stato o null
//   saveState(state)             salva lo stato completo (locale) / sincronizza (remoto)
//   publishMission(mission)      fase 2: inserisce la missione e restituisce un id condivisibile; locale: null (si usa il link base64)
//   recordCompletion(c)          {kind:'luogo'|'missione', placeId?, missionId?, credits, hearts, at, lat, lng}
//   listSponsored(bbox)          [{id,name,cat,lat,lng,mult,offer,demo}]  bbox=[west,south,east,north]
//   updatePresence(pos)          fase 2: posizione del giocatore (tabella presence)
//   subscribePlayers(bbox, cb)   fase 2: giocatori vicini in tempo reale; restituisce funzione per annullare
import {SPONSORED_DEMO} from './places.js';

const KEY = 'missioni.v2', OLD_KEY = 'missioni.v1';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export {uid};

export const DEF_REWARDS = [
  {e: '☕', n: 'Caffè offerto', c: 3},
  {e: '🎬', n: 'Scelgo io il film', c: 2},
  {e: '🎵', n: 'Scelgo io la musica in auto', c: 5},
  {e: '🛋️', n: 'Giornata senza faccende', c: 8},
  {e: '🍝', n: 'Cena fuori offerta', c: 10}
];

export function fresh() {
  return {
    v: 2,
    me: {name: '', partner: ''}, missions: [], draft: null,
    myRewards: DEF_REWARDS.map(r => ({...r, id: uid()})),
    partnerRewards: [], partnerRewardsFrom: '',
    // cuori = economia di coppia (v1); crediti = moneta di gioco virtuale (v2); xp = esperienza per i livelli
    wallet: {earned: 0, spent: 0, credits: 0, creditsEarned: 0, xp: 0}, purchases: [], redeems: [],
    stats: {sent: 0, heartsGiven: 0, placesDone: 0},
    placeMissions: [], completions: [],
    settings: {publicUrl: '', sound: true, threeD: true, poiLabels: true, demo: false}
  };
}

function normalize(raw) {
  const f = fresh(), S = Object.assign(f, raw || {});
  S.settings = Object.assign(fresh().settings, S.settings || {});
  S.me = Object.assign({name: '', partner: ''}, S.me || {});
  S.wallet = Object.assign(fresh().wallet, S.wallet || {});
  S.stats = Object.assign(fresh().stats, S.stats || {});
  for (const k of ['missions', 'myRewards', 'partnerRewards', 'purchases', 'redeems', 'placeMissions', 'completions']) if (!Array.isArray(S[k])) S[k] = [];
  if (S.completions.length > 500) S.completions = S.completions.slice(-500);
  return S;
}

export const localBackend = {
  name: 'local',
  loadState() {
    try {
      const v2 = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v2) return v2;
      const v1 = JSON.parse(localStorage.getItem(OLD_KEY) || 'null'); // migrazione dalla v1 (stessa origine)
      if (v1) { v1.wallet = Object.assign({}, v1.wallet, {xp: (v1.wallet?.earned || 0) * 20}); delete v1.settings?.tiles; return v1; }
    } catch (e) {}
    return null;
  },
  saveState(S) { localStorage.setItem(KEY, JSON.stringify(S)); },
  async publishMission() { return null; },
  async recordCompletion() { return true; },
  // solo il locale FINTO della modalità demo (i locali veri arrivano da rest.js listVenues)
  async listSponsored(bbox) {
    if (!S.settings.demo) return [];
    if (!bbox) return SPONSORED_DEMO;
    const [w, s, e, n] = bbox;
    return SPONSORED_DEMO.filter(p => p.lng >= w && p.lng <= e && p.lat >= s && p.lat <= n);
  },
  async updatePresence() {},
  subscribePlayers() { return () => {}; }
};

let backend = localBackend;
export const getBackend = () => backend;
export function useBackend(b) { backend = b; }

export const S = normalize(backend.loadState());
const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function save() {
  try { backend.saveState(S); }
  catch (e) { listeners.forEach(fn => fn({type: 'error', error: e})); return false; }
  listeners.forEach(fn => fn({type: 'saved'}));
  return true;
}
export function resetAll() { try { localStorage.removeItem(KEY); localStorage.removeItem(OLD_KEY); } catch (_) {} }

/* ---- livelli: XP da missioni (cuori x20) e da posti (crediti) ---- */
export const TITLES = ['Recluta', 'Galoppino', 'Fattorino', 'Agente', 'Specialista', 'Veterano', 'Asso', 'Campione', 'Leggenda', 'Mito'];
export function lvl(xp) {
  let l = 1, acc = 0, need = 100;
  while (xp >= acc + need) { acc += need; l++; need = 100 + (l - 1) * 60; }
  return {l, into: xp - acc, need, title: TITLES[Math.min(l - 1, TITLES.length - 1)]};
}
export const heartsWallet = () => S.wallet.earned - S.wallet.spent;
export const byId = id => S.missions.find(m => m.id === id);
