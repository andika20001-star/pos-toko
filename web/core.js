import { LOCS, UNITS } from './stock.js';

// Aturan bisnis yang dipakai bersama oleh PWA, server toko, dan demo.
// Semua perubahan adalah event. Keadaan toko = hasil fold() dari semua event.

// Data contoh. Dipakai sampai toko menyimpan menu dan pengaturannya sendiri.
export const STORE = { name: 'Kedai Contoh', address: 'Jl. Contoh No. 1', taxPct: 10 };
export const MENU = [
  ['kopsu', 'Es kopi susu', 22000, 'Kopi', 'Bar'], ['amer', 'Americano', 18000, 'Kopi', 'Bar'],
  ['latte', 'Caffe latte', 26000, 'Kopi', 'Bar'], ['tubruk', 'Kopi tubruk', 12000, 'Kopi', 'Bar'],
  ['teh', 'Es teh manis', 8000, 'Non-kopi', 'Bar'], ['jeruk', 'Es jeruk', 12000, 'Non-kopi', 'Bar'],
  ['coklat', 'Cokelat dingin', 24000, 'Non-kopi', 'Bar'],
  ['nasgor', 'Nasi goreng', 32000, 'Makanan', 'Dapur'], ['migor', 'Mi goreng', 30000, 'Makanan', 'Dapur'],
  ['ayam', 'Ayam geprek', 28000, 'Makanan', 'Dapur'], ['soto', 'Soto ayam', 27000, 'Makanan', 'Dapur'],
  ['kentang', 'Kentang goreng', 20000, 'Camilan', 'Dapur'], ['pisang', 'Pisang goreng', 16000, 'Camilan', 'Dapur'],
  ['roti', 'Roti bakar', 18000, 'Camilan', 'Dapur'],
].map(([id, name, price, cat, station]) => ({ id, name, price, cat, station, active: true }));
export const STATIONS = ['Dapur', 'Bar'];
export const TABLES = Array.from({ length: 8 }, (_, i) => String(i + 1));
export const TERMINALS = [{ id: 'EDC-1', name: 'EDC kasir depan' }, { id: 'EDC-2', name: 'EDC cadangan' }];
export const METHODS = { tunai: 'Tunai', edc: 'EDC', qris_statis: 'QRIS statis' };
export const ROLE_EVENTS = {
  kasir: null, // semua jenis
  pelayan: ['order.open', 'kitchen.send', 'line.status', 'line.void', 'receipt.print', 'order.move', 'order.merge'],
  dapur: ['line.status'],
  gudang: ['ingredient.save', 'stock.receive', 'stock.transfer', 'stock.waste', 'stock.count', 'stock.cancel'],
};

/** PIN karyawan disimpan sebagai PBKDF2, supaya persetujuan bisa diperiksa di perangkat saat offline. */
export async function pinHash(pin, salt) {
  const enc = new TextEncoder(), key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 200000 }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, '0')).join('');
}
export const STATUS = ['queued', 'cooking', 'ready', 'served'];
export const STATUS_LABEL = { queued: 'Antre', cooking: 'Dimasak', ready: 'Siap', served: 'Diantar', void: 'Batal' };

export const rp = n => (n < 0 ? '-' : '') + 'Rp' + Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  // randomUUID hanya ada di HTTPS atau localhost; getRandomValues ada di mana saja.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const isStr = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max;
const isMoney = v => Number.isSafeInteger(v) && v >= 0 && v <= 1e12;
const approved = p => isStr(p.approvedBy, 60) && isStr(p.reason);
const names = (a, max) => Array.isArray(a) && a.length <= max && a.every(x => isStr(x, 20)) && new Set(a).size === a.length;
const isItem = m => m && isStr(m.id, 64) && isStr(m.name, 60) && isMoney(m.price) && isStr(m.cat, 30) && STATIONS.includes(m.station) && typeof m.active === 'boolean';
const isTax = t => typeof t === 'number' && t >= 0 && t <= 100;
const isQty = (q, min) => typeof q === 'number' && Number.isFinite(q) && q >= min && q <= 1e9;
const isStock = (ls, min = 0.001, least = 1) => Array.isArray(ls) && ls.length >= least && ls.length <= 500 && ls.every(l => l && isStr(l.id, 64) && isQty(l.qty, min)) && new Set(ls.map(l => l.id)).size === ls.length;
const RULES = {
  'ingredient.save': p => (isStr(p.id, 64) && isStr(p.name, 60) && UNITS.includes(p.unit) && isQty(p.min, 0) && typeof p.buyUnit === 'string' && p.buyUnit.length <= 30 && isQty(p.buyFactor, 0.001) && typeof p.active === 'boolean' && isStr(p.approvedBy, 60)) || 'bahan tidak valid',
  'recipe.save': p => (isStr(p.menuId, 64) && isStock(p.lines, 0.001, 0) && isStr(p.approvedBy, 60)) || 'resep tidak valid',
  'stock.receive': p => (LOCS.includes(p.loc) && isStr(p.supplier, 60) && isStock(p.lines) && p.lines.every(l => isMoney(l.cost))) || 'barang masuk tidak valid',
  'stock.transfer': p => (LOCS.includes(p.from) && LOCS.includes(p.to) && p.from !== p.to && isStock(p.lines)) || 'pindah lokasi tidak valid',
  'stock.waste': p => (LOCS.includes(p.loc) && isStock(p.lines) && approved(p)) || 'barang rusak tidak valid',
  'stock.count': p => (LOCS.includes(p.loc) && isStock(p.lines, 0) && approved(p)) || 'opname tidak valid',
  'stock.cancel': p => (isStr(p.target, 64) && approved(p)) || 'pembatalan tidak valid',
  'item.save': p => (isItem(p) && isStr(p.approvedBy, 60)) || 'menu tidak valid',
  'menu.replace': p => (Array.isArray(p.items) && p.items.length > 0 && p.items.length <= 500 && p.items.every(isItem) && isStr(p.approvedBy, 60)) || 'daftar menu tidak valid',
  'settings.save': p => (isStr(p.name, 40) && typeof p.address === 'string' && p.address.length <= 120 && isTax(p.taxPct) && names(p.tables, 200)
    && Array.isArray(p.terminals) && p.terminals.length <= 20 && p.terminals.every(t => t && isStr(t.id, 40) && isStr(t.name, 40)) && isStr(p.approvedBy, 60)) || 'pengaturan tidak valid',
  'order.move': p => p.table === null || isStr(p.table, 20) || 'meja tidak valid',
  'order.merge': p => isStr(p.into, 64) || 'tujuan gabung tidak valid',
  'shift.open': p => isMoney(p.cash) || 'kas awal tidak valid',
  'shift.close': p => (isMoney(p.cash) && p.terminals && typeof p.terminals === 'object' && Object.values(p.terminals).every(isMoney)) || 'hasil hitung tidak valid',
  'order.open': p => (isStr(p.number, 40) && (p.table === null || isStr(p.table, 20)) && isTax(p.taxPct)) || 'data order tidak valid',
  'kitchen.send': p => (Array.isArray(p.lines) && p.lines.length > 0 && p.lines.length <= 100 && p.lines.every(l =>
    isStr(l.id, 64) && (l.menuId === undefined || isStr(l.menuId, 64)) && isStr(l.name) && isMoney(l.price) && Number.isSafeInteger(l.qty) && l.qty > 0 && l.qty <= 999)) || 'isi pesanan tidak valid',
  'line.status': p => (isStr(p.lineId, 64) && STATUS.includes(p.status)) || 'status tidak valid',
  'line.void': p => isStr(p.lineId, 64) || 'item tidak valid',
  'order.discount': p => (isMoney(p.amount) && approved(p)) || 'diskon tidak valid',
  'order.refund': p => (p.method in METHODS && isMoney(p.amount) && p.amount > 0 && isStr(p.shiftId, 64) && approved(p) && (p.method !== 'edc' || isStr(p.terminal, 40))) || 'pengembalian tidak valid',
  'cash.move': p => (['masuk', 'keluar'].includes(p.kind) && isMoney(p.amount) && p.amount > 0 && approved(p)) || 'kas tidak valid',
  'order.pay': p => (p.method in METHODS && isMoney(p.amount) && p.amount > 0 && isStr(p.shiftId, 64)
    && (p.method !== 'edc' || (isStr(p.terminal, 40) && isStr(p.ref, 40)))
    && (p.items === undefined || (Array.isArray(p.items) && p.items.length <= 100 && p.items.every(i => i && isStr(i.id, 64) && Number.isSafeInteger(i.qty) && i.qty > 0)))) || 'pembayaran tidak valid',
  'receipt.print': () => true,
};

/** Mengembalikan null bila sah, atau alasan penolakan. */
export function validate(ev) {
  if (!ev || typeof ev !== 'object') return 'format event tidak valid';
  if (!isStr(ev.id, 64) || !isStr(ev.deviceId, 64) || !isStr(ev.entityId, 64)) return 'identitas event tidak valid';
  if (!Number.isSafeInteger(ev.seq) || !Number.isFinite(ev.time)) return 'urutan atau waktu tidak valid';
  if (!Object.hasOwn(RULES, ev.type)) return `jenis event tidak dikenal`;
  if (!ev.payload || typeof ev.payload !== 'object') return 'isi event kosong';
  const r = RULES[ev.type](ev.payload);
  return r === true ? null : r;
}

// Event bisa tiba tidak berurutan (misalnya setelah server toko diganti),
// jadi pembuka diproses lebih dulu, lalu item, lalu sisanya.
const PASS = { 'shift.open': 0, 'order.open': 0, 'kitchen.send': 1 };
const STOCK = /^(stock|ingredient|recipe)\./;
const CONFIG = ['item.save', 'menu.replace', 'settings.save'];
const byTime = (a, b) => a.time - b.time || (a.id < b.id ? -1 : 1);

export function fold(events) {
  const s = { orders: new Map(), shifts: new Map(), tickets: [], issues: [], approvals: [], stockEvents: [], store: STORE, tables: TABLES, terminals: TERMINALS };
  const conf = [], links = [];
  const seen = new Set();
  const passes = [[], [], []];
  for (const e of events) if (!e.rejected && !seen.has(e.id)) {
    seen.add(e.id);
    (CONFIG.includes(e.type) ? conf : STOCK.test(e.type) ? s.stockEvents : e.type === 'order.move' || e.type === 'order.merge' ? links : passes[PASS[e.type] ?? 2]).push(e);
    if (e.payload.approvedBy && e.payload.reason) s.approvals.push(e);
  }
  // Pengaturan: perubahan terakhir menurut waktu yang berlaku, per menu.
  let menu = new Map(MENU.map(m => [m.id, m]));
  const terms = new Map(TERMINALS.map(t => [t.id, t.name]));
  for (const { type, payload: { approvedBy, ...p } } of conf.sort(byTime)) {
    if (type === 'item.save') menu.set(p.id, p);
    else if (type === 'menu.replace') menu = new Map(p.items.map(m => [m.id, m]));
    else { s.store = { name: p.name, address: p.address, taxPct: p.taxPct }; s.tables = p.tables; s.terminals = p.terminals; p.terminals.forEach(t => terms.set(t.id, t.name)); }
  }
  s.menu = [...menu.values()];
  s.terminalName = id => terms.get(id) ?? id;
  // Gabung bill: data order asal, termasuk yang datang terlambat, mengalir ke order tujuan.
  const alias = new Map();
  s.resolve = id => { while (alias.has(id)) id = alias.get(id); return id; };
  for (const e of links.sort(byTime)) if (e.type === 'order.merge') { const a = s.resolve(e.entityId), b = s.resolve(e.payload.into); if (a !== b) alias.set(a, b); }
  const lines = new Map();
  for (const e of passes.flat()) {
    const p = e.payload, o = s.orders.get(s.resolve(e.entityId));
    if (e.type === 'shift.open') s.shifts.set(e.entityId, { id: e.entityId, deviceId: e.deviceId, openedAt: e.time, cash: p.cash, staff: p.staff, closed: null, payments: [], moves: [] });
    else if (e.type === 'order.open') s.orders.set(e.entityId, { id: e.entityId, number: p.number, table: p.table, taxPct: p.taxPct, openedAt: e.time, deviceId: e.deviceId, lines: [], payments: [], prints: 0, disc: new Map(), merged: [] });
    else if (e.type === 'shift.close') { const sh = s.shifts.get(e.entityId); if (sh && !sh.closed) sh.closed = { at: e.time, ...p }; }
    else if (e.type === 'cash.move') s.shifts.get(e.entityId)?.moves.push({ at: e.time, ...p });
    else if (!o) s.issues.push({ id: e.id, kind: 'yatim', text: 'Data menunggu order induknya tersinkron' });
    else if (e.type === 'kitchen.send') {
      const t = { id: e.id, orderId: o.id, number: o.number, table: o.table, at: e.time, lines: [] };
      for (const l of p.lines) if (!lines.has(l.id)) { const x = { ...l, status: 'queued' }; lines.set(l.id, x); o.lines.push(x); t.lines.push(x); }
      s.tickets.push(t);
    }
    else if (e.type === 'line.status') { const l = lines.get(p.lineId); if (l && p.status !== 'queued') l.startedAt = Math.min(l.startedAt ?? Infinity, e.time); if (l && l.status !== 'void' && STATUS.indexOf(p.status) > STATUS.indexOf(l.status)) l.status = p.status; }
    else if (e.type === 'line.void') { const l = lines.get(p.lineId); if (l && l.status !== 'void') Object.assign(l, { status: 'void', voidedAt: e.time, voidReason: p.reason, voidedBy: p.approvedBy }); }
    else if (e.type === 'order.discount') o.disc.set(e.entityId, p);
    else if (e.type === 'order.refund') { const r = { id: e.id, at: e.time, deviceId: e.deviceId, orderId: o.id, ...p, amount: -p.amount, refund: true }; o.payments.push(r); s.shifts.get(p.shiftId)?.payments.push(r); }
    else if (e.type === 'order.pay') { const pay = { id: e.id, at: e.time, deviceId: e.deviceId, orderId: o.id, ...p }; o.payments.push(pay); s.shifts.get(p.shiftId)?.payments.push(pay); }
    else if (e.type === 'receipt.print') o.prints++;
  }
  for (const e of links) if (e.type === 'order.move') { const o = s.orders.get(e.entityId); if (o) o.table = e.payload.table; }
  for (const from of alias.keys()) { const o = s.orders.get(from), to = s.orders.get(s.resolve(from)); if (o && to) { to.merged.push(o.number); s.orders.delete(from); } }
  for (const t of s.tickets) t.table = s.orders.get(t.orderId)?.table ?? null;
  const open = new Map(), refs = new Map();
  for (const o of s.orders.values()) {
    Object.assign(o, totals(o.lines.filter(l => l.status !== 'void'), o.taxPct, [...o.disc.values()].reduce((a, d) => a + d.amount, 0)));
    o.discountReason = [...o.disc.values()].map(d => d.reason).join(', ');
    for (const l of o.lines) l.paidQty = Math.min(l.qty, o.payments.flatMap(p => p.items ?? []).reduce((a, i) => a + (i.id === l.id ? i.qty : 0), 0));
    o.paid = o.payments.reduce((a, p) => a + p.amount, 0);
    o.due = o.total - o.paid;
    o.status = o.total > 0 && o.due <= 0 ? 'lunas' : o.paid > 0 ? 'sebagian' : o.total === 0 ? (o.payments.length || o.lines.length ? 'batal' : 'kosong') : 'belum bayar';
    if (o.due < 0) s.issues.push({ id: 'over-' + o.id, kind: 'lebih', orderId: o.id, text: `Order ${o.number} lebih bayar ${rp(-o.due)}. Kembalikan ke pelanggan.` });
    if (o.table && o.due > 0) open.set(o.table, [...(open.get(o.table) ?? []), o]);
    for (const p of o.payments) if (p.method === 'edc' && !p.refund) {
      const k = [p.terminal, p.ref.trim().toUpperCase(), new Date(p.at).toDateString()].join('|');
      if (refs.has(k)) s.issues.push({ id: 'ref-' + p.id, kind: 'ganda', orderId: o.id, text: `Kode approval ${p.ref} dipakai dua kali di ${s.terminalName(p.terminal)}: order ${refs.get(k)} dan ${o.number}.` });
      else refs.set(k, o.number);
    }
  }
  for (const [t, os] of open) if (os.length > 1) s.issues.push({ id: 'meja-' + t, kind: 'meja', text: `Meja ${t} punya ${os.length} bill terbuka: ${os.map(o => o.number).join(', ')}.` });
  s.openByTable = open;
  return s;
}

/** Diskon mengurangi dasar pajak, dan tidak pernah melebihi subtotal. */
export function totals(lines, taxPct, ask = 0) {
  const subtotal = lines.reduce((a, l) => a + l.price * l.qty, 0);
  const discount = Math.min(ask, subtotal), tax = Math.round((subtotal - discount) * taxPct / 100);
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}

/** Harga satu bagian bill untuk items [{id, qty}]. Bagian terakhir menanggung sisa pembulatan. */
export function portion(o, items) {
  const left = o.lines.filter(l => l.status !== 'void' && l.qty > l.paidQty), qty = new Map(items.map(i => [i.id, i.qty]));
  if (left.every(l => qty.get(l.id) === l.qty - l.paidQty)) return Math.max(0, o.due);
  const part = o.lines.reduce((a, l) => a + l.price * (qty.get(l.id) ?? 0), 0);
  return Math.max(0, Math.min(o.due, o.subtotal ? Math.round(o.total * part / o.subtotal) : 0));
}

/** Membaca daftar menu dari teks: satu baris per menu, "Nama; harga; kategori; Dapur atau Bar". */
export function parseMenu(text) {
  const items = [], errors = [];
  String(text).split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    const [name = '', price = '', cat = '', station = ''] = raw.split(/[;\t]/).map(x => x.trim()), n = Number(price.replace(/^rp/i, '').replace(/[.\s]/g, ''));
    const st = STATIONS.find(s => s.toLowerCase() === (station || 'Dapur').toLowerCase());
    const m = { id: newId(), name, price: price ? n : NaN, cat: cat || 'Lainnya', station: st, active: true };
    if (isItem(m)) items.push(m); else errors.push(`Baris ${i + 1}: ${!name || name.length > 60 ? 'nama kosong atau terlalu panjang' : !isMoney(m.price) ? 'harga tidak valid' : !st ? 'bagian harus Dapur atau Bar' : 'kategori terlalu panjang'}`);
  });
  if (items.length > 500) errors.push('Maksimal 500 menu.');
  return { items, errors };
}

export function shiftReport(sh, state) {
  const sum = f => sh.payments.filter(f).reduce((a, p) => a + p.amount, 0);
  const moved = sh.moves.reduce((a, m) => a + (m.kind === 'masuk' ? m.amount : -m.amount), 0);
  const rows = [{ key: 'cash', name: 'Tunai di laci', expected: sh.cash + moved + sum(p => p.method === 'tunai'), counted: sh.closed?.cash },
    ...[...new Set([...(sh.closed ? Object.keys(sh.closed.terminals).filter(k => k !== 'qris') : state.terminals.map(t => t.id)), ...sh.payments.filter(p => p.method === 'edc').map(p => p.terminal)])].map(id => ({ id, name: state.terminalName(id) })).map(t => ({ key: t.id, name: t.name, expected: sum(p => p.method === 'edc' && p.terminal === t.id), counted: sh.closed?.terminals[t.id] })),
    { key: 'qris', name: 'QRIS statis', expected: sum(p => p.method === 'qris_statis'), counted: sh.closed?.terminals.qris }];
  return rows.map(r => ({ ...r, variance: sh.closed ? (r.counted ?? 0) - r.expected : null }));
}

/** Persetujuan supervisor selama satu shift. */
export const shiftApprovals = (sh, state) => state.approvals.filter(e => e.deviceId === sh.deviceId && e.time >= sh.openedAt && e.time <= (sh.closed?.at ?? Infinity));
export const APPROVAL_LABEL = { 'line.void': 'Batal item', 'order.discount': 'Diskon', 'order.refund': 'Pengembalian', 'cash.move': 'Kas', 'stock.waste': 'Barang rusak', 'stock.count': 'Opname', 'stock.cancel': 'Batal mutasi stok' };

// ---- Cetak ----
const wrap = (t, w) => {
  const out = []; let cur = '';
  for (let word of String(t).split(/\s+/)) {
    while (word.length > w) { if (cur) { out.push(cur); cur = ''; } out.push(word.slice(0, w)); word = word.slice(w); }
    if (!cur) cur = word; else if (cur.length + 1 + word.length <= w) cur += ' ' + word; else { out.push(cur); cur = word; }
  }
  return cur ? [...out, cur] : out;
};
const pair = (a, b, w) => {
  const left = wrap(a, w - b.length - 1); const last = left.pop() ?? '';
  return [...left, last + ' '.repeat(Math.max(1, w - last.length - b.length)) + b];
};
const clock = t => new Date(t).toLocaleString('id-ID', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Dokumen cetak: daftar {t, align, bold, big}. width 32 untuk kertas 58 mm, 48 untuk 80 mm. */
export function shiftDoc(sh, state, { width = 32 } = {}) {
  const d = [], line = (t, x = {}) => d.push({ t, ...x }), hr = () => line('-'.repeat(width)), two = (a, b) => pair(a, b, width).forEach(t => line(t));
  line('LAPORAN SHIFT', { align: 'center', bold: true, big: true }); wrap(state.store.name, width).forEach(t => line(t, { align: 'center' })); hr();
  line(`Kasir: ${sh.staff ?? '-'}`.slice(0, width)); line(`Buka : ${clock(sh.openedAt)}`); if (sh.closed) line(`Tutup: ${clock(sh.closed.at)}`); hr();
  two('Kas awal', rp(sh.cash)); for (const m of sh.moves) two(`Kas ${m.kind}: ${m.reason}`, rp(m.kind === 'keluar' ? -m.amount : m.amount)); hr();
  for (const r of shiftReport(sh, state)) { wrap(r.name, width).forEach(t => line(t, { bold: true })); two('  Sistem', rp(r.expected)); if (r.variance !== null) { two('  Hitung', rp(r.counted ?? 0)); two('  Selisih', rp(r.variance)); } }
  const as = shiftApprovals(sh, state);
  if (as.length) { hr(); line('Persetujuan supervisor', { bold: true }); for (const e of as) wrap(`${APPROVAL_LABEL[e.type] ?? e.type}${e.payload.amount ? ' ' + rp(e.payload.amount) : ''}, ${e.payload.approvedBy}: ${e.payload.reason}`, width).forEach(t => line(t)); }
  return d;
}

export function receiptDoc(o, { width = 32, copy = 0, store = STORE } = {}) {
  const d = [], line = (t, x = {}) => d.push({ t, ...x }), hr = () => line('-'.repeat(width));
  wrap(store.name, width >> 1).forEach(t => line(t, { align: 'center', bold: true, big: true })); wrap(store.address, width).forEach(t => line(t, { align: 'center' }));
  if (copy > 0) line(`*** SALINAN ${copy} ***`, { align: 'center', bold: true });
  hr(); line(`No   : ${o.number}`); line(`Waktu: ${clock(o.openedAt)}`); line(o.table ? `Meja : ${o.table}` : 'Bawa pulang'); hr();
  for (const l of o.lines) if (l.status !== 'void') { wrap(l.name, width).forEach(t => line(t)); pair(`  ${l.qty} x ${rp(l.price)}`, rp(l.qty * l.price), width).forEach(t => line(t)); }
  hr(); pair('Subtotal', rp(o.subtotal), width).forEach(t => line(t)); if (o.discount) line(pair('Diskon', '-' + rp(o.discount), width)[0]); if (o.tax) line(pair(`Pajak ${o.taxPct}%`, rp(o.tax), width)[0]);
  line(pair('TOTAL', rp(o.total), width)[0], { bold: true });
  for (const p of o.payments) {
    line(pair((p.refund ? 'Kembali ' : '') + METHODS[p.method], rp(p.method === 'tunai' ? p.received ?? p.amount : p.amount), width)[0]);
    for (const i of p.items ?? []) { const l = o.lines.find(l => l.id === i.id); if (l) wrap(`  ${i.qty} x ${l.name}`, width).forEach(t => line(t)); }
    if (p.ref) line(`  Ref ${p.ref}`);
    if (p.received > p.amount) line(pair('Kembali', rp(p.received - p.amount), width)[0]);
  }
  if (o.due > 0) line(pair('SISA', rp(o.due), width)[0], { bold: true });
  hr(); line('Terima kasih', { align: 'center' });
  return d;
}

export const moveDoc = (o, from, width = 32) => [{ t: 'PINDAH', align: 'center', bold: true, big: true }, { t: o.number }, { t: `${from ? 'Meja ' + from : 'Bawa pulang'} ke ${o.table ? 'Meja ' + o.table : 'Bawa pulang'}`.slice(0, width), bold: true }];

export function ticketDoc(t, { width = 32, late = false, cancel = '' } = {}) {
  const d = [{ t: t.table ? `MEJA ${t.table}` : 'BAWA PULANG', align: 'center', bold: true, big: true }];
  if (cancel) d.push({ t: '*** BATAL, JANGAN DIBUAT ***', align: 'center', bold: true });
  if (late) d.push({ t: '*** TERLAMBAT, CEK DULU ***', align: 'center', bold: true });
  d.push({ t: `${t.number}  ${clock(t.at)}` }, { t: '-'.repeat(width) });
  for (const l of t.lines) { d.push({ t: `${l.qty} x ${l.name}`.slice(0, width), bold: true }); if (l.note) wrap('> ' + l.note, width - 2).forEach(x => d.push({ t: '  ' + x })); }
  if (cancel) wrap('Alasan: ' + cancel, width).forEach(t => d.push({ t }));
  return d;
}
