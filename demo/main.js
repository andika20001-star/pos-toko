// Demo di satu halaman: server toko ditiru di memori, tiga perangkat memakai kode aplikasi yang sama.
const net = { internet: true, server: true };
const store = { id: 'demo', events: [], sent: 0, docs: [] };
const jobs = new Set();
const demoStaff = [];
for (const [name, role, pin] of [['Kasir contoh', 'kasir', '111111'], ['Supervisor contoh', 'supervisor', '222222']]) demoStaff.push({ id: role, name, role, salt: role, hash: await pinHash(pin, role) });
const demoApi = async (path, body) => {
  await new Promise(r => setTimeout(r, 70));
  if (!net.server) throw new Error('Server toko tidak terjangkau');
  if (net.internet) store.sent = store.events.length;
  if (path === 'ping') return { serverId: store.id, staff: demoStaff, internet: net.internet, cloudPending: store.events.length - store.sent, printers: {} };
  if (path === 'push') {
    const results = body.events.map(e => {
      const old = store.events.find(x => x.id === e.id); if (old) return { id: e.id, status: 'duplicate', gseq: old.gseq };
      const reason = validate(e); if (reason) return { id: e.id, status: 'rejected', reason };
      const x = { ...structuredClone(e), gseq: store.events.length + 1 }; store.events.push(x);
      if (e.type === 'kitchen.send') { const t = fold(store.events).tickets.find(t => t.id === e.id); if (t) out('Printer dapur', ticketDoc(t)); }
      if (e.type === 'line.void') { const t = fold(store.events).tickets.find(t => t.lines.some(l => l.id === e.payload.lineId)); if (t) out('Printer dapur', ticketDoc({ ...t, lines: t.lines.filter(l => l.id === e.payload.lineId) }, { cancel: e.payload.reason || 'dibatalkan sebelum dimasak' })); }
      return { id: e.id, status: 'accepted', gseq: x.gseq };
    });
    if (net.internet) store.sent = store.events.length;
    return { serverId: store.id, results };
  }
  if (path.startsWith('pull')) { const events = structuredClone(store.events.slice(Number(path.split('=')[1]))); return { serverId: store.id, events, next: store.events.length, more: false }; }
  if (path === 'print') { if (!jobs.has(body.id)) { jobs.add(body.id); out('Printer kasir', body.doc); } return { status: 'tercetak' }; }
};
function out(name, doc) { store.docs.unshift({ name, doc, at: Date.now() }); store.docs.length = Math.min(store.docs.length, 12); drawPrinter(); }
const $ = s => document.querySelector(s);
function drawPrinter() {
  $('#cetak').innerHTML = store.docs.map(d => `<figure><figcaption>${esc(d.name)}, ${hm(d.at)}</figcaption><pre class="paper">${d.doc.map(l => `<span class="${l.align ?? ''} ${l.bold ? 'b' : ''}">${esc(l.t) || ' '}</span>`).join('')}</pre></figure>`).join('') || '<p class="empty">Belum ada cetakan. Kirim pesanan atau bayar order.</p>';
  $('#n-cetak').textContent = store.docs.length || '';
}
const DEV = [['kasir', 'Kasir', 'K1'], ['pelayan', 'Pelayan', 'K2'], ['dapur', 'Dapur', 'K3']], syncs = {};
for (const [role, name, code] of DEV) {
  const db = new MemoryDb(); db.persistent = true;
  const device = { id: 'demo-' + role, code, name, role };
  const sync = syncs[role] = new Sync({ db, api: demoApi, deviceId: device.id, interval: 900 }); await sync.load();
  if (role === 'kasir') {
    // Harga dan resep contoh, bukan acuan.
    const by = { approvedBy: 'Supervisor contoh' }, I = [['kopi', 'Kopi bubuk', 'g', 500, 'bungkus', 1000, 2, 150000], ['susu', 'Susu segar', 'ml', 2000, 'karton', 1000, 6, 20000], ['gula', 'Gula aren cair', 'ml', 500, 'botol', 1000, 2, 40000], ['beras', 'Beras', 'g', 3000, 'karung', 5000, 1, 75000], ['telur', 'Telur', 'pcs', 10, '', 1, 30, 2000], ['ayamp', 'Ayam potong', 'pcs', 8, '', 1, 7, 9000]];
    const R = { kopsu: { kopi: 18, susu: 120, gula: 20 }, amer: { kopi: 18 }, latte: { kopi: 18, susu: 180 }, tubruk: { kopi: 12 }, nasgor: { beras: 120, telur: 1 }, ayam: { beras: 120, ayamp: 1 } };
    await sync.commit(I.map(([id, name, unit, min, buyUnit, buyFactor]) => ({ type: 'ingredient.save', entityId: 'stok', payload: { id, name, unit, min, buyUnit, buyFactor, active: true, ...by } })));
    await sync.commit(Object.entries(R).map(([menuId, r]) => ({ type: 'recipe.save', entityId: 'stok', payload: { menuId, lines: Object.entries(r).map(([id, qty]) => ({ id, qty })), ...by } })));
    await sync.commit([{ type: 'stock.receive', entityId: 'stok', payload: { loc: 'Dapur', supplier: 'Pemasok contoh', lines: I.map(([id, , , , , f, n, c]) => ({ id, qty: n * f, cost: n * c })) } }]);
  }
  if (role === 'kasir') await sync.commit([{ type: 'shift.open', entityId: newId(), payload: { cash: 200000, staff: 'Kasir contoh' } }]);
  if (role === 'pelayan') for (const [table, items] of [['2', [['soto', 2, ''], ['jeruk', 2, 'es sedikit']]], ['5', [['ayam', 1, 'tidak pedas'], ['teh', 1, '']]]]) await sync.commit(seq => [{ type: 'order.open', entityId: 'meja' + table, payload: { number: `${code}-${String(seq).padStart(4, '0')}`, table, taxPct: STORE.taxPct } }, { type: 'kitchen.send', entityId: 'meja' + table, payload: { lines: items.map(([id, qty, note]) => { const m = MENU.find(x => x.id === id); return { id: newId(), menuId: m.id, name: m.name, price: m.price, station: m.station, qty, note }; }) } }]);
  await mount($('#d-' + role), { db, sync, api: demoApi, device, canPrint: false, warn: '' }); sync.start();
}
drawPrinter();
const pick = v => { document.body.dataset.d = v; for (const b of document.querySelectorAll('[data-d-btn]')) b.setAttribute('aria-pressed', b.dataset.dBtn === v); };
document.querySelectorAll('[data-d-btn]').forEach(b => b.addEventListener('click', () => pick(b.dataset.dBtn)));
for (const k of ['internet', 'server']) $('#t-' + k).addEventListener('change', e => { net[k] = e.target.checked; Object.values(syncs).forEach(s => s.kick()); });
pick('kasir');
