// Uji printer LAN: npm run uji-cetak -- 192.168.1.50 10
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHub } from './hub.js';

const [ip = '', n = '1'] = process.argv.slice(2), jumlah = Number(n), [host, port = '9100'] = ip.split(':');
if (!/^[\w.-]+$/.test(host) || !/^\d+$/.test(port) || !(Number.isInteger(jumlah) && jumlah > 0 && jumlah <= 200)) { console.error('Cara pakai: npm run uji-cetak -- IP-PRINTER JUMLAH   (jumlah 1 sampai 200)'); process.exit(1); }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uji-cetak-'));
const hub = createHub({ dataDir: dir, printers: { struk: `tcp://${host}:${port}` } }), mulai = Date.now();
for (let i = 1; i <= jumlah; i++) hub.enqueue({ id: 'uji-' + i, printer: 'struk', title: 'Uji', doc: [{ t: 'UJI CETAK', align: 'center', bold: true, big: true }, { t: `Struk ${i} dari ${jumlah}`, align: 'center' }, { t: '12345678901234567890123456789012' }, { t: 'Total'.padEnd(21) + 'Rp1.234.567' }] });
let lama = -1, macet = Date.now();
for (;;) {
  const js = hub.jobs(), ok = js.filter(j => j.status === 'tercetak').length;
  if (ok !== lama) { lama = ok; macet = Date.now(); console.log(`Terkirim ${ok} dari ${jumlah}`); }
  if (ok === jumlah) { console.log(`Selesai dalam ${Math.round((Date.now() - mulai) / 1000)} detik. Hitung kertasnya: harus tepat ${jumlah} lembar, nomor 1 sampai ${jumlah}, tanpa ganda.`); break; }
  if (Date.now() - macet > 20000) { console.error(`Berhenti. Printer tidak menerima data: ${js.find(j => j.error)?.error ?? 'tidak menjawab'}. Periksa IP, kabel LAN, dan kertas.`); process.exitCode = 1; break; }
  await new Promise(r => setTimeout(r, 200));
}
await hub.close(); fs.rmSync(dir, { recursive: true, force: true });
