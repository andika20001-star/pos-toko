// Antrean kirim dan sinkronisasi. Event tidak pernah dihapus dari perangkat:
// gseq (nomor dari server) menandai bahwa server toko sudah menyimpannya.
import { newId } from './core.js';

export class Unauthorized extends Error {}
const BATCH = 100;

export class Sync {
  events = new Map(); link = 'menghubungkan'; fails = 0; remote = {}; staff = []; canRestore = true; unpaired = false;
  #running = null; #again = false; #timer = null; #stopped = true; #commits = Promise.resolve();

  /** api(path, body) mengembalikan JSON, atau melempar bila server tidak terjangkau. */
  constructor({ db, api, deviceId, onChange = () => {}, now = Date.now, interval = 1500 }) { Object.assign(this, { db, api, deviceId, onChange, now, interval }); }

  async load() {
    for (const e of await this.db.all()) this.events.set(e.id, e);
    this.cursor = (await this.db.get('cursor')) ?? 0;
    this.serverId = await this.db.get('serverId');
    this.staff = (await this.db.get('staff')) ?? [];
  }
  start() { this.#stopped = false; this.kick(); }
  stop() { this.#stopped = true; clearTimeout(this.#timer); }

  list() { return [...this.events.values()].sort((a, b) => (a.gseq ?? Infinity) - (b.gseq ?? Infinity) || a.time - b.time || a.seq - b.seq); }
  pending() { return [...this.events.values()].filter(e => e.gseq == null && !e.rejected && (this.canRestore || e.deviceId === this.deviceId)).sort((a, b) => a.time - b.time || a.seq - b.seq); }
  rejected() { return [...this.events.values()].filter(e => e.rejected); }

  /** drafts: [{type, entityId, payload}] atau fungsi (seqAwal) => drafts. Selesai setelah tersimpan di perangkat. */
  commit(drafts) {
    const run = this.#commits.then(async () => {
      const time = this.now();
      const evs = await this.db.commit(seq => (typeof drafts === 'function' ? drafts(seq) : drafts)
        .map((d, i) => ({ id: newId(), deviceId: this.deviceId, seq: seq + i, time, gseq: null, ...d })));
      for (const e of evs) this.events.set(e.id, e);
      this.onChange(); this.kick();
      return evs;
    });
    this.#commits = run.catch(() => {});
    return run;
  }

  kick() { if (this.#stopped) return; clearTimeout(this.#timer); if (this.#running) this.#again = true; else this.#loop(); }
  async #loop() {
    this.#again = false;
    this.#running = this.cycle(); await this.#running; this.#running = null;
    if (this.#stopped) return;
    if (this.#again && this.fails === 0) return this.#loop();
    // Gagal pertama diulang cepat, sesudahnya makin jarang sampai 15 detik.
    const wait = this.fails === 0 ? this.interval : this.fails < 3 ? 700 : Math.min(15000, 1000 * 2 ** (this.fails - 2));
    this.#timer = setTimeout(() => this.kick(), wait);
  }

  /** Satu putaran: kirim semua antrean, lalu ambil perubahan. Mengembalikan true bila berhasil. */
  async cycle() {
    try {
      let changed = false;
      const ping = await this.api('ping');
      changed = await this.#checkServer(ping.serverId);
      for (let q; (q = this.pending().slice(0, BATCH)).length;) {
        this.#link('menyinkron');
        const { serverId, results } = await this.api('push', { events: q.map(({ gseq, rejected, ...e }) => e) });
        if (await this.#checkServer(serverId)) { changed = true; continue; }
        const got = new Map(results.map(r => [r.id, r]));
        const upd = q.filter(e => got.has(e.id)).map(e => { const r = got.get(e.id); return r.status === 'rejected' ? { ...e, rejected: r.reason } : { ...e, gseq: r.gseq }; });
        if (!upd.length) throw new Error('Server tidak mengonfirmasi satu pun data');
        await this.#save(upd); changed = true;
      }
      for (let more = true; more;) {
        const r = await this.api(`pull?since=${this.cursor}`);
        if (await this.#checkServer(r.serverId)) { changed = true; continue; }
        const fresh = r.events.filter(e => this.events.get(e.id)?.gseq !== e.gseq);
        if (fresh.length) { await this.#save(fresh); changed = true; }
        if (r.next !== this.cursor) { await this.db.set('cursor', r.next); this.cursor = r.next; }
        more = r.more;
      }
      this.remote = { internet: ping.internet, cloudPending: ping.cloudPending, printers: ping.printers, skew: ping.now ? this.now() - ping.now : 0 };
      if (ping.staff && JSON.stringify(ping.staff) !== JSON.stringify(this.staff)) { await this.db.set('staff', ping.staff); this.staff = ping.staff; }
      this.fails = 0; this.unpaired = false; this.#link('online', true, changed);
      return true;
    } catch (err) {
      this.lastError = err;
      if (err instanceof Unauthorized) this.unpaired = true;
      this.fails++; this.#link(this.fails >= 3 ? 'offline' : 'tidak stabil', true, false);
      return false;
    }
  }
  #link(v, force) { if (this.link !== v || force) { this.link = v; this.onChange(); } }
  async #save(es) { await this.db.put(es); for (const e of es) this.events.set(e.id, e); }

  // Server toko diganti atau datanya hilang: kirim ulang semua yang diketahui perangkat ini.
  async #checkServer(id) {
    if (id === this.serverId) return false;
    if (this.serverId) {
      await this.#save([...this.events.values()].filter(e => !e.rejected).map(e => ({ ...e, gseq: null })));
      await this.db.set('cursor', 0); this.cursor = 0;
    }
    await this.db.set('serverId', id); this.serverId = id;
    return true;
  }
}
