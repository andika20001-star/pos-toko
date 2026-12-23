// Server toko: penyimpanan event bersama, antrean cetak, dan pengirim data ke cloud.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { ROLE_EVENTS, fold, moveDoc, pinHash, ticketDoc, validate } from '../web/core.js';
import { encode, validDoc } from './escpos.js';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const VERSION = createHash('sha256').update(Buffer.concat(fs.readdirSync(WEB).sort().map(f => fs.readFileSync(path.join(WEB, f))))).digest('hex').slice(0, 12);
const LATE_MS = 2 * 60_000, PAGE = 500;
const sha = t => createHash('sha256').update(t).digest('hex');
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

export function createHub({ dataDir, printers = {}, paper = 32, cloudUrl, cloudKey, tls, cloudEvery = 2000, printRetry = 3000, now = Date.now }) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path.join(dataDir, 'toko.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, code TEXT NOT NULL, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, seen INTEGER);
    CREATE TABLE IF NOT EXISTS staff(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, role TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS events(gseq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, body TEXT NOT NULL, received_at INTEGER NOT NULL, cloud INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS events_cloud ON events(gseq) WHERE cloud=0;
    CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, printer TEXT NOT NULL, title TEXT NOT NULL, data BLOB NOT NULL, status TEXT NOT NULL DEFAULT 'antre', tries INTEGER NOT NULL DEFAULT 0, error TEXT, at INTEGER NOT NULL);`);
  if (!db.prepare('PRAGMA table_info(devices)').all().some(c => c.name === 'role')) db.exec("ALTER TABLE devices ADD COLUMN role TEXT NOT NULL DEFAULT 'kasir'");
  const q = {
    staff: db.prepare('SELECT id,name,role,salt,hash FROM staff ORDER BY name'), addStaff: db.prepare('INSERT INTO staff VALUES(?,?,?,?,?)'), delStaff: db.prepare('DELETE FROM staff WHERE id=?'),
    meta: db.prepare('SELECT v FROM meta WHERE k=?'), setMeta: db.prepare('INSERT INTO meta VALUES(?,?)'),
    find: db.prepare('SELECT gseq FROM events WHERE id=?'), add: db.prepare('INSERT INTO events(id,body,received_at) VALUES(?,?,?)'),
    since: db.prepare('SELECT gseq,body FROM events WHERE gseq>? ORDER BY gseq LIMIT ?'), all: db.prepare('SELECT gseq,body FROM events ORDER BY gseq'),
    unsent: db.prepare('SELECT gseq,body FROM events WHERE cloud=0 ORDER BY gseq LIMIT 200'), sent: db.prepare('UPDATE events SET cloud=1 WHERE gseq=?'),
    unsentN: db.prepare('SELECT count(*) n FROM events WHERE cloud=0'),
    device: db.prepare('SELECT * FROM devices WHERE token_hash=?'), devices: db.prepare('SELECT * FROM devices ORDER BY rowid'),
    addDevice: db.prepare('INSERT OR REPLACE INTO devices(id,code,name,token_hash,seen,role) VALUES(?,?,?,?,?,?)'), seen: db.prepare('UPDATE devices SET seen=? WHERE id=?'), revoke: db.prepare('DELETE FROM devices WHERE id=?'),
    addJob: db.prepare('INSERT OR IGNORE INTO jobs(id,printer,title,data,at) VALUES(?,?,?,?,?)'), job: db.prepare('SELECT id,printer,status,tries,error FROM jobs WHERE id=?'),
    nextJob: db.prepare("SELECT * FROM jobs WHERE printer=? AND status='antre' ORDER BY rowid LIMIT 1"),
    jobOk: db.prepare("UPDATE jobs SET status='tercetak',tries=tries+1,error=NULL WHERE id=?"), jobErr: db.prepare('UPDATE jobs SET tries=tries+1,error=? WHERE id=?'),
    jobCount: db.prepare("SELECT printer,count(*) n,max(error) error FROM jobs WHERE status='antre' GROUP BY printer"), lastJobs: db.prepare('SELECT title,printer,status,error,at FROM jobs ORDER BY rowid DESC LIMIT 15'),
  };
  const atomic = f => { db.exec('BEGIN IMMEDIATE'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  if (!q.meta.get('serverId')) q.setMeta.run('serverId', randomUUID());
  const serverId = q.meta.get('serverId').v;
  const row = r => ({ ...JSON.parse(r.body), gseq: r.gseq });
  let internet = null, closed = false;

  // ---- Pemasangan perangkat ----
  let pairCode, badTries = 0;
  const newCode = () => { pairCode = String(randomInt(1e6)).padStart(6, '0'); badTries = 0; };
  newCode();
  function pairDevice({ code, name, role = 'kasir', id }) {
    if (!Object.hasOwn(ROLE_EVENTS, role)) throw new HttpError(400, 'Peran tidak dikenal');
    const a = Buffer.from(String(code ?? '').padEnd(6).slice(0, 6)), b = Buffer.from(pairCode);
    if (a.length !== b.length || !timingSafeEqual(a, b)) { if (++badTries >= 5) newCode(); throw new HttpError(403, 'Kode salah. Lihat kode terbaru di layar server toko.'); }
    const token = randomBytes(32).toString('base64url'), n = Number(q.meta.get('deviceNo')?.v ?? 0) + 1;
    db.prepare("INSERT INTO meta VALUES('deviceNo',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").run(String(n));
    // Kode berisi potongan ID server supaya nomor order tidak bentrok bila server toko diganti.
    const d = { id: /^[0-9a-f-]{36}$/.test(id ?? '') ? id : randomUUID(), role, code: `K${n}-${serverId.slice(0, 2).toUpperCase()}`, name: String(name || 'Perangkat').slice(0, 40) };
    q.addDevice.run(d.id, d.code, d.name, sha(token), now(), role); newCode();
    return { ...d, token };
  }

  async function addStaff({ name, pin, role }) {
    name = String(name ?? '').trim().slice(0, 40);
    if (!name || !/^\d{6}$/.test(pin ?? '') || !['kasir', 'supervisor'].includes(role)) throw new HttpError(400, 'Isi nama, PIN 6 angka, dan peran.');
    const salt = randomUUID(), hash = await pinHash(pin, salt);
    try { q.addStaff.run(randomUUID(), name, role, salt, hash); } catch { throw new HttpError(409, 'Nama itu sudah dipakai.'); }
  }

  // ---- Event ----
  function push(events, by) {
    if (!Array.isArray(events) || events.length > PAGE) throw new HttpError(400, 'Kiriman tidak valid');
    const tickets = [], voids = [], moves = [];
    // Meja asal harus dibaca sebelum perubahan disimpan.
    const before = Array.isArray(events) && events.some(e => e?.type === 'order.move') ? fold(q.all.all().map(row)) : null;
    const results = atomic(() => events.map(e => {
      const reason = validate(e);
      if (reason) return { id: e?.id, status: 'rejected', reason };
      // Hanya kasir yang boleh memulihkan data perangkat lain setelah server toko diganti.
      if (by && by.role !== 'kasir' && (e.deviceId !== by.id || !ROLE_EVENTS[by.role].includes(e.type))) return { id: e.id, status: 'rejected', reason: `Peran ${by.role} tidak boleh mengirim data ini` };
      const old = q.find.get(e.id);
      if (old) return { id: e.id, status: 'duplicate', gseq: old.gseq };
      const { id, deviceId, seq, time, type, entityId, payload } = e;
      const { lastInsertRowid } = q.add.run(id, JSON.stringify({ id, deviceId, seq, time, type, entityId, payload }), now());
      if (type === 'kitchen.send') tickets.push(id);
      if (type === 'order.move') moves.push({ id, entityId });
      if (type === 'line.void' && now() - time < LATE_MS * 5) voids.push({ id, lineId: payload.lineId });
      return { id, status: 'accepted', gseq: Number(lastInsertRowid) };
    }));
    if (tickets.length || voids.length || moves.length) {
      const state = fold(q.all.all().map(row));
      for (const t of state.tickets) if (tickets.includes(t.id)) enqueue({ id: 'tiket-' + t.id, printer: 'dapur', title: `Tiket ${t.number}`, doc: ticketDoc(t, { width: paper, late: now() - t.at > LATE_MS }) });
      for (const m of moves) { const o = state.orders.get(state.resolve(m.entityId)), from = before.orders.get(before.resolve(m.entityId))?.table; if (o && from !== undefined && from !== o.table && o.lines.some(l => l.status !== 'served' && l.status !== 'void')) enqueue({ id: 'pindah-' + m.id, printer: 'dapur', title: `Pindah ${o.number}`, doc: moveDoc(o, from, paper) }); }
      for (const v of voids) { const t = state.tickets.find(t => t.lines.some(l => l.id === v.lineId)), l = t?.lines.find(l => l.id === v.lineId); if (l) enqueue({ id: 'batal-' + v.lineId, printer: 'dapur', title: `Batal ${t.number}`, doc: ticketDoc({ ...t, lines: [l] }, { width: paper, cancel: l.voidReason || 'dibatalkan sebelum dimasak' }) }); }
    }
    if (events.length) uplink();
    return results;
  }

  // ---- Cetak ----
  const busy = new Set(), timers = new Set();
  const later = (f, ms) => { const t = setTimeout(() => { timers.delete(t); f(); }, ms); timers.add(t); };
  function enqueue({ id, printer, title, doc, drawer }) {
    if (typeof id !== 'string' || !id || id.length > 100 || !validDoc(doc) || !['struk', 'dapur'].includes(printer)) throw new HttpError(400, 'Permintaan cetak tidak valid');
    q.addJob.run(id, printer, String(title ?? '').slice(0, 80), encode(doc, { drawer: drawer === true }), now());
    drain(printer);
    return q.job.get(id);
  }
  async function drain(printer) {
    if (busy.has(printer) || closed) return;
    busy.add(printer);
    try {
      for (let j; !closed && (j = q.nextJob.get(printer));) {
        try { await deliver(printers[printer], Buffer.from(j.data), j); if (closed) return; q.jobOk.run(j.id); }
        catch (e) { if (closed) return; q.jobErr.run(e.message, j.id); later(() => drain(printer), printRetry); return; }
      }
    } finally { busy.delete(printer); }
  }
  function deliver(target, data, job) {
    if (!target || target === 'simulasi') {
      const dir = path.join(dataDir, 'cetak'); fs.mkdirSync(dir, { recursive: true });
      const name = `${job.at}-${job.id.replace(/[^\w-]/g, '')}`;
      fs.writeFileSync(path.join(dir, name + '.bin'), data);
      return Promise.resolve();
    }
    const u = new URL(target);
    return new Promise((ok, no) => {
      const s = net.connect({ host: u.hostname, port: Number(u.port || 9100) });
      s.setTimeout(5000, () => s.destroy(new Error('Printer tidak menjawab')));
      s.on('error', e => no(new Error(e.code === 'ECONNREFUSED' ? 'Printer menolak koneksi' : e.message)));
      s.on('connect', () => s.end(data)); s.on('close', bad => { if (!bad) ok(); }); s.resume();
    });
  }

  // ---- Cloud ----
  let sending = false, cloudTimer;
  async function uplink() {
    if (!cloudUrl || sending || closed) return;
    sending = true;
    try {
      for (;;) {
        const rows = q.unsent.all();
        const r = await fetch(new URL('/ingest', cloudUrl), { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${cloudKey ?? ''}` }, body: JSON.stringify({ serverId, events: rows.map(row) }), signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error('Cloud menjawab ' + r.status);
        await r.json(); if (closed) return;
        internet = true;
        if (!rows.length) break;
        atomic(() => rows.forEach(x => q.sent.run(x.gseq)));
      }
    } catch { internet = false; } finally { sending = false; }
  }
  if (cloudUrl) { cloudTimer = setInterval(uplink, cloudEvery); uplink(); }

  // ---- HTTP ----
  const isLocal = r => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(r.socket.remoteAddress);
  async function body(req) {
    const parts = []; let n = 0;
    for await (const c of req) { if ((n += c.length) > 2e6) throw new HttpError(413, 'Kiriman terlalu besar'); parts.push(c); }
    try { return JSON.parse(Buffer.concat(parts)); } catch { throw new HttpError(400, 'JSON tidak valid'); }
  }
  async function handle(req, res) {
    const url = new URL(req.url, 'http://x'), json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
    try {
      if (url.pathname.startsWith('/api/')) {
        const route = `${req.method} ${url.pathname.slice(5)}`;
        if (route === 'POST pair') return json(pairDevice(await body(req)));
        const d = q.device.get(sha((req.headers.authorization ?? '').replace(/^Bearer /, '')));
        if (!d) throw new HttpError(401, 'Perangkat belum terdaftar');
        q.seen.run(now(), d.id);
        if (route === 'GET ping') return json({ serverId, now: now(), staff: d.role === 'kasir' || d.role === 'gudang' ? q.staff.all() : [], internet, cloudPending: q.unsentN.get().n, printers: Object.fromEntries(q.jobCount.all().map(j => [j.printer, { antre: j.n, error: j.error }])) });
        if (route === 'POST push') return json({ serverId, results: push((await body(req)).events, d) });
        if (route === 'GET pull') {
          const since = Number(url.searchParams.get('since')); if (!Number.isSafeInteger(since) || since < 0) throw new HttpError(400, 'Kursor tidak valid');
          const events = q.since.all(since, PAGE).map(row);
          return json({ serverId, events, next: events.at(-1)?.gseq ?? since, more: events.length === PAGE });
        }
        if (route === 'POST print' && !['kasir', 'pelayan'].includes(d.role)) throw new HttpError(403, 'Peran ini tidak boleh mencetak struk');
        if (route === 'POST print') return json(enqueue(await body(req)));
        if (route === 'GET job') { const j = q.job.get(url.searchParams.get('id') ?? ''); if (!j) throw new HttpError(404, 'Tidak ada'); return json(j); }
        throw new HttpError(404, 'Tidak ada');
      }
      if (url.pathname === '/server' || url.pathname === '/server/karyawan') {
        if (!isLocal(req)) throw new HttpError(403, 'Halaman ini hanya bisa dibuka di komputer server toko.');
        if (req.method === 'POST') {
          const o = req.headers.origin; if (!o || new URL(o).host !== req.headers.host) throw new HttpError(403, 'Asal permintaan ditolak');
          const f = new URLSearchParams(await new Response(req).text()); if (f.has('cabut')) q.revoke.run(f.get('cabut')); else if (f.has('hapus')) q.delStaff.run(f.get('hapus')); else await addStaff(Object.fromEntries(f));
          res.writeHead(303, { location: url.pathname }); return res.end();
        }
        res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' }); return res.end(url.pathname === '/server' ? serverPage() : staffPage());
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Metode tidak didukung');
      const file = path.join(WEB, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
      if (!file.startsWith(WEB + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new HttpError(404, 'Tidak ada');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      const data = path.basename(file) === 'sw.js' ? fs.readFileSync(file, 'utf8').replace('VERSI\'', `${VERSION}'`) : fs.readFileSync(file);
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      if (!res.headersSent) json({ error: e instanceof HttpError ? e.message : 'Kesalahan server toko' }, e instanceof HttpError ? e.code : e instanceof URIError ? 400 : 500);
    }
  }
  const page = (title, head, html) => `<!DOCTYPE html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}<title>${title}</title><link rel="stylesheet" href="/style.css"><body class="srv"><h1>${title}</h1>${html}</body></html>`;
  const staffPage = () => page('Karyawan', '', `<p><a href="/server">Kembali</a></p><p>PIN kasir dipakai untuk membuka shift. PIN supervisor juga menyetujui pembatalan, diskon, pengembalian uang, dan kas keluar.</p>
<table><tr><th>Nama<th>Peran<th></tr>${q.staff.all().map(s => `<tr><td>${esc(s.name)}<td>${esc(s.role)}<td><form method="post"><button name="hapus" value="${esc(s.id)}">Hapus</button></form></tr>`).join('')}</table>
<h2>Tambah karyawan</h2><form method="post" class="staff"><label>Nama <input name="name" maxlength="40" required></label><label>PIN 6 angka <input name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" autocomplete="new-password" required></label><label>Peran <select name="role"><option value="kasir">Kasir</option><option value="supervisor">Supervisor</option></select></label><button>Tambah</button></form>`);
  function serverPage() {
    const ago = t => t ? `${Math.max(0, Math.round((now() - t) / 1000))} detik lalu` : '-';
    return page('Server toko', '<meta http-equiv="refresh" content="5">', `${q.staff.all().some(s => s.role === 'supervisor') ? '' : '<p class="alert">Belum ada supervisor. Tambahkan dulu, karena shift tidak bisa dibuka tanpa karyawan.</p>'}<p><a href="/server/karyawan">Atur karyawan dan PIN</a></p>
<p>Kode pemasangan perangkat</p><p class="code">${pairCode}</p>
<p>Internet: <b>${cloudUrl ? internet ? 'terhubung' : 'terputus' : 'cloud belum diatur'}</b>. Menunggu dikirim ke cloud: <b>${q.unsentN.get().n}</b></p>
<h2>Perangkat</h2><table><tr><th>Kode<th>Nama<th>Peran<th>Terakhir terlihat<th></tr>${q.devices.all().map(d => `<tr><td>${esc(d.code)}<td>${esc(d.name)}<td>${esc(d.role)}<td>${ago(d.seen)}<td><form method="post"><button name="cabut" value="${esc(d.id)}">Cabut akses</button></form></tr>`).join('')}</table>
<h2>Cetak terakhir</h2><table><tr><th>Dokumen<th>Printer<th>Status</tr>${q.lastJobs.all().map(j => `<tr><td>${esc(j.title)}<td>${esc(j.printer)}<td>${esc(j.status)} ${esc(j.error)}</tr>`).join('')}</table>`);
  }

  const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  drain('struk'); drain('dapur');
  return {
    server, serverId, push, enqueue, addStaff, uplink, get pairCode() { return pairCode; },
    events: () => q.all.all().map(row), jobs: () => db.prepare('SELECT * FROM jobs ORDER BY rowid').all(), unsent: () => q.unsentN.get().n,
    listen: (port = 0, host) => new Promise((ok, no) => { server.once('error', no); server.listen(port, host, () => ok(server.address().port)); }),
    async close() { closed = true; clearInterval(cloudTimer); timers.forEach(clearTimeout); server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r)); await new Promise(r => setTimeout(r, 20)); db.close(); },
  };
}
