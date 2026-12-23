// Stok dan resep. Stok tidak pernah ditulis langsung: selalu dihitung ulang dari semua mutasi menurut waktu.
// Jumlah disimpan sebagai bilangan bulat per seribu satuan, supaya 0,1 + 0,2 tetap tepat.

export const UNITS = ['g', 'ml', 'pcs'];
export const LOCS = ['Gudang', 'Dapur'];
/** Penjualan selalu memotong stok dari lokasi ini. */
export const SELL_FROM = 'Dapur';
const milli = v => Math.round(v * 1000);
const RANK = { 'recipe.save': 0, 'stock.receive': 1, 'stock.transfer': 2, jual: 3, kembali: 4, 'stock.waste': 5, 'stock.count': 6 };
export const MOVE_LABEL = { 'stock.receive': 'Barang masuk', 'stock.transfer': 'Pindah lokasi', 'stock.waste': 'Rusak atau terbuang', 'stock.count': 'Opname', jual: 'Terjual', kembali: 'Batal sebelum dimasak' };

/** Membaca angka gaya Indonesia: 1.000 = seribu, 1,5 dan 1.5 = satu setengah. NaN bila tidak sah. */
export function parseQty(v) {
  const t = String(v ?? '').trim();
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
  return /^\d+([.,]\d+)?$/.test(t) ? Number(t.replace(',', '.')) : NaN;
}
const num = (v, d = 3) => v.toLocaleString('id-ID', { maximumFractionDigits: d });
export function fmtQty(q, unit) {
  const big = { g: 'kg', ml: 'liter' }[unit];
  return big && Math.abs(q) >= 1000 ? `${num(q / 1000)} ${big}` : `${num(q)} ${unit}`;
}

/** Bahan dari teks: "Nama; satuan; stok minimum; satuan beli; isi per satuan beli". */
export function parseIngredients(text, newId) {
  const items = [], errors = [];
  String(text).split('\n').forEach((raw, i) => {
    if (!raw.trim()) return;
    const [name = '', unit = '', min = '', buyUnit = '', factor = ''] = raw.split(/[;\t]/).map(x => x.trim());
    const m = { id: newId(), name, unit: unit.toLowerCase(), min: min ? parseQty(min) : 0, buyUnit, buyFactor: buyUnit ? parseQty(factor) : 1, active: true };
    const bad = !name || name.length > 60 ? 'nama kosong atau terlalu panjang' : !UNITS.includes(m.unit) ? 'satuan harus g, ml, atau pcs' : !(m.min >= 0) ? 'stok minimum tidak valid' : !(m.buyFactor > 0) || buyUnit.length > 30 ? 'isi per satuan beli tidak valid' : '';
    if (bad) errors.push(`Baris ${i + 1}: ${bad}`); else items.push(m);
  });
  return { items, errors };
}

const cache = new WeakMap();
/** state berasal dari fold(). Hasil disimpan per state, jadi aman dipanggil berkali-kali. */
export function stockState(state) {
  if (cache.has(state)) return cache.get(state);
  const cancelled = new Map(state.stockEvents.filter(e => e.type === 'stock.cancel').map(e => [e.payload.target, e.payload]));
  const items = new Map(), recipes = new Map(), log = [], docs = [];
  for (const e of [...state.stockEvents].sort((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1))) {
    if (e.type === 'ingredient.save') items.set(e.payload.id, { ...e.payload, qty: items.get(e.payload.id)?.qty ?? { Gudang: 0, Dapur: 0 }, avg: 0, priced: false, moves: [] });
    else if (e.type !== 'stock.cancel') { if (e.type !== 'recipe.save') docs.push({ ...e, cancelled: cancelled.get(e.id) }); if (!cancelled.has(e.id)) log.push({ time: e.time, id: e.id, kind: e.type, p: e.payload }); }
  }
  for (const t of state.tickets) for (const l of t.lines) if (l.menuId) {
    log.push({ time: t.at, id: l.id, kind: 'jual', l, t });
    // Item yang sudah mulai dimasak tidak mengembalikan stok; nilainya menjadi bahan terbuang.
    l.wasted = l.status === 'void' && l.startedAt <= l.voidedAt;
    if (l.status === 'void' && !l.wasted) log.push({ time: Math.max(l.voidedAt, t.at), id: l.id, kind: 'kembali', l, t });
  }
  log.sort((a, b) => a.time - b.time || RANK[a.kind] - RANK[b.kind] || (a.id < b.id ? -1 : 1));

  const s = { losses: [], variances: [], purchases: [], noRecipe: new Set(), recipes, docs: docs.reverse() };
  const move = (g, loc, q, m, note) => { g.qty[loc] += q; g.moves.push({ time: m.time, kind: m.kind, loc, q: q / 1000, note }); if (g.moves.length > 400) g.moves.splice(0, 200); };
  for (const m of log) {
    const { p, l } = m;
    if (m.kind === 'recipe.save') recipes.set(p.menuId, p.lines);
    else if (m.kind === 'jual') {
      const r = recipes.get(l.menuId); l.cogs = 0; l.used = [];
      if (!r?.length) { s.noRecipe.add(l.menuId); l.noRecipe = true; continue; }
      for (const x of r) { const g = items.get(x.id); if (!g) continue; const q = milli(x.qty) * l.qty; move(g, SELL_FROM, -q, m, `${m.t.number}, ${l.qty} × ${l.name}`); l.used.push([g, q]); l.cogs += q * g.avg / 1000; if (!g.priced) l.noCost = true; }
      if (l.wasted) s.losses.push({ time: l.voidedAt, name: `${l.qty} × ${l.name}`, reason: l.voidReason || 'dibatalkan setelah dimasak', value: l.cogs });
    }
    else if (m.kind === 'kembali') for (const [g, q] of l.used ?? []) move(g, SELL_FROM, q, m, `${m.t.number}, ${l.name}`);
    else for (const x of p.lines) {
      const g = items.get(x.id); if (!g) continue;
      const q = milli(x.qty);
      if (m.kind === 'stock.receive') {
        // Stok minus tidak ikut membobot harga rata-rata.
        const had = Math.max(0, g.qty.Gudang + g.qty.Dapur);
        g.avg = (had * g.avg + x.cost * 1000) / (had + q); g.priced = true;
        move(g, p.loc, q, m, p.supplier); s.purchases.push({ time: m.time, value: x.cost });
      } else if (m.kind === 'stock.transfer') { move(g, p.from, -q, m, `ke ${p.to}`); move(g, p.to, q, m, `dari ${p.from}`); }
      else if (m.kind === 'stock.waste') { move(g, p.loc, -q, m, p.reason); s.losses.push({ time: m.time, name: `${g.name}, ${fmtQty(x.qty, g.unit)}`, reason: p.reason, value: q * g.avg / 1000 }); }
      else if (m.kind === 'stock.count') { const d = q - g.qty[p.loc]; if (d) { move(g, p.loc, d, m, p.reason); s.variances.push({ time: m.time, name: g.name, unit: g.unit, loc: p.loc, q: d / 1000, value: d * g.avg / 1000 }); } }
    }
  }
  for (const g of items.values()) { g.total = (g.qty.Gudang + g.qty.Dapur) / 1000; g.value = Math.max(0, g.total) * g.avg; g.qty = { Gudang: g.qty.Gudang / 1000, Dapur: g.qty.Dapur / 1000 }; g.low = g.active && (g.total <= g.min || g.qty.Dapur < 0 || g.qty.Gudang < 0); }
  s.items = [...items.values()].sort((a, b) => a.name.localeCompare(b.name, 'id'));
  s.byId = items;
  /** Sisa porsi dari stok dapur, atau null bila menu belum punya resep. */
  s.portions = id => { const r = (recipes.get(id) ?? []).filter(x => items.has(x.id)); return r.length ? Math.max(0, Math.min(...r.map(x => Math.floor(milli(items.get(x.id).qty.Dapur) / milli(x.qty))))) : null; };
  s.recipeCost = id => (recipes.get(id) ?? []).reduce((a, x) => a + x.qty * (items.get(x.id)?.avg ?? 0), 0);
  cache.set(state, s);
  return s;
}

/** Laba kotor per menu untuk pesanan antara dua waktu. Penjualan sudah dikurangi diskon, belum termasuk pajak. */
export function profit(state, from, to = Infinity) {
  const s = stockState(state), rows = new Map(), inside = x => x.time >= from && x.time < to, sum = a => a.filter(inside).reduce((t, x) => t + x.value, 0);
  for (const t of state.tickets) if (t.at >= from && t.at < to) for (const l of t.lines) if (l.status !== 'void') {
    const o = state.orders.get(t.orderId), k = l.menuId ?? l.name, r = rows.get(k) ?? { name: l.name, qty: 0, sales: 0, cogs: 0, noRecipe: false, noCost: false };
    r.qty += l.qty; r.sales += l.price * l.qty * (1 - (o?.subtotal ? o.discount / o.subtotal : 0)); r.cogs += l.cogs ?? 0; r.noRecipe ||= !l.menuId || !!l.noRecipe; r.noCost ||= !!l.noCost;
    rows.set(k, r);
  }
  const list = [...rows.values()].sort((a, b) => b.sales - a.sales), add = k => list.reduce((a, r) => a + r[k], 0);
  return { rows: list, sales: add('sales'), cogs: add('cogs'), loss: sum(s.losses), variance: sum(s.variances), bought: sum(s.purchases), losses: s.losses.filter(inside), variances: s.variances.filter(inside), incomplete: list.some(r => r.noRecipe || r.noCost) };
}
