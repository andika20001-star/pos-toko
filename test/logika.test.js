import test from 'node:test';
import assert from 'node:assert/strict';
import { fold, parseMenu, portion, shiftDoc, validate, receiptDoc, shiftReport } from '../web/core.js';
import { encode } from '../server/escpos.js';

let n = 0;
export const ev = (type, entityId, payload, x = {}) => ({ id: `e${++n}`, deviceId: 'd', seq: n, time: 1.8e12 + n, type, entityId, payload, ...x });
const line = (id, price, qty) => ({ id, name: 'Item ' + id, price, qty });
const order = id => [ev('order.open', id, { number: 'K1-' + id, table: '4', taxPct: 10 }), ev('kitchen.send', id, { lines: [line(id + 'a', 22000, 2), line(id + 'b', 16000, 1)] })];

test('total, pajak, dan bayar gabungan', () => {
  const es = [ev('shift.open', 's', { cash: 100000 }), ...order('1'), ev('order.pay', '1', { method: 'tunai', amount: 26000, received: 50000, shiftId: 's' })];
  let o = fold(es).orders.get('1');
  assert.deepEqual([o.subtotal, o.tax, o.total, o.due, o.status], [60000, 6000, 66000, 40000, 'sebagian']);
  es.push(ev('order.pay', '1', { method: 'edc', terminal: 'EDC-1', ref: 'A1', amount: 40000, shiftId: 's' }));
  const s = fold(es); o = s.orders.get('1');
  assert.equal(o.status, 'lunas'); assert.equal(s.issues.length, 0);
  assert.deepEqual(shiftReport(s.shifts.get('s'), s).map(r => r.expected), [126000, 40000, 0, 0]);
});

test('urutan tiba tidak mengubah hasil, event ganda dihitung sekali', () => {
  const es = [ev('shift.open', 's', { cash: 0 }), ...order('1'), ev('line.status', '1', { lineId: '1a', status: 'ready' }), ev('line.status', '1', { lineId: '1a', status: 'cooking' }), ev('order.pay', '1', { method: 'tunai', amount: 66000, shiftId: 's' })];
  const pick = s => { const o = s.orders.get('1'); return [o.total, o.paid, o.lines.map(l => l.status)]; };
  assert.deepEqual(pick(fold([...es].reverse().concat(es))), pick(fold(es)));
  assert.equal(fold(es).orders.get('1').lines[0].status, 'ready');
});

test('lebih bayar dan kode approval ganda masuk daftar tinjau', () => {
  const pay = () => ev('order.pay', '1', { method: 'edc', terminal: 'EDC-1', ref: 'ab12', amount: 66000, shiftId: 's' });
  assert.deepEqual(fold([...order('1'), pay(), pay()]).issues.map(i => i.kind).sort(), ['ganda', 'lebih']);
});

test('event rusak ditolak', () => {
  assert.equal(validate(ev('order.pay', '1', { method: 'tunai', amount: 1000, shiftId: 's' })), null);
  for (const bad of [null, ev('hapus.semua', '1', {}), ev('constructor', '1', {}), ev('order.pay', '1', { method: 'tunai', amount: -5, shiftId: 's' }), ev('order.pay', '1', { method: 'edc', amount: 5, shiftId: 's' }), ev('kitchen.send', '1', { lines: [line('a', 1.5, 1)] })]) assert.ok(validate(bad));
});

test('struk muat di kertas 58 mm dan salinan bertanda', () => {
  const es = order('1'); es[1].payload.lines[0].name = 'Nasi goreng spesial kambing pedas level lima'; es[1].payload.lines[0].price = 1234567;
  const o = fold(es).orders.get('1'), d = receiptDoc(o, { copy: 2 });
  assert.ok(d.every(l => l.t.length <= (l.big ? 16 : 32)), JSON.stringify(d.filter(l => l.t.length > 32)));
  assert.ok(d.some(l => l.t.includes('SALINAN 2')));
  const b = encode([{ t: 'Café – ok' }]);
  assert.equal(b.subarray(0, 2).toString('hex'), '1b40'); assert.ok(b.includes('Cafe ? ok')); assert.ok(b.includes(Buffer.from([0x1d, 0x56])));
});

test('diskon, batal, refund, dan kas keluar mengubah kas yang seharusnya', () => {
  const ok = { approvedBy: 'Budi', reason: 'uji' };
  const es = [ev('shift.open', 's', { cash: 100000 }), ...order('1'), ev('order.discount', '1', { amount: 10000, ...ok }), ev('order.pay', '1', { method: 'tunai', amount: 55000, shiftId: 's' }), ev('cash.move', 's', { kind: 'keluar', amount: 20000, ...ok })];
  let o = fold(es).orders.get('1'); assert.deepEqual([o.discount, o.tax, o.total, o.status], [10000, 5000, 55000, 'lunas']);
  es.push(ev('line.void', '1', { lineId: '1a', ...ok }), ev('line.void', '1', { lineId: '1b', ...ok }));
  o = fold(es).orders.get('1'); assert.equal(o.due, -55000);
  es.push(ev('order.refund', '1', { method: 'tunai', amount: 55000, shiftId: 's', ...ok }));
  const s = fold(es); assert.equal(s.orders.get('1').status, 'batal'); assert.equal(s.issues.length, 0); assert.equal(shiftReport(s.shifts.get('s'), s)[0].expected, 80000);
  for (const t of ['order.refund', 'order.discount', 'cash.move']) assert.ok(validate(ev(t, '1', { method: 'tunai', kind: 'masuk', amount: 1000, shiftId: 's' })), t + ' tanpa persetujuan harus ditolak');
});

test('menu dan pengaturan: perubahan terakhir berlaku, urutan tiba tidak berpengaruh', () => {
  const m = (id, name, price) => ({ id, name, price, cat: 'Kopi', station: 'Bar', active: true }), by = { approvedBy: 'Budi' };
  const es = [ev('menu.replace', 'menu', { items: [m('a', 'A', 1000), m('b', 'B', 2000)], ...by }), ev('item.save', 'menu', { ...m('a', 'A', 1500), ...by }), ev('settings.save', 'settings', { name: 'Toko', address: '', taxPct: 11, tables: ['VIP'], terminals: [], ...by })];
  assert.ok(es.every(e => validate(e) === null)); assert.ok(validate(ev('item.save', 'menu', { ...m('a', 'A', -1), ...by })));
  for (const x of [es, [...es].reverse()]) { const s = fold(x); assert.deepEqual(s.menu.map(i => i.price), [1500, 2000]); assert.deepEqual([s.store.taxPct, s.tables], [11, ['VIP']]); }
  const p = parseMenu('Es teh; Rp8.000; Minuman; bar\n\nSoto;27000\nRusak;abc;X;Dapur'); assert.deepEqual(p.items.map(i => [i.name, i.price, i.cat, i.station]), [['Es teh', 8000, 'Minuman', 'Bar'], ['Soto', 27000, 'Lainnya', 'Dapur']]); assert.deepEqual(p.errors, ['Baris 4: harga tidak valid']);
});

test('gabung bill: pembayaran terlambat ke bill asal ikut pindah, gabung silang tidak membuat data hilang', () => {
  const es = [...order('1'), ...order('2'), ev('order.merge', '1', { into: '2' }), ev('order.merge', '2', { into: '1' }), ev('order.pay', '1', { method: 'tunai', amount: 66000, shiftId: 's' }), ev('order.move', '2', { table: '7' })];
  for (const x of [es, [...es].reverse()]) { const s = fold(x), o = s.orders.get('2'); assert.equal(s.orders.size, 1); assert.deepEqual([o.total, o.paid, o.table, o.lines.length], [132000, 66000, '7', 4]); assert.ok(s.tickets.every(t => t.table === '7')); assert.equal(s.issues.length, 0); }
});

test('bayar per item: jumlah semua bagian tepat sama dengan total', () => {
  const es = [ev('order.open', 'x', { number: 'X', table: null, taxPct: 11 }), ev('kitchen.send', 'x', { lines: [line('a', 3333, 3), line('b', 10001, 1)] }), ev('order.discount', 'x', { amount: 1000, approvedBy: 'B', reason: 'r' })];
  for (const items of [[{ id: 'a', qty: 1 }], [{ id: 'a', qty: 1 }], [{ id: 'b', qty: 1 }], [{ id: 'a', qty: 1 }]]) { const o = fold(es).orders.get('x'); es.push(ev('order.pay', 'x', { method: 'tunai', amount: portion(o, items), items, shiftId: 's' })); assert.equal(validate(es.at(-1)), null); }
  const o = fold(es).orders.get('x'); assert.equal(o.due, 0); assert.ok(o.lines.every(l => l.paidQty === l.qty));
  assert.ok(receiptDoc(o, { store: { name: 'Nama toko yang sangat panjang sekali', address: '' } }).every(l => l.t.length <= (l.big ? 16 : 32)));
});

test('laporan shift muat di kertas dan memuat persetujuan', () => {
  const s = fold([ev('shift.open', 's', { cash: 1000, staff: 'Sari' }), ev('cash.move', 's', { kind: 'keluar', amount: 500, approvedBy: 'Budi', reason: 'beli es batu untuk minuman dingin' }), ev('shift.close', 's', { cash: 400, terminals: { 'EDC-1': 0, qris: 0 } })]);
  const d = shiftDoc(s.shifts.get('s'), s); assert.ok(d.every(l => l.t.length <= (l.big ? 16 : 32))); assert.ok(d.some(l => l.t.includes('-Rp100'))); assert.ok(d.some(l => l.t.includes('Budi')));
});

test('kecepatan: 100.000 event dihitung ulang di bawah 3 detik', t => {
  const es = []; for (let i = 0; i < 20000; i++) es.push(...order('o' + i), ev('line.status', 'o' + i, { lineId: `o${i}a`, status: 'ready' }), ev('order.pay', 'o' + i, { method: 'tunai', amount: 66000, shiftId: 's' }), ev('receipt.print', 'o' + i, {}));
  const a = performance.now(); fold(es); const ms = performance.now() - a; t.diagnostic(`${Math.round(ms)} ms`); assert.ok(ms < 3000);
});
