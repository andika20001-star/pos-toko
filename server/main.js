import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import { createHub } from './hub.js';

const env = process.env, port = Number(env.PORT ?? 8443);
const has = fs.existsSync('certs/server.key');
const hub = createHub({
  dataDir: env.DATA_DIR ?? 'data', paper: Number(env.PAPER ?? 32),
  printers: { struk: env.PRINTER ?? 'simulasi', dapur: env.PRINTER_DAPUR ?? env.PRINTER ?? 'simulasi' },
  cloudUrl: env.CLOUD_URL, cloudKey: env.CLOUD_KEY ?? 'uji',
  tls: has ? { key: fs.readFileSync('certs/server.key'), cert: fs.readFileSync('certs/server.crt') } : undefined,
});
await hub.listen(port);
const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
const proto = has ? 'https' : 'http';
console.log(`Server toko jalan.\nLayar server : ${proto}://localhost:${port}/server`);
for (const ip of ips) console.log(`Perangkat    : ${proto}://${ip}:${port}`);
if (has) {
  const setup = Number(env.SETUP_PORT ?? 8080);
  // Halaman HTTP kecil ini hanya membagikan sertifikat publik.
  http.createServer((req, res) => {
    if (req.url === '/toko-ca.crt') { res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert' }); return res.end(fs.readFileSync('certs/ca.crt')); }
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/[^\w.-]/g, '');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Pasang sertifikat toko</title><body style="font:18px/1.6 system-ui;max-width:36em;margin:2em auto;padding:0 16px"><h1>Pasang sertifikat toko</h1><ol><li><a href="/toko-ca.crt">Unduh sertifikat</a>, lalu izinkan.</li><li>iPhone atau iPad: buka Pengaturan, Umum, VPN &amp; Manajemen Perangkat, lalu pasang profil "POS Toko".</li><li>Buka Pengaturan, Umum, Mengenai, Pengaturan Kepercayaan Sertifikat, lalu aktifkan "POS Toko".</li><li><a href="https://${host}:${port}">Buka kasir</a>, lalu Bagikan, Tambah ke Layar Utama.</li></ol></body></html>`);
  }).listen(setup);
  for (const ip of ips) console.log(`Pasang sertifikat di iPad/HP: http://${ip}:${setup}`);
} else console.log('Peringatan: tanpa HTTPS, mode offline di iPad dan HP tidak berfungsi. Jalankan: npm run cert');
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { await hub.close(); process.exit(0); });
