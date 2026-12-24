// Dijalankan oleh MULAI-WINDOWS.bat: menyiapkan sertifikat, menyimpan IP printer, lalu menjalankan server.
import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline/promises';
import { lanIps, makeCert } from './cert.js';

const env = process.env, FILE = path.join(env.DATA_DIR ?? 'data', 'server.json');
const stop = m => { console.error('\n' + m); process.exit(1); };
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) stop(`Node.js ${process.versions.node} terlalu lama. Pasang versi LTS dari https://nodejs.org`);
process.removeAllListeners('warning');

if (process.platform === 'win32') for (const base of [env.ProgramFiles, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')]) if (base) env.PATH += `;${path.join(base, 'Git', 'mingw64', 'bin')};${path.join(base, 'Git', 'usr', 'bin')}`;

const ips = lanIps();
if (!ips.length) stop('Komputer ini belum tersambung ke jaringan toko. Sambungkan LAN atau WiFi, lalu coba lagi.');
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.on('close', () => { if (!rl.selesai) process.exit(0); });
const ask = async q => (await rl.question(q)).trim();

function cert() {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); } catch { stop('openssl tidak ditemukan. Pasang Git dari https://git-scm.com, lalu coba lagi.'); }
  makeCert('certs'); console.log(`Sertifikat dibuat untuk ${ips.join(', ')}.`);
}
if (!fs.existsSync('certs/server.key')) cert();
else {
  const c = new X509Certificate(fs.readFileSync('certs/server.crt')), baru = ips.filter(ip => !c.checkIP(ip));
  if (baru.length) {
    console.log(`\nIP komputer ini berubah (${baru.join(', ')}) dan tidak cocok dengan sertifikat.\nSebaiknya kembalikan IP lama lewat router. Bila membuat sertifikat baru, semua iPad dan HP harus memasangnya ulang.`);
    if ((await ask('Buat sertifikat baru? (y/t) ')).toLowerCase() === 'y') { fs.renameSync('certs', `certs-lama-${Date.now()}`); cert(); }
  }
}

let set = {}; try { set = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { /* belum ada */ }
const reach = ip => new Promise(ok => { const s = net.connect({ host: ip, port: Number(env.PRINTER_PORT ?? 9100), timeout: 3000 }); const end = v => { s.destroy(); ok(v); }; s.on('connect', () => end(true)).on('timeout', () => end(false)).on('error', () => end(false)); });
async function printer() {
  for (;;) {
    const ip = await ask('IP printer struk, contoh 192.168.1.50 (kosongkan bila belum ada): ');
    if (ip && !net.isIPv4(ip)) { console.log('Bukan alamat IP yang benar.'); continue; }
    if (ip) console.log(await reach(ip) ? 'Printer terhubung.' : 'Printer belum menjawab. IP tetap disimpan. Periksa kabel LAN dan IP-nya.');
    set.printer = ip; fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(set)); return;
  }
}
if (set.printer === undefined) await printer();
for (;;) {
  console.log(`\nPrinter: ${set.printer || 'belum diatur, struk disimpan sebagai berkas'}\n  1  Jalankan server toko\n  2  Uji cetak 3 struk\n  3  Uji cetak 100 struk\n  4  Ganti IP printer`);
  const p = await ask('Pilih angka, lalu Enter: ');
  if (p === '1') break;
  if (p === '4') await printer();
  else if (p === '2' || p === '3') {
    if (!set.printer) console.log('Isi IP printer dulu (pilihan 4).');
    else spawnSync(process.execPath, ['--no-warnings', 'server/uji-cetak.js', `${set.printer}:${env.PRINTER_PORT ?? 9100}`, p === '2' ? '3' : '100'], { stdio: ['ignore', 'inherit', 'inherit'] });
  }
}
rl.selesai = true; rl.close();
if (set.printer) env.PRINTER = `tcp://${set.printer}:${env.PRINTER_PORT ?? 9100}`;
try { await import('./main.js'); console.log('\nBiarkan jendela ini terbuka. Untuk mematikan server, tekan Ctrl+C.'); }
catch (e) { stop(e.code === 'EADDRINUSE' ? 'Server sudah jalan di jendela lain. Tutup jendela itu dulu.' : e.message); }
