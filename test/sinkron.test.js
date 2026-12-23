import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fold, newId, receiptDoc } from '../web/core.js';
import { MemoryDb } from '../web/db.js';
import { Sync, Unauthorized } from '../web/sync.js';
import { createHub } from '../server/hub.js';
import { createCloud } from '../server/cloud.js';
import { makeCert } from '../server/cert.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pos-'));
const wait = async (f, ms = 8000) => { const end = Date.now() + ms; while (!(await f())) { if (Date.now() > end) throw new Error('Waktu tunggu habis: ' + f); await new Promise(r => setTimeout(r, 20)); } };

async function device(net_, name) {
  const base = () => `http://127.0.0.1:${net_.port}/api/`;
  const p = await (await fetch(base() + 'pair', { method: 'POST', body: JSON.stringify({ code: net_.hub.pairCode, name }) })).json();
  assert.ok(p.token, JSON.stringify(p));
  const d = { ...p, mode: 'ok' };
  const api = async (url, body) => {
    if (d.mode === 'putus') throw new Error('putus');
    const r = await fetch(base() + url, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { authorization: 'Bearer ' + d.token } });
    if (r.status === 401) throw new Unauthorized();
    const j = await r.json();
    if (d.mode === 'jawaban hilang' && url === 'push') { d.mode = 'putus'; throw new Error('jawaban hilang'); }
    if (!r.ok) throw new Error(j.error);
    return j;
  };
  d.sync = new Sync({ db: new MemoryDb(), api, deviceId: p.id }); await d.sync.load();
  d.state = () => fold(d.sync.list());
  return d;
}
const sell = (d, i, table = null) => {
  const id = newId();
  return d.sync.commit([{ type: 'order.open', entityId: id, payload: { number: `${d.code}-${i}`, table, taxPct: 10 } },
    { type: 'kitchen.send', entityId: id, payload: { lines: [{ id: newId(), name: 'Es teh', price: 10000, qty: 1 }] } },
    { type: 'order.pay', entityId: id, payload: { method: 'tunai', amount: 11000, shiftId: 's' } }]).then(() => id);
};
const setup = async (t, opt = {}) => { const hub = createHub({ dataDir: tmp(), cloudEvery: 50, printRetry: 50, ...opt }); const n = { hub, port: await hub.listen(0, '127.0.0.1') }; t.after(() => n.hub.close()); return n; };

test('OFF-2: jawaban server hilang setelah bayar, transaksi tetap satu', async t => {
  const n = await setup(t), d = await device(n, 'Kasir');
  await d.sync.cycle(); d.mode = 'jawaban hilang'; await sell(d, 1);
  assert.equal(await d.sync.cycle(), false); assert.equal(d.sync.pending().length, 3); assert.equal(n.hub.events().length, 3);
  d.mode = 'ok'; assert.equal(await d.sync.cycle(), true);
  assert.equal(d.sync.pending().length, 0); assert.equal(n.hub.events().length, 3);
  assert.equal(n.hub.jobs().length, 1, 'tiket dapur hanya sekali');
});

test('OFF-3: 100 order saat jaringan putus-nyambung, tanpa ganda atau hilang', async t => {
  const n = await setup(t), d = await device(n, 'Kasir');
  for (let i = 0; i < 100; i++) { await sell(d, i); d.mode = ['ok', 'putus', 'jawaban hilang'][i % 3]; await d.sync.cycle(); }
  d.mode = 'ok'; await d.sync.cycle();
  const s = fold(n.hub.events());
  assert.equal(s.orders.size, 100); assert.equal(n.hub.events().length, 300);
  assert.ok([...s.orders.values()].every(o => o.status === 'lunas' && o.paid === 11000));
});

test('OFF-6: internet mati, 5 perangkat tetap saling terhubung, lalu cloud menerima semua', async t => {
  let cloud = createCloud({ key: 'k' }); const cp = await cloud.listen();
  const n = await setup(t, { cloudUrl: `http://127.0.0.1:${cp}`, cloudKey: 'k' });
  await wait(async () => { await n.hub.uplink(); return n.hub.unsent() === 0; });
  await cloud.close();
  const ds = []; for (let i = 0; i < 5; i++) ds.push(await device(n, 'P' + i));
  for (let i = 0; i < 100; i++) { const d = ds[i % 5]; await sell(d, i); await d.sync.cycle(); }
  for (const d of ds) { await d.sync.cycle(); assert.equal(d.state().orders.size, 100); }
  assert.equal(n.hub.unsent(), 300); assert.equal((await (async () => { await wait(async () => ds[0].sync.cycle() && ds[0].sync.remote.internet === false); return ds[0].sync.remote.internet; })()), false);
  const baru = createCloud({ key: 'k' }); await baru.listen(cp); t.after(() => baru.close());
  await wait(() => n.hub.unsent() === 0); assert.equal(baru.events().length, 300);
});

test('OFF-7: dua kasir membayar meja yang sama, kelebihan bayar ditandai', async t => {
  const n = await setup(t), a = await device(n, 'A'), b = await device(n, 'B'), id = newId();
  await a.sync.commit([{ type: 'order.open', entityId: id, payload: { number: 'A-1', table: '3', taxPct: 0 } }, { type: 'kitchen.send', entityId: id, payload: { lines: [{ id: 'x', name: 'Soto', price: 27000, qty: 1 }] } }]);
  await a.sync.cycle(); await b.sync.cycle(); a.mode = b.mode = 'putus';
  for (const d of [a, b]) await d.sync.commit([{ type: 'order.pay', entityId: id, payload: { method: 'tunai', amount: 27000, shiftId: d.id } }]);
  await b.sync.commit([{ type: 'kitchen.send', entityId: id, payload: { lines: [{ id: 'y', name: 'Es teh', price: 8000, qty: 1 }] } }]);
  a.mode = b.mode = 'ok'; await a.sync.cycle(); await b.sync.cycle(); await a.sync.cycle();
  for (const d of [a, b]) { const s = d.state(); assert.equal(s.orders.get(id).lines.length, 2); assert.equal(s.orders.get(id).due, -19000); assert.deepEqual(s.issues.map(i => i.kind), ['lebih']); }
});

test('server toko diganti: data pulih dari perangkat', async t => {
  const n = await setup(t), d = await device(n, 'Kasir'); await sell(d, 1); await d.sync.cycle();
  const lama = n.hub; n.hub = createHub({ dataDir: tmp() }); n.port = await n.hub.listen(0, '127.0.0.1'); await lama.close();
  assert.equal(await d.sync.cycle(), false); assert.equal(d.sync.unpaired, true); assert.equal(d.state().orders.size, 1);
  const p = await (await fetch(`http://127.0.0.1:${n.port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: n.hub.pairCode, name: 'Kasir' }) })).json(); d.token = p.token;
  assert.equal(await d.sync.cycle(), true); assert.equal(n.hub.events().length, 3); assert.equal(d.sync.pending().length, 0);
});

test('server toko mati mendadak: data yang dikonfirmasi tetap ada', async t => {
  const dir = tmp(), n = await setup(t, { dataDir: dir }), d = await device(n, 'Kasir'); await sell(d, 1); await d.sync.cycle();
  const salin = tmp(); fs.cpSync(dir, salin, { recursive: true }); // salinan tanpa penutupan rapi, seperti listrik padam
  const h = createHub({ dataDir: salin }); t.after(() => h.close());
  assert.equal(h.events().length, 3); assert.equal(h.serverId, n.hub.serverId);
});

test('pemasangan: kode salah ditolak dan diganti setelah 5 kali, akses tanpa token ditolak', async t => {
  const n = await setup(t), url = `http://127.0.0.1:${n.port}/`, kode = n.hub.pairCode, salah = kode === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await fetch(url + 'api/pair', { method: 'POST', body: JSON.stringify({ code: salah }) })).status, 403);
  assert.notEqual(n.hub.pairCode, kode);
  for (const p of ['ping', 'pull?since=0']) assert.equal((await fetch(url + 'api/' + p)).status, 401);
  assert.equal((await fetch(url + '..%2fserver%2fhub.js')).status, 404);
  assert.equal((await fetch(url + 'server', { method: 'POST', headers: { origin: 'http://jahat.example' }, body: 'cabut=x' })).status, 403);
});

test('printer: 100 struk berurutan, dan antrean lanjut setelah printer mati', async t => {
  const got = []; const printer = net.createServer(s => { const b = []; s.on('data', x => b.push(x)); s.on('end', () => { got.push(Buffer.concat(b)); s.end(); }); s.on('error', () => {}); });
  await new Promise(r => printer.listen(0, '127.0.0.1', r)); const port = printer.address().port;
  const n = await setup(t, { printers: { struk: `tcp://127.0.0.1:${port}`, dapur: 'simulasi' } });
  const cetak = i => n.hub.enqueue({ id: 'j' + i, printer: 'struk', title: 'Struk', doc: [{ t: `Struk ${i}` }] });
  for (let i = 0; i < 100; i++) { cetak(i); cetak(i); }
  await wait(() => n.hub.jobs().every(j => j.status === 'tercetak'));
  assert.equal(got.length, 100); got.forEach((b, i) => assert.ok(b.includes(`Struk ${i}\n`)));
  await new Promise(r => printer.close(r)); cetak(100); await wait(() => n.hub.jobs().at(-1).error); assert.equal(n.hub.jobs().at(-1).status, 'antre');
  await new Promise(r => printer.listen(port, '127.0.0.1', r)); t.after(() => printer.close());
  await wait(() => n.hub.jobs().at(-1).status === 'tercetak'); assert.equal(got.length, 101);
});

test('HTTPS: sertifikat dipercaya lewat CA toko, kunci CA dihapus', async t => {
  const c = tmp(); makeCert(c, ['kasir.local', '192.168.1.10']); assert.equal(fs.existsSync(path.join(c, 'ca.key')), false);
  const rd = f => fs.readFileSync(path.join(c, f)), n = await setup(t, { tls: { key: rd('server.key'), cert: rd('server.crt') } });
  const get = ca => new Promise((ok, no) => https.get({ host: '127.0.0.1', servername: 'kasir.local', port: n.port, path: '/', ca }, r => { r.resume(); ok(r.statusCode); }).on('error', no));
  assert.equal(await get(rd('ca.crt')), 200); await assert.rejects(get(undefined));
});

test('server memeriksa peran, tiket batal dicetak sekali, PIN tidak dikirim ke pelayan', async t => {
  const n = await setup(t); await n.hub.addStaff({ name: 'Budi', pin: '222222', role: 'supervisor' });
  await assert.rejects(n.hub.addStaff({ name: 'X', pin: '12', role: 'kasir' }));
  const pair = async role => (await fetch(`http://127.0.0.1:${n.port}/api/pair`, { method: 'POST', body: JSON.stringify({ code: n.hub.pairCode, name: role, role }) })).json();
  const p = await pair('pelayan'), k = await pair('kasir'), call = async (d, path, body) => (await fetch(`http://127.0.0.1:${n.port}/api/${path}`, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: { authorization: 'Bearer ' + d.token } })).json();
  assert.equal((await call(p, 'ping')).staff.length, 0); assert.equal((await call(k, 'ping')).staff.length, 1);
  let i = 0; const e = (d, type, payload) => ({ id: newId(), deviceId: d.id, seq: ++i, time: Date.now(), type, entityId: 'o', payload });
  const st = async (d, ...es) => (await call(d, 'push', { events: es })).results.map(r => r.status);
  const batal = e(p, 'line.void', { lineId: 'a' });
  assert.deepEqual(await st(p, e(p, 'order.open', { number: 'P-1', table: '1', taxPct: 0 }), e(p, 'kitchen.send', { lines: [{ id: 'a', name: 'Soto', price: 1000, qty: 1 }] }), batal), ['accepted', 'accepted', 'accepted']);
  assert.deepEqual(await st(p, e(p, 'order.pay', { method: 'tunai', amount: 1000, shiftId: 's' }), e(k, 'kitchen.send', { lines: [{ id: 'b', name: 'Soto', price: 1, qty: 1 }] }), batal), ['rejected', 'rejected', 'duplicate']);
  assert.deepEqual(n.hub.jobs().map(j => j.id.split('-')[0]), ['tiket', 'batal']); assert.ok(Buffer.from(n.hub.jobs()[1].data).includes('JANGAN DIBUAT'));
});
