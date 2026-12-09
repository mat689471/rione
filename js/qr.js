// QR in SVG (qrcode-generator, MIT) per l'adesivo e il pannello del locale.
import qrcode from '../vendor/qrcode.mjs';
export function qrSVG(text, {ecc = 'M', color = '#0c1129', bg = '#fff'} = {}) {
  const q = qrcode(0, ecc); q.addData(text); q.make();
  const n = q.getModuleCount(), m = 2, size = n + m * 2;
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + m} ${r + m}h1v1h-1z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Codice QR"><rect width="${size}" height="${size}" fill="${bg}"/><path d="${d}" fill="${color}"/></svg>`;
}
export const appUrl = () => new URL('./', location.href).href.replace(/\/(locali|admin|qr)\.html.*$/, '/');
export const checkinUrl = (token, base) => (base || appUrl()) + '?v=' + encodeURIComponent(token);
