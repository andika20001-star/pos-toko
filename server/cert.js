// Membuat sertifikat HTTPS lokal. Kunci CA dihapus setelah dipakai,
// sehingga CA yang dipercaya iPad tidak bisa menandatangani situs lain.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** IP jaringan toko, tanpa adaptor virtual seperti WSL atau VirtualBox. */
export const lanIps = () => Object.entries(os.networkInterfaces()).filter(([n]) => !/vEthernet|virtualbox|vmware|wsl|docker/i.test(n)).flatMap(([, a]) => a).filter(i => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.')).map(i => i.address);

export function makeCert(dir, extra = []) {
  if (fs.existsSync(path.join(dir, 'server.key'))) throw new Error(`Sertifikat sudah ada di ${dir}. Hapus folder itu dulu bila ingin membuat ulang. Semua perangkat harus memasang sertifikat baru.`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = n => path.join(dir, n), ssl = (...a) => execFileSync('openssl', a, { stdio: ['ignore', 'pipe', 'pipe'] });
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4').map(i => i.address);
  const base = os.hostname().replace(/\.local$/, '').replace(/[^\w.-]/g, '') || 'toko';
  const names = [...new Set(['localhost', `${base}.local`, ...extra.filter(x => !/^[\d.]+$/.test(x))])];
  const addrs = [...new Set([...ips, ...extra.filter(x => /^[\d.]+$/.test(x))])];
  const san = [...names.map(n => 'DNS:' + n), ...addrs.map(i => 'IP:' + i)].join(',');
  fs.writeFileSync(f('ext.cnf'), `basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=${san}\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n`);
  fs.writeFileSync(f('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=POS Toko\n[v3]\nbasicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
  try {
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '800', '-keyout', f('ca.key'), '-out', f('ca.crt'), '-config', f('ca.cnf'));
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-subj', '/CN=Server toko', '-keyout', f('server.key'), '-out', f('server.csr'), '-config', f('ca.cnf'));
    ssl('x509', '-req', '-sha256', '-days', '800', '-in', f('server.csr'), '-CA', f('ca.crt'), '-CAkey', f('ca.key'), '-CAcreateserial', '-extfile', f('ext.cnf'), '-out', f('server.crt'));
    fs.chmodSync(f('server.key'), 0o600);
  } finally { for (const n of ['ca.key', 'server.csr', 'ext.cnf', 'ca.cnf', 'ca.srl']) fs.rmSync(f(n), { force: true }); }
  return { names, addrs };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try { const r = makeCert('certs', process.argv.slice(2)); console.log(`Sertifikat dibuat, berlaku 800 hari untuk:\n  ${[...r.names, ...r.addrs].join('\n  ')}\nAtur IP tetap untuk komputer ini di router.`); }
  catch (e) { console.error(e.code === 'ENOENT' ? 'openssl tidak ditemukan. Di Windows, jalankan dari Git Bash.' : e.message); process.exit(1); }
}
