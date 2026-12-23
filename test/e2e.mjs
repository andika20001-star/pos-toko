// Uji layar lewat browser: iPad kasir, HP pelayan, dan layar dapur ke satu server toko.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHub } from '../server/hub.js';
import { fold } from '../web/core.js';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const out = process.env.SHOTS, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-e2e-'));
let hub = createHub({ dataDir: dir }); const port = await hub.listen(0, '127.0.0.1'), url = `http://127.0.0.1:${port}/`;
await hub.addStaff({ name: 'Sari', pin: '111111', role: 'kasir' }); await hub.addStaff({ name: 'Budi', pin: '222222', role: 'supervisor' });
const b = await chromium.launch(), errs = [];
async function join(name, role, opt) {
  const c = await b.newContext({ ...opt, defaultBrowserType: undefined }), p = await c.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message)); p.setDefaultTimeout(8000);
  await p.goto(url); await p.fill('#code', hub.pairCode); await p.fill('#name', name); await p.selectOption('#role', role); await p.click('.go'); await p.waitForSelector('.net');
  return p;
}
const tap = (p, t) => p.locator('button:visible', { hasText: t }).first().click();
const shot = (p, n) => out && p.screenshot({ path: path.join(out, n + '.png') });
const flat = async (p, n) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth), 'melebar: ' + n);
const step = t => console.log('ok', t);
try {
  const k = await join('Kasir iPad', 'kasir', devices['iPad (gen 7) landscape']), w = await join('HP pelayan', 'pelayan', devices['iPhone 13']), d = await join('Layar dapur', 'dapur', { viewport: { width: 1280, height: 720 } });
  await k.fill('#pin', '999999'); await k.click('[data-f=openShift] .go'); await k.getByText('PIN salah').waitFor(); await k.selectOption('#st', { label: 'Sari' }); await k.fill('#pin', '111111'); await k.click('[data-f=openShift] .go'); await k.waitForSelector('.menu');
  await tap(w, 'Es kopi susu'); await tap(w, 'Es kopi susu'); await tap(w, 'Makanan'); await tap(w, 'Nasi goreng'); await shot(w, 'pelayan'); await flat(w, 'pelayan');
  await w.click('.bar'); await w.click('.table'); await w.click('[data-a="setTable:4"]'); await w.locator('.name').nth(1).click(); await w.fill('#nt', 'tidak pedas'); await tap(w, 'Simpan'); await shot(w, 'keranjang'); await tap(w, 'Kirim ke dapur');
  await d.waitForSelector('.k'); assert.match(await d.textContent('.tickets'), /tidak pedas/); await d.locator('.k').first().click(); await d.waitForSelector('.k.cooking'); await shot(d, 'dapur'); await flat(d, 'dapur'); step('pesanan pelayan muncul di dapur');
  await tap(k, 'Order'); await k.click('.ord'); await k.waitForSelector('aside .acts'); const [m, a] = [await k.locator('.ord').first().boundingBox(), await k.locator('aside').boundingBox()]; assert.ok(m.x + m.width <= a.x, 'panel menutupi daftar order'); await shot(k, 'order'); await k.locator('aside .go').click(); await tap(k, 'EDC'); await k.fill('#ref', 'A12345'); await shot(k, 'bayar'); await tap(k, 'Simpan pembayaran'); await k.getByText('Struk dikirim ke printer').waitFor(); await tap(k, 'Order baru'); step('bayar EDC dan cetak struk');
  assert.equal(hub.jobs().length, 2);
  await k.evaluate(() => navigator.serviceWorker.ready);
  await hub.close(); await k.getByText('Mode offline').waitFor({ timeout: 15000 });
  await tap(k, 'Americano'); await k.locator('aside .go').click(); await tap(k, 'Uang pas'); await k.locator('.dialog .go').dblclick(); await k.getByText('struk belum tercetak').waitFor(); await shot(k, 'offline'); await tap(k, 'Order baru');
  await k.reload(); await k.getByText('Mode offline').waitFor({ timeout: 15000 }); await tap(k, 'Order'); await k.locator('.ord').nth(1).waitFor(); step('jual saat server mati, lalu muat ulang: aplikasi terbuka dan data ada');
  hub = createHub({ dataDir: dir }); await hub.listen(port, '127.0.0.1'); await k.click('.net'); await tap(k, 'Coba sambungkan');
  await w.getByText('Tersambung').waitFor({ timeout: 20000 }); await k.getByText('Tersambung').waitFor({ timeout: 20000 });
  const s = fold(hub.events()); assert.equal(s.orders.size, 2); assert.ok([...s.orders.values()].every(o => o.payments.length === 1 && o.due === 0)); step('server kembali: 2 order, tiap order 1 pembayaran walau tombol diketuk ganda');
  const setuju = async (pin = '222222') => { await k.fill('#why', 'uji'); await k.fill('#pin', pin); await k.locator('.dialog .go').click(); };
  await tap(k, 'Order'); await k.locator('.ord', { hasText: 'Meja 4' }).click(); await k.locator('aside .link').nth(1).click(); await setuju('111111'); await k.getByText('PIN salah').waitFor(); await setuju(); await k.getByText('Lebih bayar').waitFor(); await shot(k, 'lebih'); await tap(k, 'Kembalikan uang'); await shot(k, 'refund'); await k.selectOption('#rm', 'tunai'); await setuju(); await k.getByText('Dikembalikan, Tunai').waitFor(); step('batal item yang sudah dibayar: PIN kasir ditolak, PIN supervisor diterima, uang dikembalikan');
  await tap(k, 'Jual'); await tap(k, 'Caffe latte'); await tap(k, 'Kirim ke dapur'); await tap(k, 'Order'); await k.locator('.ord', { hasText: 'belum bayar' }).click(); await tap(k, 'Diskon'); await k.fill('#amt', '6000'); await setuju(); await k.locator('aside').getByText('Rp22.000').first().waitFor(); await k.locator('aside .go').click(); await k.locator('.dialog .go').click(); await tap(k, 'Order baru'); step('diskon sebelum pajak');
  await tap(k, 'Atur'); await k.fill('#pin', '111111'); await k.locator('main .go').click(); await k.getByText('PIN salah').waitFor(); await k.fill('#pin', '222222'); await k.locator('main .go').click();
  await tap(k, 'Tambah menu'); await k.fill('#i-n', 'Es <b>doger</b>'); await k.fill('#i-p', '15000'); await k.fill('#i-c', 'Es'); await k.locator('.dialog .go').click(); await k.locator('.ord', { hasText: 'doger' }).waitFor(); await shot(k, 'atur');
  await k.fill('#s-m', '1, 2, 3, 4, 5, VIP'); await k.fill('#s-t', '0'); await tap(k, 'Simpan pengaturan'); await flat(k, 'atur');
  await tap(w, 'Jual'); await w.locator('.tabs button', { hasText: /^Es$/ }).click(); await w.locator('.menu button', { hasText: 'doger' }).click(); await w.click('.bar'); await w.click('.table'); await w.click('[data-a="setTable:VIP"]'); await tap(w, 'Kirim ke dapur'); step('menu dan meja baru langsung muncul di HP pelayan');
  await tap(k, 'Jual'); await tap(k, 'Americano'); await tap(k, 'Americano'); await k.click('.table'); await k.click('[data-a="setTable:1"]'); await tap(k, 'Kirim ke dapur'); await tap(k, 'Order'); await k.locator('.ord', { hasText: 'Meja 1' }).click(); await tap(k, 'Pindah meja'); await k.click('[data-a="moveTo:2"]'); await k.locator('.ord', { hasText: 'Meja 2' }).waitFor();
  await tap(k, 'Gabung bill'); await k.locator('.dialog .ord', { hasText: 'Meja VIP' }).click(); await k.locator('aside').getByText('Rp51.000').first().waitFor(); await shot(k, 'gabung');
  await k.locator('aside .go').click(); await tap(k, 'Bayar per item'); await k.locator('[aria-label="Tambah Americano"]').click(); await shot(k, 'peritem'); await tap(k, 'Bayar bagian ini'); await k.locator('.dialog .go').click(); await k.getByText('Sisa Rp33.000').waitFor(); await tap(k, 'Bayar sisanya'); await tap(k, 'QRIS statis'); await k.check('#seen'); await k.locator('.dialog .go').click(); await tap(k, 'Order baru'); step('pindah meja, gabung bill, bayar per item');
  await tap(k, 'Shift'); await tap(k, 'Kas keluar'); await k.fill('#amt', '15000'); await setuju(); await k.getByText('Kas masuk dan keluar').waitFor();
  const sh = [...s.shifts.values()][0]; for (const [n, v] of [['cash', 205000], ['EDC-1', 83600], ['EDC-2', 0], ['qris', 33000]]) await k.fill(`[name="${n}"]`, String(v)); await shot(k, 'shift'); await tap(k, 'Tutup shift');
  await k.waitForSelector('table'); const rep = await k.textContent('table'); await tap(k, 'Cetak laporan'); await k.getByText('Laporan dikirim').waitFor(); await shot(k, 'laporan'); assert.match(rep, /EDC kasir depanRp83\.600Rp83\.600Cocok/); assert.match(rep, /Tunai di laciRp209\.600Rp205\.000−Rp4\.600/); step('tutup shift: EDC cocok, selisih kas benar setelah refund, diskon, dan kas keluar');
  assert.deepEqual(errs, []);
} catch (e) { console.error(errs); for (const c of b.contexts()) for (const p of c.pages()) if (out) await p.screenshot({ path: path.join(out, `gagal-${Math.random()}.png`) }); throw e; } finally { await b.close(); await hub.close().catch(() => {}); }
