import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { lanIps } from '../server/cert.js';

const ROOT = path.resolve(import.meta.dirname, '..');
function run(cwd, env) {
  const p = spawn(process.execPath, ['server/mulai.js'], { cwd, env: { ...process.env, ...env } }); let out = '', from = 0;
  for (const s of [p.stdout, p.stderr]) s.on('data', d => { out += d; });
  const see = async t => { for (let i = 0; i < 200; i++) { const n = out.indexOf(t, from); if (n >= 0) { from = n + t.length; return; } await new Promise(r => setTimeout(r, 50)); } throw new Error(`tidak muncul: ${t}\n${out}`); };
  return { p, see, say: t => p.stdin.write(t + '\n'), end: () => new Promise(r => { p.on('exit', r); p.kill('SIGINT'); }) };
}

test('peluncur: sertifikat, IP printer, uji cetak, server, dan ingat pengaturan', { skip: !lanIps().length && 'tidak ada jaringan' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toko uji-')); let struk = 0;
  for (const d of ['server', 'web', 'package.json']) fs.cpSync(path.join(ROOT, d), path.join(dir, d), { recursive: true });
  const pr = net.createServer(s => { s.on('data', () => {}); s.on('end', () => { struk++; s.end(); }); s.on('error', () => {}); }); await new Promise(r => pr.listen(0, '127.0.0.1', r));
  const env = { PRINTER_PORT: String(pr.address().port), PORT: '18943', SETUP_PORT: '18944' };
  try {
    const a = run(dir, env); await a.see('Sertifikat dibuat'); await a.see('IP printer struk'); a.say('salah'); await a.see('Bukan alamat IP'); await a.see('IP printer struk'); a.say('127.0.0.1'); await a.see('Printer terhubung'); await a.see('Pilih angka');
    struk = 0; a.say('2'); await a.see('Selesai dalam'); await a.see('Pilih angka'); assert.equal(struk, 3);
    a.say('1'); await a.see('Server toko jalan'); await a.see('Biarkan jendela'); assert.equal((await fetch('http://127.0.0.1:18944/')).status, 200);
    const b = run(dir, env); await b.see('Printer: 127.0.0.1'); await b.see('Pilih angka'); b.say('1'); await b.see('sudah jalan di jendela lain'); await a.end();
  } finally { pr.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
