// Stile mappa "Neon notte" per MapLibre GL, schema OpenMapTiles (OpenFreeMap, nessuna chiave).
export const TILE_SOURCE = 'https://tiles.openfreemap.org/planet';
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const ATTRIBUTION = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">&copy; OpenMapTiles</a> Dati da <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">&copy; OpenStreetMap</a>';

const C = {
  bg: '#0c1129', land2: '#10163a', resid: '#131a40', water: '#050918', waterEdge: '#2f6bff',
  park: '#0d2b2a', wood: '#0b2421', grass: '#0f2b2a', sand: '#2a2440',
  bld: '#141940', bldTop: '#1d2257', bldHi: '#3c2a72',
  pk: '#ff6fb5', pk2: '#ff3d9a', vio: '#b38cff', blue: '#7f8cff', cyan: '#56e0ff',
  minor: '#3b4590', path: '#4a56a6', label: '#eef0ff', halo: '#0a0e24', mu: '#8f97c9'
};
const NAME = ['coalesce', ['get', 'name:it'], ['get', 'name:latin'], ['get', 'name']];
const UPNAME = ['upcase', NAME];
const FONT_B = ['Noto Sans Bold'];
const FONT_R = ['Noto Sans Regular'];
const FONT_I = ['Noto Sans Italic'];
const ROADW = (base) => ['interpolate', ['exponential', 1.6], ['zoom'], 5, base * .25, 10, base * .8, 14, base * 2.2, 17, base * 7, 20, base * 22];

function roadLayers() {
  const T = 'transportation';
  const cls = (...c) => ['in', ['get', 'class'], ['literal', c]];
  const notTunnel = ['!=', ['get', 'brunnel'], 'tunnel'];
  const L = [];
  const add = (id, filter, paint, minzoom = 0, layout = {}) => L.push({id, type: 'line', source: 'omt', 'source-layer': T, minzoom,
    filter: ['all', ['==', ['geometry-type'], 'LineString'], filter], layout: {'line-cap': 'round', 'line-join': 'round', ...layout}, paint});
  // sentieri e pedonali
  add('road-path', cls('path', 'track'), {'line-color': C.path, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, .6, 18, 2], 'line-dasharray': [2, 2], 'line-opacity': .8}, 14);
  // strade minori
  add('road-minor', cls('minor', 'service', 'busway', 'raceway'), {'line-color': C.minor, 'line-width': ROADW(.9), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, .4, 15, 1]}, 12);
  // terziarie / secondarie
  add('road-sec-glow', cls('secondary', 'tertiary'), {'line-color': C.blue, 'line-width': ROADW(2.6), 'line-blur': ROADW(1.6), 'line-opacity': .28}, 9);
  add('road-sec', cls('secondary', 'tertiary'), {'line-color': C.blue, 'line-width': ROADW(1.2)}, 9);
  // primarie / superstrade
  add('road-pri-glow', cls('primary', 'trunk'), {'line-color': C.vio, 'line-width': ROADW(3.4), 'line-blur': ROADW(2.2), 'line-opacity': .35}, 6);
  add('road-pri', cls('primary', 'trunk'), {'line-color': C.vio, 'line-width': ROADW(1.5)}, 6);
  // autostrade: alone rosa + nucleo chiaro
  add('road-mot-glow', cls('motorway'), {'line-color': C.pk2, 'line-width': ROADW(4.5), 'line-blur': ROADW(3), 'line-opacity': .45}, 4);
  add('road-mot', cls('motorway'), {'line-color': C.pk, 'line-width': ROADW(1.8)}, 4);
  add('road-mot-core', cls('motorway'), {'line-color': '#ffe3f1', 'line-width': ROADW(.5), 'line-opacity': .9}, 8);
  // ferrovie
  add('rail', ['all', cls('rail', 'transit'), notTunnel], {'line-color': C.cyan, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, .5, 16, 1.6], 'line-dasharray': [3, 3], 'line-opacity': .55}, 10);
  return L;
}

export function buildStyle({threeD = true} = {}) {
  return {
    version: 8,
    name: 'Rione Neon',
    glyphs: GLYPHS,
    light: {anchor: 'viewport', color: '#c9b8ff', intensity: .28, position: [1.4, 210, 40]},
    sources: {omt: {type: 'vector', url: TILE_SOURCE, attribution: ATTRIBUTION}},
    layers: [
      {id: 'bg', type: 'background', paint: {'background-color': C.bg}},
      {id: 'landuse-resid', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['residential', 'suburb', 'neighbourhood', 'commercial', 'retail', 'industrial']]],
        paint: {'fill-color': C.resid, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 8, .5, 14, 1]}},
      {id: 'landcover-wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]], paint: {'fill-color': C.wood, 'fill-opacity': .9}},
      {id: 'landcover-grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland', 'wetland']]], paint: {'fill-color': C.grass, 'fill-opacity': .55}},
      {id: 'landcover-sand', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['sand', 'rock', 'ice']]], paint: {'fill-color': C.sand, 'fill-opacity': .6}},
      {id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: {'fill-color': C.park, 'fill-opacity': .85}},
      {id: 'landuse-park', type: 'fill', source: 'omt', 'source-layer': 'landuse', filter: ['in', ['get', 'class'], ['literal', ['park', 'garden', 'pitch', 'playground', 'stadium', 'cemetery']]], paint: {'fill-color': C.park, 'fill-opacity': .85}},
      {id: 'park-edge', type: 'line', source: 'omt', 'source-layer': 'landuse', minzoom: 14, filter: ['in', ['get', 'class'], ['literal', ['park', 'garden', 'pitch', 'playground', 'stadium']]], paint: {'line-color': '#2fe0a0', 'line-opacity': .35, 'line-width': 1}},
      {id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: {'fill-color': C.water}},
      {id: 'water-glow', type: 'line', source: 'omt', 'source-layer': 'water', paint: {'line-color': C.waterEdge, 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1, 14, 5], 'line-blur': ['interpolate', ['linear'], ['zoom'], 6, 1, 14, 6], 'line-opacity': .45}},
      {id: 'water-edge', type: 'line', source: 'omt', 'source-layer': 'water', paint: {'line-color': C.waterEdge, 'line-width': .8, 'line-opacity': .8}},
      {id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', minzoom: 9, paint: {'line-color': C.waterEdge, 'line-opacity': .6, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, .5, 16, 3]}},
      {id: 'boundary-country', type: 'line', source: 'omt', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]], paint: {'line-color': C.pk, 'line-width': ['interpolate', ['linear'], ['zoom'], 2, .8, 8, 2], 'line-dasharray': [4, 2], 'line-opacity': .7}},
      {id: 'boundary-region', type: 'line', source: 'omt', 'source-layer': 'boundary', minzoom: 5, filter: ['all', ['in', ['get', 'admin_level'], ['literal', [3, 4]]], ['!=', ['get', 'maritime'], 1]], paint: {'line-color': C.vio, 'line-width': .8, 'line-dasharray': [2, 2], 'line-opacity': .45}},
      {id: 'aeroway', type: 'line', source: 'omt', 'source-layer': 'aeroway', minzoom: 11, filter: ['==', ['geometry-type'], 'LineString'], paint: {'line-color': C.minor, 'line-width': ['interpolate', ['linear'], ['zoom'], 11, 2, 17, 30]}},
      ...roadLayers(),
      // edifici 2D (zoom medio) e 3D (zoom alto)
      {id: 'building-2d', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 13, maxzoom: threeD ? 15 : 24,
        paint: {'fill-color': C.bld, 'fill-outline-color': '#3a3f8a', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 13, .4, 14.5, .9]}},
      ...(threeD ? [{id: 'building-3d', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 14.5,
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 0, C.bld, 15, C.bldTop, 40, C.bldHi, 90, '#7a2f78'],
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 15.5, ['max', 6, ['coalesce', ['get', 'render_height'], 8]]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': .92, 'fill-extrusion-vertical-gradient': true
        }}] : []),
      // etichette strade
      {id: 'road-label', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14,
        layout: {'symbol-placement': 'line', 'text-field': UPNAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 14, 9, 18, 13], 'text-letter-spacing': .12, 'text-max-angle': 30},
        paint: {'text-color': '#c9cdf5', 'text-halo-color': C.halo, 'text-halo-width': 1.6}},
      {id: 'water-label-pt', type: 'symbol', source: 'omt', 'source-layer': 'water_name', filter: ['==', ['geometry-type'], 'Point'], layout: {'text-field': UPNAME, 'text-font': FONT_I, 'text-size': 12, 'text-letter-spacing': .3},
        paint: {'text-color': C.cyan, 'text-halo-color': C.halo, 'text-halo-width': 1.2, 'text-opacity': .8}},
      {id: 'water-label-ln', type: 'symbol', source: 'omt', 'source-layer': 'water_name', filter: ['==', ['geometry-type'], 'LineString'], layout: {'text-field': UPNAME, 'text-font': FONT_I, 'text-size': 12, 'text-letter-spacing': .3, 'symbol-placement': 'line'},
        paint: {'text-color': C.cyan, 'text-halo-color': C.halo, 'text-halo-width': 1.2, 'text-opacity': .8}},
      {id: 'place-minor', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 11, filter: ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'quarter', 'neighbourhood', 'hamlet']]],
        layout: {'text-field': UPNAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 16, 14], 'text-letter-spacing': .18, 'text-max-width': 8},
        paint: {'text-color': C.mu, 'text-halo-color': C.halo, 'text-halo-width': 1.5}},
      {id: 'place-town', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 7, filter: ['==', ['get', 'class'], 'town'],
        layout: {'text-field': UPNAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 14, 17], 'text-letter-spacing': .2},
        paint: {'text-color': C.label, 'text-halo-color': C.halo, 'text-halo-width': 2}},
      {id: 'place-city', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 3, filter: ['==', ['get', 'class'], 'city'],
        layout: {'text-field': UPNAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 4, 11, 14, 22], 'text-letter-spacing': .22},
        paint: {'text-color': '#ffffff', 'text-halo-color': C.pk2, 'text-halo-width': .6, 'text-halo-blur': 1}},
      {id: 'place-country', type: 'symbol', source: 'omt', 'source-layer': 'place', maxzoom: 7, filter: ['==', ['get', 'class'], 'country'],
        layout: {'text-field': UPNAME, 'text-font': FONT_B, 'text-size': ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 16], 'text-letter-spacing': .35},
        paint: {'text-color': C.pk, 'text-halo-color': C.halo, 'text-halo-width': 2}}
    ]
  };
}
export const POI_FONT = FONT_B;
export const POI_NAME = NAME;
