// Posti veri (POI di OpenStreetMap via tile OpenMapTiles + Overpass su richiesta),
// categorie in stile gioco, "missioni nei posti" e "missioni sponsorizzate".
import {P} from './icons.js';

/* ---------- categorie ---------- */
export const CATS = {
  ristorante: {label: 'Ristorante', color: '#ff8a3d', icon: 'cibo', credits: 50,
    t: ['Assaggia il piatto del giorno da {n}', 'Pranzo da {n}', 'Cena da {n}']},
  caffe: {label: 'Caffè', color: '#ffb86b', icon: 'coffee', credits: 30,
    t: ['Prendi un caffè da {n}', 'Colazione da {n}', 'Pausa dolce da {n}']},
  bar: {label: 'Bar', color: '#b38cff', icon: 'martini', credits: 40,
    t: ['Aperitivo da {n}', 'Brindisi da {n}']},
  negozio: {label: 'Negozio', color: '#56e0ff', icon: 'bag', credits: 20,
    t: ['Fai un giro da {n}', 'Scova qualcosa da {n}']},
  palestra: {label: 'Sport', color: '#5ef2b0', icon: 'dumbbell', credits: 60,
    t: ['Allenamento a {n}', 'Sessione di sport a {n}']},
  parco: {label: 'Parco', color: '#3fd17a', icon: 'trees', credits: 30,
    t: ['Passeggiata a {n}', 'Respira aria fresca a {n}']},
  monumento: {label: 'Da vedere', color: '#e9e4ff', icon: 'landmark', credits: 50,
    t: ['Visita {n}', 'Foto ricordo a {n}', 'Scopri {n}']}
};
export const SPONSOR_COLOR = '#ffc83d';

const CLS = {
  ristorante: ['restaurant', 'fast_food', 'food_court', 'pizza'],
  caffe: ['cafe', 'bakery', 'ice_cream', 'confectionery', 'pastry'],
  bar: ['bar', 'beer', 'pub', 'biergarten', 'nightclub', 'wine_bar'],
  negozio: ['shop', 'grocery', 'clothing_store', 'alcohol_shop', 'butcher', 'jewelry', 'shoes', 'florist', 'gift', 'books', 'mobile_phone',
    'furniture', 'music', 'toys', 'cosmetics', 'perfumery', 'supermarket', 'mall', 'department_store', 'deli', 'wine', 'clothes', 'boutique'],
  palestra: ['fitness', 'fitness_centre', 'sports_centre', 'sports', 'swimming_pool', 'stadium', 'climbing'],
  parco: ['park', 'garden', 'playground', 'nature_reserve', 'beach'],
  monumento: ['monument', 'attraction', 'museum', 'castle', 'art_gallery', 'artwork', 'place_of_worship', 'theatre', 'town_hall',
    'memorial', 'viewpoint', 'ruins', 'fort', 'archaeological_site', 'fountain', 'cinema']
};
const LOOKUP = {};
for (const [k, arr] of Object.entries(CLS)) for (const c of arr) LOOKUP[c] = k;
export const catOf = (cls, sub) => LOOKUP[sub] || LOOKUP[cls] || '';

// espressione MapLibre: categoria dal class/subclass del layer "poi"
function matchExpr(prop) {
  return ['match', ['get', prop], ...Object.entries(CLS).flatMap(([k, arr]) => [arr, k]), ''];
}
export const CAT_EXPR = ['let', 'sub', matchExpr('subclass'), ['case', ['!=', ['var', 'sub'], ''], ['var', 'sub'], matchExpr('class')]];
const NAME = ['coalesce', ['get', 'name:it'], ['get', 'name:latin'], ['get', 'name']];

/* ---------- icone dei posti (SVG -> immagini MapLibre, niente sprite esterni) ---------- */
function badgeSVG(color, icon, sponsor) {
  const ring = sponsor
    ? `<circle cx="32" cy="32" r="29" fill="#2a2108" stroke="${SPONSOR_COLOR}" stroke-width="4"/><circle cx="32" cy="32" r="23" fill="none" stroke="#fff3c4" stroke-width="1.2" stroke-dasharray="3 4"/>`
    : `<path d="M32 3 57 17.5v29L32 61 7 46.5v-29z" fill="#0f1433" stroke="${color}" stroke-width="3.5"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">${ring}
    <g transform="translate(18 18) scale(1.17)" fill="none" stroke="${sponsor ? SPONSOR_COLOR : color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${P[icon] || ''}</g></svg>`;
}
function loadSVG(svg) {
  return new Promise((res, rej) => {
    const img = new Image(64, 64);
    img.onload = () => res(img); img.onerror = rej;
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  });
}
export async function addPlaceIcons(map) {
  const jobs = Object.entries(CATS).map(async ([k, c]) => {
    const img = await loadSVG(badgeSVG(c.color, c.icon));
    if (!map.hasImage('poi-' + k)) map.addImage('poi-' + k, img, {pixelRatio: 2});
  });
  jobs.push(loadSVG(badgeSVG(SPONSOR_COLOR, 'star', true)).then(img => { if (!map.hasImage('poi-sponsor')) map.addImage('poi-sponsor', img, {pixelRatio: 2}); }));
  await Promise.allSettled(jobs);
}

/* ---------- layer dei posti ---------- */
export const PLACE_LAYERS = ['poi-omt', 'poi-ovp', 'poi-sponsor'];
const symbolLayout = (labels) => ({
  'icon-image': ['concat', 'poi-', ['get', 'cat']],
  'icon-size': ['interpolate', ['linear'], ['zoom'], 14, .8, 17, 1.05],
  'icon-allow-overlap': false, 'icon-padding': 2,
  'text-field': labels ? ['step', ['zoom'], '', 16, ['upcase', ['coalesce', ['get', 'nm'], '']]] : '',
  'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-letter-spacing': .08,
  'text-offset': [0, 1.5], 'text-anchor': 'top', 'text-optional': true, 'text-max-width': 9
});
const symbolPaint = {
  'text-color': ['match', ['get', 'cat'], ...Object.entries(CATS).flatMap(([k, c]) => [k, c.color]), '#ffffff'],
  'text-halo-color': '#0a0e24', 'text-halo-width': 1.6
};
export function addPlaceLayers(map, {labels = true} = {}) {
  map.addLayer({
    id: 'poi-omt', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 14,
    filter: ['all', ['has', 'name'], ['!=', CAT_EXPR, ''], ['any', ['>=', ['zoom'], 16], ['<=', ['coalesce', ['get', 'rank'], 99], 12]]],
    layout: {...symbolLayout(labels), 'icon-image': ['concat', 'poi-', CAT_EXPR],
      'text-field': labels ? ['step', ['zoom'], '', 16, ['upcase', NAME]] : '',
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99]},
    paint: {...symbolPaint, 'text-color': ['match', CAT_EXPR, ...Object.entries(CATS).flatMap(([k, c]) => [k, c.color]), '#ffffff']}
  });
  map.addSource('ovp', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  map.addLayer({id: 'poi-ovp', type: 'symbol', source: 'ovp', minzoom: 15, layout: symbolLayout(labels), paint: symbolPaint});
  map.addSource('sponsor', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  map.addLayer({id: 'sponsor-glow', type: 'circle', source: 'sponsor', minzoom: 9,
    paint: {'circle-color': SPONSOR_COLOR, 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 10, 16, 34], 'circle-blur': 1, 'circle-opacity': .45}});
  map.addLayer({id: 'poi-sponsor', type: 'symbol', source: 'sponsor', minzoom: 9,
    layout: {'icon-image': 'poi-sponsor', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, .9, 16, 1.4], 'icon-allow-overlap': true,
      'text-field': ['step', ['zoom'], '', 13, ['upcase', ['get', 'nm']]], 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-letter-spacing': .1,
      'text-offset': [0, 2], 'text-anchor': 'top', 'text-optional': true},
    paint: {'text-color': SPONSOR_COLOR, 'text-halo-color': '#0a0e24', 'text-halo-width': 1.8}});
}
export function setPlaceLabels(map, on) {
  const NAMEX = ['upcase', NAME];
  if (map.getLayer('poi-omt')) map.setLayoutProperty('poi-omt', 'text-field', on ? ['step', ['zoom'], '', 16, NAMEX] : '');
  if (map.getLayer('poi-ovp')) map.setLayoutProperty('poi-ovp', 'text-field', on ? ['step', ['zoom'], '', 16, ['upcase', ['coalesce', ['get', 'nm'], '']]] : '');
}

/* ---------- feature -> posto ---------- */
const r5 = x => Math.round(x * 1e5) / 1e5;
export function placeFromFeature(f) {
  const p = f.properties || {}, g = f.geometry && f.geometry.coordinates;
  if (!g) return null;
  const [lng, lat] = g;
  if (f.layer && f.layer.id === 'poi-sponsor' || p.sponsor) {
    return {id: p.id, name: p.nm, cat: p.cat, lat: r5(lat), lng: r5(lng), sponsor: true, venue: !!p.venue, mult: +p.mult || (p.venue ? 1 : 2), offer: p.offer, demo: !!p.demo, src: 'sponsor'};
  }
  const name = p.nm || p['name:it'] || p['name:latin'] || p.name;
  const cat = p.cat || catOf(p.class, p.subclass);
  if (!name || !cat) return null;
  const id = p.oid || (f.id != null ? 'omt:' + f.id : `p:${cat}:${name}:${r5(lat).toFixed(4)},${r5(lng).toFixed(4)}`);
  return {id, name, cat, lat: r5(lat), lng: r5(lng), sub: p.subclass || p.sub || '', src: p.oid ? 'overpass' : 'omt'};
}

/* ---------- sponsorizzati (modello dati + un esempio FINTO) ---------- */
// sponsored_place: {id, name, cat, lat, lng, mult (moltiplicatore crediti), offer (testo), demo (true = finto), startsAt, endsAt}
export const SPONSORED_DEMO = [{
  id: 'demo-sponsor-1', name: 'Caffè Neon (DEMO)', cat: 'caffe', lat: 44.03535, lng: 10.14045, mult: 3,
  offer: 'Esempio finto di missione sponsorizzata: il locale paga per comparire in oro e i crediti valgono il triplo. Non è un locale reale.',
  demo: true, startsAt: '2026-12-01', endsAt: '2027-12-31'
}];
export function setSponsored(map, list) {
  const src = map.getSource('sponsor'); if (!src) return;
  src.setData({type: 'FeatureCollection', features: list.map(s => ({type: 'Feature', geometry: {type: 'Point', coordinates: [s.lng, s.lat]},
    properties: {id: s.id, nm: s.name, cat: s.cat, mult: s.mult, offer: s.offer, demo: s.demo ? 1 : 0, venue: s.venue ? 1 : 0, sponsor: 1}}))});
}

/* ---------- Overpass (su richiesta, con cache e limite di frequenza) ---------- */
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const ovCache = new Map();
let lastOv = 0, ovBusy = false;
export const overpassReady = () => !ovBusy && Date.now() - lastOv > 15000;
export async function fetchOverpass(bbox) {
  // bbox = [w,s,e,n]; arrotondato per riusare la cache
  const q = bbox.map((v, i) => (i < 2 ? Math.floor(v * 200) : Math.ceil(v * 200)) / 200);
  const key = q.join(',');
  if (ovCache.has(key)) return ovCache.get(key);
  try { const s = sessionStorage.getItem('ovp:' + key); if (s) { const v = JSON.parse(s); ovCache.set(key, v); return v; } } catch (_) {}
  if (!overpassReady()) throw new Error('rate');
  ovBusy = true; lastOv = Date.now();
  const [w, s, e, n] = q, b = `(${s},${w},${n},${e})`;
  const query = `[out:json][timeout:20];(nwr["amenity"~"^(restaurant|fast_food|cafe|bar|pub|ice_cream|biergarten|nightclub|theatre|cinema|place_of_worship)$"]["name"]${b};` +
    `nwr["shop"]["name"]${b};nwr["leisure"~"^(fitness_centre|sports_centre|park|garden|playground)$"]["name"]${b};nwr["tourism"~"^(attraction|museum|artwork|viewpoint|gallery)$"]["name"]${b};nwr["historic"]["name"]${b};);out center 400;`;
  try {
    for (const url of OVERPASS) {
      try {
        const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 22000);
        const r = await fetch(url, {method: 'POST', body: 'data=' + encodeURIComponent(query), headers: {'Content-Type': 'application/x-www-form-urlencoded'}, signal: ctl.signal});
        clearTimeout(to);
        if (!r.ok) continue;
        const j = await r.json();
        const feats = (j.elements || []).map(el => {
          const t = el.tags || {}, lat = el.lat ?? el.center?.lat, lng = el.lon ?? el.center?.lon;
          const sub = t.amenity || t.shop || t.leisure || t.tourism || t.historic || '';
          const cat = t.shop ? (catOf(t.shop) || 'negozio') : catOf(sub, sub) || (t.historic ? 'monumento' : '');
          if (!cat || lat == null) return null;
          return {type: 'Feature', geometry: {type: 'Point', coordinates: [lng, lat]}, properties: {oid: `osm:${el.type}/${el.id}`, nm: t['name:it'] || t.name, cat, sub}};
        }).filter(Boolean);
        ovCache.set(key, feats);
        try { sessionStorage.setItem('ovp:' + key, JSON.stringify(feats)); } catch (_) {}
        return feats;
      } catch (e) { /* prova il prossimo server */ }
    }
    throw new Error('overpass');
  } finally { ovBusy = false; }
}
let ovFeatures = [];
export const overpassFeatures = () => ovFeatures;
export function mergeOverpass(map, feats) {
  const src = map.getSource('ovp'); if (!src) return 0;
  const seen = new Set(ovFeatures.map(f => f.properties.oid));
  const add = feats.filter(f => !seen.has(f.properties.oid));
  ovFeatures = ovFeatures.concat(add).slice(-1500);
  src.setData({type: 'FeatureCollection', features: ovFeatures});
  return add.length;
}

/* ---------- missioni nei posti ---------- */
export function distM(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const pick = a => a[Math.floor(Math.random() * a.length)];
export function makePlaceMission(pl, uid) {
  const c = CATS[pl.cat] || CATS.monumento;
  const mult = pl.sponsor ? (pl.mult || 2) : 1;
  return {id: uid(), placeId: pl.id, name: pl.name, cat: pl.cat, lat: pl.lat, lng: pl.lng, sponsor: !!pl.sponsor, venue: !!pl.venue, demo: !!pl.demo,
    title: pick(c.t).replace('{n}', pl.name), credits: c.credits * mult, mult, offer: pl.sponsor ? (pl.offer || '') : '', createdAt: Date.now()};
}
// sceglie fino a n posti vicini, vari per categoria, escludendo quelli fatti nelle ultime 20 ore
export function suggest(cands, center, {n = 5, maxDist = 1500, exclude = new Set()} = {}) {
  const uniq = new Map();
  for (const p of cands) if (p && !exclude.has(p.id) && !uniq.has(p.id)) uniq.set(p.id, p);
  const list = [...uniq.values()].map(p => ({p, d: distM(center, [p.lat, p.lng])})).filter(x => x.d <= (x.p.sponsor ? maxDist * 2 : maxDist));
  list.sort((a, b) => (b.p.sponsor - a.p.sponsor) || (a.d * (0.7 + Math.random() * 0.6)) - (b.d * (0.7 + Math.random() * 0.6)));
  const out = [], perCat = {};
  for (const x of list) {
    if (out.length >= n) break;
    if (!x.p.sponsor && (perCat[x.p.cat] || 0) >= 2) continue;
    perCat[x.p.cat] = (perCat[x.p.cat] || 0) + 1; out.push(x.p);
  }
  return out;
}
