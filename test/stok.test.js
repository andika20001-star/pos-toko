import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLE_EVENTS, fold, newId, validate } from '../web/core.js';
import { fmtQty, parseIngredients, parseQty, profit, stockState } from '../web/stock.js';

let n = 0; const T = 1.8e12, by = { approvedBy: 'Budi' }, ok = { ...by, reason: 'uji' };
const ev = (type, payload, entityId = 'stok', time) => { n++; return { id: 'e' + String(n).padStart(5, '0'), deviceId: 'd', seq: n, time: time ?? T + n * 1000, type, entityId, payload }; };
const bahan = (id, unit = 'g') => ev('ingredient.save', { id, name: id, unit, min: 0, buyUnit: '', buyFactor: 1, active: true, ...by });
const resep = (...lines) => ev('recipe.save', { menuId: 'm', lines, ...by });
const masuk = (id, qty, cost, loc = 'Dapur') => ev('stock.receive', { loc, supplier: 'P', lines: [{ id, qty, cost }] });
const jual = (o, qty, time) => [ev('order.open', { number: o, table: null, taxPct: 10 }, o, time), ev('kitchen.send', { lines: [{ id: o + 'l', menuId: 'm', name: 'Kopi', price: 20000, qty }] }, o, time)];
const run = es => { es.forEach(e => assert.equal(validate(e), null, e.type)); const s = fold(es); return [stockState(s), s]; };

test('jual memotong stok menurut resep, HPP rata-rata bergerak', () => {
  const es = [bahan('kopi'), resep({ id: 'kopi', qty: 18 }), masuk('kopi', 1000, 100000), masuk('kopi', 1000, 200000), ...jual('A', 2)];
  const [st, s] = run(es), k = st.byId.get('kopi');
  assert.equal(k.avg, 150); assert.equal(k.qty.Dapur, 1964); assert.equal(st.portions('m'), 109);
  const p = profit(s, 0); assert.deepEqual([p.sales, p.cogs, p.incomplete], [40000, 5400, false]);
});

test('resep dan harga baru tidak mengubah HPP penjualan lama', () => {
  const es = [bahan('kopi'), resep({ id: 'kopi', qty: 10 }), masuk('kopi', 1000, 100000), ...jual('A', 1), resep({ id: 'kopi', qty: 20 }), masuk('kopi', 990, 990000), ...jual('B', 1)];
  const [st, s] = run(es); assert.deepEqual(s.tickets.map(t => t.lines[0].cogs), [1000, 11000]); assert.equal(st.byId.get('kopi').qty.Dapur, 1960);
});

test('batal sebelum dimasak mengembalikan stok, sesudah dimasak menjadi bahan terbuang', () => {
  const dasar = [bahan('kopi'), resep({ id: 'kopi', qty: 10 }), masuk('kopi', 100, 10000), ...jual('A', 1)];
  let [st, s] = run([...dasar, ev('line.void', { lineId: 'Al' }, 'A')]); assert.equal(st.byId.get('kopi').qty.Dapur, 100); assert.equal(profit(s, 0).loss, 0);
  [st, s] = run([...dasar, ev('line.status', { lineId: 'Al', status: 'cooking' }, 'A'), ev('line.void', { lineId: 'Al', ...ok }, 'A')]); assert.equal(st.byId.get('kopi').qty.Dapur, 90); const p = profit(s, 0); assert.deepEqual([p.sales, p.cogs, p.loss], [0, 0, 1000]);
});

test('order offline yang terkirim setelah opname tetap menghasilkan stok benar, urutan tiba bebas', () => {
  const es = [bahan('kopi'), resep({ id: 'kopi', qty: 10 }), masuk('kopi', 100, 10000)], t = es.at(-1).time;
  es.push(ev('stock.count', { loc: 'Dapur', lines: [{ id: 'kopi', qty: 85 }], ...ok }, 'stok', t + 9e6));
  const telat = jual('A', 1, t + 1e6), sesudah = jual('B', 1, t + 1e7);
  for (const x of [[...es, ...telat, ...sesudah], [...es, ...telat, ...sesudah].reverse()]) { const [st, s] = run(x); assert.equal(st.byId.get('kopi').qty.Dapur, 75); assert.deepEqual([st.variances.length, st.variances[0].q, profit(s, 0).variance], [1, -5, -500]); }
});

test('pindah lokasi, rusak, batal mutasi, dan stok minus', () => {
  const salah = masuk('kopi', 999, 1), es = [bahan('kopi'), resep({ id: 'kopi', qty: 60 }), masuk('kopi', 100, 10000, 'Gudang'), salah, ev('stock.transfer', { from: 'Gudang', to: 'Dapur', lines: [{ id: 'kopi', qty: 50 }] }), ev('stock.waste', { loc: 'Gudang', lines: [{ id: 'kopi', qty: 10 }], ...ok }), ...jual('A', 1), ev('stock.cancel', { target: salah.id, ...ok })];
  const [st] = run(es), k = st.byId.get('kopi'); assert.deepEqual(k.qty, { Gudang: 40, Dapur: -10 }); assert.equal(k.avg, 100); assert.equal(k.low, true); assert.equal(st.losses[0].value, 1000); assert.equal(st.portions('m'), 0);
});

test('pecahan tidak menumpuk galat, menu tanpa resep ditandai', () => {
  const es = [bahan('gula'), resep({ id: 'gula', qty: 0.1 }), masuk('gula', 30, 3000)]; for (let i = 0; i < 300; i++) es.push(...jual('o' + i, 1));
  const [st] = run(es); assert.equal(st.byId.get('gula').qty.Dapur, 0);
  const [, s] = run(jual('Z', 1)); assert.equal(profit(s, 0).incomplete, true);
});

test('angka Indonesia dan daftar bahan', () => {
  assert.deepEqual(['1.000', '25.000,5', '1,5', '1.5', '0.125', '0,5', '12'].map(parseQty), [1000, 25000.5, 1.5, 1.5, 0.125, 0.5, 12]); for (const x of ['', 'abc', '-1', '1.0.0']) assert.ok(Number.isNaN(parseQty(x)), x);
  assert.deepEqual([fmtQty(1500, 'g'), fmtQty(30, 'pcs')], ['1,5 kg', '30 pcs']);
  const p = parseIngredients('Beras; g; 5.000; karung; 25.000\nTelur; pcs\nX; kilo', newId); assert.deepEqual(p.items.map(i => [i.name, i.min, i.buyFactor]), [['Beras', 5000, 25000], ['Telur', 0, 1]]); assert.equal(p.errors.length, 1);
});

test('aturan: tanpa persetujuan ditolak, gudang tidak boleh menjual', () => {
  for (const e of [ev('stock.waste', { loc: 'Dapur', lines: [{ id: 'a', qty: 1 }] }), ev('stock.count', { loc: 'Dapur', lines: [{ id: 'a', qty: 1 }] }), ev('stock.receive', { loc: 'Dapur', supplier: 'P', lines: [{ id: 'a', qty: 1 }] }), ev('stock.receive', { loc: 'Mars', supplier: 'P', lines: [{ id: 'a', qty: 1, cost: 1 }] }), ev('recipe.save', { menuId: 'm', lines: [{ id: 'a', qty: 1 }, { id: 'a', qty: 2 }], ...by })]) assert.ok(validate(e));
  assert.ok(!ROLE_EVENTS.gudang.some(t => t.startsWith('order') || t.startsWith('recipe')));
});

test('kecepatan: 40.000 item terjual dengan resep di bawah 3 detik', t => {
  const es = [bahan('kopi'), bahan('susu', 'ml'), resep({ id: 'kopi', qty: 18 }, { id: 'susu', qty: 120 }), masuk('kopi', 1e6, 1e8)]; for (let i = 0; i < 40000; i++) es.push(...jual('o' + i, 1));
  const a = performance.now(); profit(fold(es), 0); const ms = performance.now() - a; t.diagnostic(`${Math.round(ms)} ms`); assert.ok(ms < 3000);
});
