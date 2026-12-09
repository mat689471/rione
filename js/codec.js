// Codifica dei link (base64url, compresso se possibile), ripresa dalla v1.
export const b64u = {
  enc(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
  dec(str) { str = str.replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '='; const b = atob(str), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
};
export async function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if ('CompressionStream' in globalThis) {
    try {
      const buf = await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
      return 'z' + b64u.enc(new Uint8Array(buf));
    } catch (e) {}
  }
  return 'j' + b64u.enc(bytes);
}
export async function unpack(code) {
  const k = code[0], bytes = b64u.dec(code.slice(1));
  let out = bytes;
  if (k === 'z') {
    if (!('DecompressionStream' in globalThis)) throw new Error('Browser troppo vecchio');
    out = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  } else if (k !== 'j') throw new Error('Formato sconosciuto');
  return JSON.parse(new TextDecoder().decode(out));
}
