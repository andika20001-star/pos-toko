const ESC = 0x1b, GS = 0x1d;
const ascii = t => Buffer.from(String(t).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '?'), 'latin1');

/** Mengubah dokumen cetak menjadi byte ESC/POS. */
export function encode(doc, { drawer = false } = {}) {
  const out = [Buffer.from([ESC, 0x40])];
  if (drawer) out.push(Buffer.from([ESC, 0x70, 0, 25, 250]));
  for (const l of doc) out.push(
    Buffer.from([ESC, 0x61, l.align === 'center' ? 1 : 0, ESC, 0x45, l.bold ? 1 : 0, GS, 0x21, l.big ? 0x11 : 0]),
    ascii(l.t), Buffer.from([0x0a]));
  out.push(Buffer.from([ESC, 0x64, 3, GS, 0x56, 66, 0]));
  return Buffer.concat(out);
}

export function validDoc(doc) {
  return Array.isArray(doc) && doc.length > 0 && doc.length <= 500 && doc.every(l => l && typeof l.t === 'string' && l.t.length <= 200);
}
