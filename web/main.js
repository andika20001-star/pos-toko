import { mount } from './app.js';
import { openDb } from './db.js';
import { Sync, Unauthorized } from './sync.js';

const root = document.getElementById('app');
const db = await openDb('pos-toko');
navigator.storage?.persist?.().catch(() => {});
let device = await db.get('device');

async function api(path, body) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(6000), headers: { 'content-type': 'application/json', ...(device && { authorization: 'Bearer ' + device.token }) } });
  if (r.status === 401) throw new Unauthorized('Perangkat belum terdaftar');
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
async function pair(code, name = device?.name, role = device?.role) {
  let d; try { d = await api('pair', { code, name, role, id: device?.id }); } catch (e) { throw e instanceof TypeError || e.name === 'TimeoutError' ? new Error('Server toko tidak terjangkau. Periksa WiFi.') : e; }
  // ID lama dipertahankan saat pasang ulang, supaya shift yang sedang jalan tetap milik perangkat ini.
  const next = { id: device?.id ?? d.id, code: d.code, name: d.name, token: d.token, role };
  await db.set('device', next); device = Object.assign(device ?? {}, next);
}

const ios = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const warn = !isSecureContext ? 'Alamat ini belum HTTPS. Aplikasi tidak bisa dibuka lagi saat server toko mati.'
  : ios && !standalone ? 'Pasang ke layar utama: Bagikan, lalu Tambah ke Layar Utama. Tanpa itu Safari bisa menghapus data offline.' : '';

function pairScreen() {
  root.className = 'app pairing';
  root.innerHTML = `<form class="card narrow"><h1>Pasang perangkat</h1><p>Lihat kode 6 angka di layar server toko.</p>${warn ? '<p class="alert"></p>' : ''}<label for="code">Kode</label><input id="code" name="code" inputmode="numeric" maxlength="6" autocomplete="off" required><label for="name">Nama perangkat</label><input id="name" name="name" maxlength="40" value="Kasir depan" required><label for="role">Dipakai untuk</label><select id="role" name="role"><option value="kasir">Kasir</option><option value="pelayan">Pelayan</option><option value="dapur">Dapur</option><option value="gudang">Gudang</option></select><p class="alert" id="err" role="alert" hidden></p><button class="go">Pasang</button></form>`;
  if (warn) root.querySelector('.alert').textContent = warn;
  root.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.target.querySelector('button'), err = root.querySelector('#err');
    b.disabled = true; err.hidden = true;
    try { await pair(f.get('code'), f.get('name'), f.get('role')); await start(); } catch (x) { err.textContent = x.message; err.hidden = false; b.disabled = false; }
  });
}
async function start() {
  const sync = new Sync({ db, api, deviceId: device.id });
  sync.canRestore = device.role === 'kasir';
  await sync.load();
  const fresh = root.cloneNode(false); root.replaceWith(fresh);
  await mount(fresh, { db, sync, api, device, pair, warn, canPrint: true });
  sync.start();
  for (const t of ['online', 'focus', 'pageshow']) addEventListener(t, () => sync.kick());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sync.kick(); });
}
if (device) await start(); else pairScreen();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
