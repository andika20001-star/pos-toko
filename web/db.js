// Penyimpanan di perangkat. IndexedDB dengan cadangan memori (untuk uji atau bila diblokir browser).
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = tx => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error ?? new Error('Transaksi penyimpanan dibatalkan')); });

export async function openDb(name) {
  try {
    if (!globalThis.indexedDB) return new MemoryDb();
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('events', { keyPath: 'id' }); r.result.createObjectStore('meta'); };
    return new IdbDb(await req(r));
  } catch { return new MemoryDb(); }
}

class IdbDb {
  persistent = true;
  constructor(db) { this.db = db; db.onversionchange = () => db.close(); }
  tx(stores, mode) { return this.db.transaction(stores, mode, { durability: 'strict' }); }
  all() { return req(this.tx(['events'], 'readonly').objectStore('events').getAll()); }
  get(k) { return req(this.tx(['meta'], 'readonly').objectStore('meta').get(k)); }
  async set(k, v) { const tx = this.tx(['meta'], 'readwrite'); tx.objectStore('meta').put(v, k); await done(tx); }
  async put(events) { const tx = this.tx(['events'], 'readwrite'); for (const e of events) tx.objectStore('events').put(e); await done(tx); }
  /** Semua event satu aksi tersimpan utuh atau tidak sama sekali. build(seq) menerima nomor urut awal. */
  async commit(build) {
    const tx = this.tx(['events', 'meta'], 'readwrite'), end = done(tx);
    const seq = (await req(tx.objectStore('meta').get('seq'))) ?? 0;
    const events = build(seq + 1);
    for (const e of events) tx.objectStore('events').add(e);
    tx.objectStore('meta').put(seq + events.length, 'seq');
    await end;
    return events;
  }
}

export class MemoryDb {
  persistent = false;
  events = new Map(); meta = new Map();
  async all() { return [...this.events.values()].map(e => structuredClone(e)); }
  async get(k) { return this.meta.get(k); }
  async set(k, v) { this.meta.set(k, structuredClone(v)); }
  async put(es) { for (const e of es) this.events.set(e.id, structuredClone(e)); }
  async commit(build) {
    const seq = this.meta.get('seq') ?? 0, es = build(seq + 1);
    await this.put(es); this.meta.set('seq', seq + es.length); return es;
  }
}
