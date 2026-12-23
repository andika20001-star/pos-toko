// Tampilan kasir, pelayan, dan dapur. Dipakai PWA dan halaman demo.
import { METHODS, pinHash, STATUS, STATUS_LABEL, APPROVAL_LABEL, STATIONS, fold, newId, parseMenu, portion, receiptDoc, rp, shiftApprovals, shiftDoc, shiftReport, totals } from './core.js';
import { stockUi } from './stock-ui.js';

const esc = t => String(t ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const hm = t => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
const money = v => Number(String(v ?? '').replace(/\D/g, ''));
const VIEWS = { jual: 'Jual', order: 'Order', dapur: 'Dapur', shift: 'Shift', stok: 'Stok', atur: 'Atur' };
const ROLES = { kasir: ['jual', 'order', 'dapur', 'shift', 'stok', 'atur'], pelayan: ['jual', 'order', 'dapur'], dapur: ['dapur'], gudang: ['stok'] };
const NEXT = { queued: 'Mulai masak', cooking: 'Tandai siap', ready: 'Antar' };

/** ctx: { db, sync, api, device, saveDevice(d), pair(code,name), canPrint, warn } */
export async function mount(root, ctx) {
  const { sync, db } = ctx;
  const ui = { view: ROLES[ctx.device.role][0], cat: '', cart: [], table: null, orderId: null, sheet: false, station: 'Semua', dialog: null, ...((await db.get('ui')) ?? {}) };
  ui.dialog = null; ui.sheet = false;
  let state = fold(sync.list()), busy = false, pressed = false, toastTimer, dirty = true, wrong = 0, lockedUntil = 0, unlocked = null;
  root.className = 'app';
  root.innerHTML = '<header class="top" data-r="top"></header><nav data-r="nav"></nav><main data-r="main" data-s></main><aside data-r="side"></aside><div data-r="dlg"></div><p class="toast" role="status" hidden></p>';
  const R = Object.fromEntries([...root.querySelectorAll('[data-r]')].map(e => [e.dataset.r, e]));
  const toastEl = root.querySelector('.toast');

  const saveUi = () => db.set('ui', { view: ui.view, cat: ui.cat, cart: ui.cart, table: ui.table, orderId: ui.orderId, station: ui.station, stab: ui.stab }).catch(() => {});
  const myShift = () => [...state.shifts.values()].filter(s => s.deviceId === ctx.device.id && !s.closed).at(-1);
  const order = () => state.orders.get(ui.orderId);
  function toast(t, bad) { toastEl.textContent = t; toastEl.className = 'toast' + (bad ? ' bad' : ''); toastEl.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, bad ? 6000 : 3000); }

  // ---- Gambar ulang ----
  function put(el, html) {
    if (el._h === html) return;
    const id = el.contains(document.activeElement) ? document.activeElement.id : '';
    // Isian yang sedang diketik di layar utama dipertahankan saat data baru masuk.
    const typed = el !== R.main ? [] : [...el.querySelectorAll('form [id]')].filter(x => x.type === 'checkbox' ? x.checked !== x.defaultChecked : 'defaultValue' in x && x.value !== x.defaultValue).map(x => [x.id, x.form.dataset.f, x.value, x.checked]);
    const tops = [...el.querySelectorAll('[data-s]')].map(x => x.scrollTop);
    el.innerHTML = el._h = html;
    el.querySelectorAll('[data-s]').forEach((x, i) => { x.scrollTop = tops[i] ?? 0; });
    for (const [i, f, v, c] of typed) { const x = el.querySelector('#' + CSS.escape(i)); if (x?.form?.dataset.f === f) { x.value = v; if (x.type === 'checkbox') x.checked = c; } }
    if (id) root.querySelector('#' + CSS.escape(id))?.focus();
  }
  function render() {
    // Jangan mengganti tombol yang sedang ditekan, supaya ketukan tidak hilang saat data masuk.
    if (pressed) return;
    if (dirty) { state = fold(sync.list()); dirty = false; refresh(); }
    put(R.top, topBar()); put(R.nav, nav()); put(R.main, { jual: menuView, order: ordersView, dapur: kitchenView, shift: shiftView, atur: settingsView, stok: stock.view }[ui.view]());
    const side = ui.view === 'jual' ? cartView() : ui.view === 'order' ? orderView() : '';
    put(R.side, side); R.side.hidden = !side; R.side.className = ui.sheet ? 'open' : '';
    put(R.dlg, ui.dialog ? `<div class="veil" data-a="close"></div><section class="dialog" role="dialog" aria-modal="true" data-s>${dialogs[ui.dialog.type]()}</section>` : '');
    root.dataset.view = ui.view;
  }
  // Keranjang mengikuti menu terbaru, dan order terpilih mengikuti gabung bill.
  function refresh() {
    ui.orderId = ui.orderId && state.resolve(ui.orderId);
    for (const c of ui.cart) { const m = state.menu.find(x => x.id === c.menu); if (m) Object.assign(c, { name: m.name, price: m.price, station: m.station }); }
    const n = ui.cart.length; ui.cart = ui.cart.filter(c => state.menu.some(x => x.id === c.menu && x.active));
    if (ui.cart.length < n) toast('Menu yang sudah tidak dijual dihapus dari keranjang.', true);
    if (ui.table && !state.tables.includes(ui.table)) ui.table = null;
  }
  const change = () => { dirty = true; render(); };
  sync.onChange = change;

  function topBar() {
    const n = sync.pending().length, r = sync.remote;
    const s = sync.unpaired ? ['bad', 'Perangkat belum terdaftar', 'Ketuk untuk memasang ulang']
      : sync.link === 'offline' ? ['bad', 'Mode offline', `${n} data aman di perangkat ini`]
      : sync.link === 'tidak stabil' ? ['warn', 'Koneksi tidak stabil', `${n} data menunggu`]
      : sync.link === 'menghubungkan' ? ['warn', 'Menghubungkan', `${n} data menunggu`]
      : n ? ['warn', 'Mengirim', `${n} data`]
      : r.internet === false ? ['warn', 'Internet mati', `Toko tetap terhubung, ${r.cloudPending} data menunggu cloud`]
      : ['ok', 'Tersambung', r.internet ? 'Semua data terkirim' : 'Server toko'];
    return `<div class="who"><b>${esc(state.store.name)}</b><span>${esc(ctx.device.name)} (${esc(ctx.device.code)})</span></div><button class="net ${s[0]}" data-a="net"><b>${s[1]}</b><span>${s[2]}</span></button>`;
  }
  function nav() {
    const active = state.tickets.reduce((a, t) => a + t.lines.filter(l => l.status === 'queued' || l.status === 'cooking').length, 0);
    const vs = ROLES[ctx.device.role]; if (vs.length < 2) return '';
    return vs.map(v => `<button data-a="view:${v}" ${ui.view === v ? 'aria-current="page"' : ''}>${VIEWS[v]}${v === 'dapur' && active ? `<i>${active}</i>` : ''}${v === 'shift' && state.issues.length ? `<i class="red">${state.issues.length}</i>` : ''}${v === 'stok' && stock.lowCount() ? `<i class="red">${stock.lowCount()}</i>` : ''}</button>`).join('');
  }

  // ---- Jual ----
  const inCart = id => ui.cart.filter(c => c.menu === id).reduce((a, c) => a + c.qty, 0);
  // Stok menipis hanya memberi tanda. Penjualan tidak pernah diblokir, karena catatan stok bisa terlambat.
  const left = id => { const n = stock.portions(id); return n === null ? '' : n - inCart(id) <= 5 ? `<small>${n - inCart(id) > 0 ? `Sisa ${n - inCart(id)} porsi` : 'Stok habis'}</small>` : ''; };
  function menuView() {
    if (ctx.device.role === 'kasir' && !myShift()) return openShiftForm();
    const n = ui.cart.reduce((a, c) => a + c.qty, 0);
    const menu = state.menu.filter(m => m.active), cats = [...new Set(menu.map(m => m.cat))], cat = cats.includes(ui.cat) ? ui.cat : cats[0];
    if (!menu.length) return '<p class="empty">Belum ada menu yang dijual. Tambahkan di Atur.</p>';
    return `<div class="tabs">${cats.map(c => `<button data-a="cat:${esc(c)}" aria-pressed="${cat === c}">${esc(c)}</button>`).join('')}</div>
      <div class="menu">${menu.filter(m => m.cat === cat).map(m => `<button class="c${cats.indexOf(m.cat) % 4}" data-a="add:${esc(m.id)}"><b>${esc(m.name)}</b><span>${rp(m.price)}</span>${left(m.id)}${inCart(m.id) ? `<i>${inCart(m.id)}</i>` : ''}</button>`).join('')}</div>
      ${n ? `<button class="bar go" data-a="sheet"><span>${n} item</span><b>${rp(totals(ui.cart, state.store.taxPct).total)}</b></button>` : ''}`;
  }
  const pinField = '<label for="pin">PIN</label><input id="pin" name="pin" type="password" inputmode="numeric" maxlength="6" autocomplete="off" required>';
  const openShiftForm = () => `<form class="card narrow" data-f="openShift"><h2>Buka shift</h2><p>Hitung uang di laci sebelum mulai berjualan.</p>${sync.staff.length ? `<label for="st">Kasir</label><select id="st" name="staff">${sync.staff.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>${pinField}` : '<p class="alert">Belum ada karyawan. Tambahkan di layar server toko, menu Atur karyawan.</p>'}<label for="kas">Kas awal</label><input id="kas" name="cash" inputmode="numeric" value="200.000" data-money><button class="go" ${sync.staff.length ? '' : 'disabled'}>Buka shift</button></form>`;
  function cartView() {
    if (ctx.device.role === 'kasir' && !myShift()) return '';
    const t = totals(ui.cart, state.store.taxPct), ex = ui.table && state.openByTable.get(ui.table)?.[0];
    const rows = ui.cart.map((c, i) => `<li><button class="name" data-a="note:${i}"><b>${esc(c.name)}</b><span>${c.note ? esc(c.note) : 'Tambah catatan'}</span></button><div class="qty"><button data-a="dec:${i}" aria-label="Kurangi ${esc(c.name)}">−</button><b>${c.qty}</b><button data-a="inc:${i}" aria-label="Tambah ${esc(c.name)}">+</button></div><span class="num">${rp(c.price * c.qty)}</span></li>`).join('');
    return `<div class="head"><button class="table" data-a="table">${ui.table ? 'Meja ' + esc(ui.table) : 'Bawa pulang'}<span>Ganti</span></button><button class="x" data-a="sheet" aria-label="Tutup">×</button></div>
      ${ex ? `<p class="hint">Ditambahkan ke bill ${esc(ex.number)}, sisa ${rp(ex.due)}.</p>` : ''}
      <ul class="lines" data-s>${rows || '<li class="empty">Ketuk menu untuk menambah pesanan.</li>'}</ul>
      <dl><dt>Subtotal</dt><dd>${rp(t.subtotal)}</dd><dt>Pajak ${state.store.taxPct}%</dt><dd>${rp(t.tax)}</dd><dt class="tot">Total</dt><dd class="tot">${rp(t.total)}</dd></dl>
      <div class="acts"><button data-a="send" class="${ctx.device.role === 'kasir' ? '' : 'go'}" ${ui.cart.length ? '' : 'disabled'}>Kirim ke dapur</button>${ctx.device.role === 'kasir' ? `<button class="go" data-a="sendPay" ${ui.cart.length ? '' : 'disabled'}>Bayar</button>` : ''}</div>`;
  }

  // ---- Order ----
  function ordersView() {
    const all = [...state.orders.values()].filter(o => o.status !== 'kosong').sort((a, b) => b.openedAt - a.openedAt);
    const open = all.filter(o => o.due > 0), paid = all.filter(o => o.due <= 0).slice(0, 50);
    const row = o => `<button class="ord" data-a="open:${esc(o.id)}" ${o.id === ui.orderId ? 'aria-current="true"' : ''}><b>${o.table ? 'Meja ' + esc(o.table) : 'Bawa pulang'}</b><span>${esc(o.number)}, ${hm(o.openedAt)}</span><b class="num">${rp(o.due > 0 ? o.due : o.total)}</b><span class="st ${o.due > 0 ? 'warn' : 'ok'}">${o.status}</span></button>`;
    return `<h2>Belum lunas</h2>${open.map(row).join('') || '<p class="empty">Semua order sudah lunas.</p>'}${paid.length ? `<h2>Selesai</h2>${paid.map(row).join('')}` : ''}`;
  }
  // Sebelum dimasak dan belum dibayar, item boleh dibatalkan tanpa supervisor.
  const free = (o, l) => l.status === 'queued' && o.paid === 0;
  function orderView() {
    const o = order(); if (!o) return '';
    return `<div class="head"><h2>${o.table ? 'Meja ' + esc(o.table) : 'Bawa pulang'}</h2><button class="x" data-a="closeOrder" aria-label="Tutup">×</button></div><p class="hint">${esc([o.number, ...o.merged].join(' + '))}, ${hm(o.openedAt)}</p>
      <ul class="lines" data-s>${o.lines.map(l => `<li class="${l.status === 'void' ? 'void' : ''}"><div class="name"><b>${l.qty} × ${esc(l.name)}</b><span>${STATUS_LABEL[l.status]}${l.paidQty ? `, ${l.paidQty} sudah dibayar` : ''}${l.note ? ', ' + esc(l.note) : ''}${l.voidReason ? ', ' + esc(l.voidReason) : ''}</span></div>${l.status !== 'void' && (free(o, l) || ctx.device.role === 'kasir') ? `<button class="link" data-a="void:${esc(l.id)}">Batalkan</button>` : ''}<span class="num">${rp(l.price * l.qty)}</span></li>`).join('')}</ul>
      <dl><dt>Subtotal</dt><dd>${rp(o.subtotal)}</dd>${o.discount ? `<dt>Diskon, ${esc(o.discountReason)}</dt><dd>−${rp(o.discount)}</dd>` : ''}<dt>Pajak ${o.taxPct}%</dt><dd>${rp(o.tax)}</dd><dt class="tot">Total</dt><dd class="tot">${rp(o.total)}</dd>${o.payments.map(p => `<dt>${p.refund ? 'Dikembalikan, ' : ''}${METHODS[p.method]}${p.ref ? ' ' + esc(p.ref) : ''}</dt><dd>${rp(p.amount)}</dd>`).join('')}${o.due ? `<dt class="tot">${o.due > 0 ? 'Sisa' : 'Lebih bayar'}</dt><dd class="tot">${rp(Math.abs(o.due))}</dd>` : ''}</dl>
      <div class="acts">${o.due > 0 && ctx.device.role !== 'dapur' ? '<button data-a="move">Pindah meja</button><button data-a="merge">Gabung bill</button>' : ''}<button data-a="print">${o.prints ? 'Cetak salinan' : o.due > 0 ? 'Cetak bill' : 'Cetak struk'}</button>${o.total > 0 && o.paid === 0 && ctx.device.role === 'kasir' ? '<button data-a="discount">Diskon</button>' : ''}${o.due < 0 && ctx.device.role === 'kasir' ? '<button class="go" data-a="refund">Kembalikan uang</button>' : ''}${o.due > 0 && ctx.device.role === 'kasir' ? '<button class="go" data-a="pay">Bayar</button>' : ''}</div>`;
  }

  // ---- Dapur ----
  function kitchenView() {
    const st = ['Semua', 'Dapur', 'Bar'], now = Date.now();
    const show = l => ui.station === 'Semua' || l.station === ui.station;
    const ts = state.tickets.filter(t => t.lines.some(l => show(l) && l.status !== 'served' && (l.status !== 'void' || now - l.voidedAt < 600000))).sort((a, b) => a.at - b.at);
    return `<div class="tabs">${st.map(s => `<button data-a="station:${s}" aria-pressed="${ui.station === s}">${s}</button>`).join('')}</div>
      <div class="tickets">${ts.map(t => { const m = Math.max(0, Math.floor((now - t.at) / 60000)); return `<article><header class="${m >= 15 ? 'late' : ''}"><b>${t.table ? 'Meja ' + esc(t.table) : 'Bawa pulang'}</b><span>${m} menit</span></header>${t.lines.filter(show).map(l => `<button class="k ${l.status}" data-a="step:${esc(l.id)}" ${NEXT[l.status] ? '' : 'disabled'}><b>${l.qty} × ${esc(l.name)}</b>${l.note ? `<em>${esc(l.note)}</em>` : ''}<span>${STATUS_LABEL[l.status]}${NEXT[l.status] ? `. ${NEXT[l.status]}` : ''}</span></button>`).join('')}<footer>${esc(t.number)}, ${hm(t.at)}</footer></article>`; }).join('') || '<p class="empty">Tidak ada pesanan yang menunggu.</p>'}</div>`;
  }

  // ---- Atur ----
  function settingsView() {
    if (!unlocked) return `<form class="card narrow" data-f="unlock"><h2>Atur toko</h2><p>Masukkan PIN supervisor untuk mengubah menu dan pengaturan.</p>${pinField}<button class="go">Buka</button></form>`;
    const s = state.store, cats = [...new Set(state.menu.map(m => m.cat))];
    return `<section class="card"><div class="head"><h2>Menu</h2><button data-a="lock">Kunci</button></div><div class="acts"><button class="go" data-a="item:">Tambah menu</button><button data-a="bulk">Tempel daftar menu</button></div>${cats.map(c => `<h2 class="sub">${esc(c)}</h2>${state.menu.filter(m => m.cat === c).map(m => `<button class="ord" data-a="item:${esc(m.id)}"><b>${esc(m.name)}</b><span>${esc(m.station)}${m.active ? '' : ', tidak tampil'}</span><b class="num">${rp(m.price)}</b></button>`).join('')}`).join('')}</section>
      <form class="card" data-f="settings"><h2>Toko</h2><label for="s-n">Nama toko</label><input id="s-n" name="name" maxlength="40" value="${esc(s.name)}" required><label for="s-a">Alamat di struk</label><input id="s-a" name="address" maxlength="120" value="${esc(s.address)}"><label for="s-t">Pajak (%)</label><input id="s-t" name="tax" inputmode="decimal" value="${String(s.taxPct).replace('.', ',')}" required><p class="hint">Ditambahkan di atas harga menu. Isi 0 bila tanpa pajak. Order yang sudah dibuka tidak berubah.</p><label for="s-m">Meja, pisahkan dengan koma</label><textarea id="s-m" name="tables" rows="3">${esc(state.tables.join(', '))}</textarea><label for="s-e">Mesin EDC, satu per baris</label><textarea id="s-e" name="terminals" rows="3">${esc(state.terminals.map(t => t.name).join('\n'))}</textarea><button class="go">Simpan pengaturan</button></form>`;
  }

  // ---- Shift ----
  function shiftView() {
    const issues = state.issues.length ? `<section class="card issues"><h2>Perlu ditinjau</h2><ul>${state.issues.map(i => `<li>${esc(i.text)}${i.orderId ? ` <button class="link" data-a="open:${esc(i.orderId)}">Lihat order</button>` : ''}</li>`).join('')}</ul></section>` : '';
    const s = myShift();
    if (!s) {
      const last = [...state.shifts.values()].filter(x => x.deviceId === ctx.device.id && x.closed).at(-1);
      return issues + openShiftForm() + (last ? `<section class="card"><h2>${esc(last.closed.staff ?? last.staff ?? 'Shift terakhir')}, tutup ${hm(last.closed.at)}</h2>${report(last)}${approvals(last)}<div class="acts"><button data-a="printShift:${esc(last.id)}">Cetak laporan</button></div></section>` : '');
    }
    const sum = m => s.payments.filter(p => p.method === m).reduce((a, p) => a + p.amount, 0);
    return `${issues}<section class="card"><h2>${esc(s.staff ?? 'Shift')}, sejak ${hm(s.openedAt)}</h2><p class="big">${rp(s.payments.reduce((a, p) => a + p.amount, 0))}</p><dl>${Object.keys(METHODS).map(m => `<dt>${METHODS[m]}</dt><dd>${rp(sum(m))}</dd>`).join('')}</dl>${s.moves.length ? `<h2>Kas masuk dan keluar</h2><dl>${s.moves.map(m => `<dt>${esc(m.reason)}</dt><dd>${m.kind === 'keluar' ? '−' : '+'}${rp(m.amount)}</dd>`).join('')}</dl>` : ''}<div class="acts"><button data-a="cash:masuk">Kas masuk</button><button data-a="cash:keluar">Kas keluar</button></div>${approvals(s)}</section>
      <form class="card" data-f="closeShift"><h2>Tutup shift</h2>${[...state.orders.values()].some(o => o.due > 0) ? `<p class="alert">Masih ada ${[...state.orders.values()].filter(o => o.due > 0).length} order belum lunas.</p>` : ''}<p>Isi hasil hitung sebenarnya. Selisih tampil setelah shift ditutup.</p><label for="h-cash">Uang tunai di laci</label><input id="h-cash" name="cash" inputmode="numeric" required data-money>${state.terminals.map(t => `<label for="h-${t.id}">Total settlement ${esc(t.name)}</label><input id="h-${t.id}" name="${t.id}" inputmode="numeric" required data-money>`).join('')}<label for="h-qris">Total masuk QRIS statis</label><input id="h-qris" name="qris" inputmode="numeric" required data-money><button class="go">Tutup shift</button></form>`;
  }
  const approvals = s => { const as = shiftApprovals(s, state); return as.length ? `<h2 class="sub">Persetujuan supervisor</h2><ul class="lines">${as.map(e => `<li><div class="name"><b>${APPROVAL_LABEL[e.type] ?? esc(e.type)}${e.payload.kind ? ' ' + esc(e.payload.kind) : ''}</b><span>${hm(e.time)}, ${esc(e.payload.approvedBy)}: ${esc(e.payload.reason)}</span></div>${e.payload.amount ? `<span class="num">${rp(e.payload.amount)}</span>` : ''}</li>`).join('')}</ul>` : ''; };
  const report = s => `<div class="scroll"><table><thead><tr><th>Metode<th>Sistem<th>Hitung<th>Selisih</tr></thead>${shiftReport(s, state).map(r => `<tr><td>${esc(r.name)}<td>${rp(r.expected)}<td>${rp(r.counted ?? 0)}<td class="${r.variance ? 'neg' : ''}">${r.variance ? (r.variance > 0 ? '+' : '−') + rp(Math.abs(r.variance)) : 'Cocok'}</tr>`).join('')}</table></div>`;

  // ---- Dialog ----
  const dialogs = {
    merge: () => { const o = order(), os = [...state.orders.values()].filter(x => x.id !== o.id && x.due > 0); return `<h2>Gabungkan ${o.table ? 'Meja ' + esc(o.table) : esc(o.number)} ke</h2>${os.map(x => `<button class="ord" data-a="mergeTo:${esc(x.id)}"><b>${x.table ? 'Meja ' + esc(x.table) : 'Bawa pulang'}</b><span>${esc(x.number)}</span><b class="num">${rp(x.due)}</b></button>`).join('') || '<p class="empty">Tidak ada bill lain yang belum lunas.</p>'}<button data-a="close">Kembali</button>`; },
    split: () => {
      const o = order(), sel = ui.dialog.sel, items = Object.entries(sel).filter(([, q]) => q).map(([id, qty]) => ({ id, qty }));
      return `<h2>Bayar per item</h2><ul class="lines">${o.lines.filter(l => l.status !== 'void' && l.qty > l.paidQty).map(l => `<li><div class="name"><b>${esc(l.name)}</b><span>${rp(l.price)}, sisa ${l.qty - l.paidQty}</span></div><div class="qty"><button data-a="pickItem:-1:${esc(l.id)}" aria-label="Kurangi ${esc(l.name)}">−</button><b>${sel[l.id] ?? 0}</b><button data-a="pickItem:1:${esc(l.id)}" aria-label="Tambah ${esc(l.name)}">+</button></div></li>`).join('')}</ul><p class="big">${rp(items.length ? portion(o, items) : 0)}</p><p class="hint">Sudah termasuk diskon dan pajak.</p><div class="acts"><button data-a="pay">Kembali</button><button class="go" data-a="payPart" ${items.length ? '' : 'disabled'}>Bayar bagian ini</button></div>`;
    },
    item: () => { const m = ui.dialog.item; return `<form data-f="item"><h2>${m.id ? 'Ubah menu' : 'Tambah menu'}</h2><label for="i-n">Nama</label><input id="i-n" name="name" maxlength="60" value="${esc(m.name)}" autocomplete="off" required><label for="i-p">Harga</label><input id="i-p" name="price" inputmode="numeric" value="${m.price != null ? rp(m.price).slice(2) : ''}" data-money required><label for="i-c">Kategori</label><input id="i-c" name="cat" maxlength="30" value="${esc(m.cat)}" list="cats" autocomplete="off" required><datalist id="cats">${[...new Set(state.menu.map(x => x.cat))].map(c => `<option value="${esc(c)}">`).join('')}</datalist><label for="i-s">Disiapkan di</label><select id="i-s" name="station">${STATIONS.map(s => `<option ${s === m.station ? 'selected' : ''}>${s}</option>`).join('')}</select><label class="check"><input type="checkbox" id="i-a" name="active" ${m.active === false ? '' : 'checked'}> Tampil di kasir</label><p class="hint">Hilangkan centang bila habis atau tidak dijual lagi.</p><div class="acts"><button type="button" data-a="close">Kembali</button><button class="go">Simpan</button></div></form>`; },
    bulk: () => `<form data-f="bulk"><h2>Ganti seluruh menu</h2><p>Satu baris per menu: nama; harga; kategori; Dapur atau Bar. Daftar lama diganti seluruhnya. Order lama tidak berubah.</p><label for="bk">Daftar menu</label><textarea id="bk" name="text" rows="10" required placeholder="Es kopi susu; 22.000; Kopi; Bar">${esc(state.menu.map(m => `${m.name}; ${rp(m.price).slice(2)}; ${m.cat}; ${m.station}`).join('\n'))}</textarea><div class="acts"><button type="button" data-a="close">Kembali</button><button class="go">Ganti menu</button></div></form>`,
    table: () => `<h2>${ui.dialog.move ? 'Pindah ke meja' : 'Pilih meja'}</h2><div class="grid">${state.tables.map(t => { const o = state.openByTable.get(t)?.[0]; return `<button data-a="${ui.dialog.move ? 'moveTo' : 'setTable'}:${esc(t)}" class="${o ? 'used' : ''}"><b>${esc(t)}</b><span>${o ? rp(o.due) : 'Kosong'}</span></button>`; }).join('')}</div><button data-a="${ui.dialog.move ? 'moveTo' : 'setTable'}:">Bawa pulang</button>`,
    note: () => `<form data-f="note"><h2>${esc(ui.cart[ui.dialog.i]?.name)}</h2><label for="nt">Catatan untuk dapur</label><input id="nt" name="note" maxlength="100" value="${esc(ui.cart[ui.dialog.i]?.note)}" autocomplete="off" placeholder="Contoh: tidak pedas"><button class="go">Simpan</button></form>`,
    net: () => { const p = sync.remote.printers ?? {}; const rej = sync.rejected(); return `<h2>Status koneksi</h2><dl><dt>Server toko</dt><dd>${sync.link}</dd><dt>Internet</dt><dd>${sync.link !== 'online' || sync.remote.internet == null ? 'belum diketahui' : sync.remote.internet ? 'terhubung' : 'terputus'}</dd><dt>Belum terkirim dari sini</dt><dd>${sync.pending().length}</dd><dt>Menunggu cloud</dt><dd>${sync.remote.cloudPending ?? '-'}</dd><dt>Tersimpan di perangkat</dt><dd>${sync.events.size}</dd></dl>${Object.entries(p).map(([k, v]) => `<p class="alert">Printer ${esc(k)}: ${v.antre} menunggu. ${esc(v.error)}</p>`).join('')}${rej.length ? `<p class="alert">${rej.length} data ditolak server: ${esc(rej[0].rejected)}</p>` : ''}${Math.abs(sync.remote.skew ?? 0) > 120000 ? '<p class="alert">Jam perangkat ini berbeda lebih dari 2 menit dari server toko. Perbaiki di pengaturan perangkat.</p>' : ''}${db.persistent ? '' : '<p class="alert">Penyimpanan browser tidak tersedia. Data hilang bila aplikasi ditutup.</p>'}${ctx.warn ? `<p class="alert">${esc(ctx.warn)}</p>` : ''}<div class="acts"><button data-a="retry">Coba sambungkan</button><button data-a="close">Tutup</button></div>`; },
    pair: () => `<form data-f="pair"><h2>Pasang ulang perangkat</h2><p>Lihat kode 6 angka di layar server toko. Data di perangkat ini tetap ada dan akan dikirim.</p><label for="kd">Kode</label><input id="kd" name="code" inputmode="numeric" maxlength="6" autocomplete="off" required><button class="go">Pasang</button></form>`,
    approve: () => `<form data-f="approve"><h2>${esc(ui.dialog.title)}</h2>${ui.dialog.fields?.() ?? ''}<label for="why">Alasan</label><input id="why" name="reason" maxlength="100" autocomplete="off" required><p class="hint">Masukkan PIN supervisor.</p>${pinField}<div class="acts"><button type="button" data-a="close">Kembali</button><button class="go">Setujui</button></div></form>`,
    done: () => { const o = order(), p = ui.dialog.pay; return `<h2>${o.due > 0 ? 'Pembayaran sebagian' : 'Lunas'}</h2><p class="big">${p.received > p.amount ? 'Kembali ' + rp(p.received - p.amount) : rp(p.amount)}</p><p>${esc(o.number)}, ${METHODS[p.method]}${o.due > 0 ? `. Sisa ${rp(o.due)}` : ''}</p>${ui.dialog.print ? `<p class="${ui.dialog.print.bad ? 'alert' : 'hint'}">${esc(ui.dialog.print.text)}</p>` : ''}<div class="acts">${o.due > 0 ? '<button class="go" data-a="pay">Bayar sisanya</button>' : ''}<button data-a="show">Lihat struk</button><button class="${o.due > 0 ? '' : 'go'}" data-a="fresh">Order baru</button></div>`; },
    receipt: () => `<h2>Struk</h2><pre class="paper">${ui.dialog.doc.map(l => `<span class="${l.align ?? ''} ${l.bold ? 'b' : ''}">${esc(l.t) || ' '}</span>`).join('')}</pre><div class="acts">${ctx.canPrint ? '<button data-a="airprint">Cetak dari perangkat</button>' : ''}<button data-a="print">Kirim ke printer</button><button data-a="close">Tutup</button></div>`,
    pay: () => {
      const o = order(), d = ui.dialog, m = d.method;
      const due = d.items ? portion(o, d.items) : o.due;
      if (m === 'edc' && !state.terminals.length) return '<h2>Belum ada mesin EDC</h2><p>Tambahkan di Atur, atau pakai metode lain.</p><button data-a="method:tunai">Kembali</button>';
      const quick = [...new Set([due, ...[10000, 50000, 100000].map(k => Math.ceil(due / k) * k)])].slice(0, 4);
      return `<form data-f="pay"><h2>${d.items ? 'Bayar bagian' : 'Bayar'} ${esc(o.number)}</h2><p class="big">${rp(due)}</p>${!d.items && o.lines.reduce((a, l) => a + (l.status === 'void' ? 0 : l.qty - l.paidQty), 0) > 1 ? '<button type="button" data-a="split">Bayar per item</button>' : ''}<div class="tabs">${Object.entries(METHODS).map(([k, v]) => `<button type="button" data-a="method:${k}" aria-pressed="${m === k}">${v}</button>`).join('')}</div>
      ${m === 'tunai' ? `<label for="amt">Uang diterima</label><input id="amt" name="amount" inputmode="numeric" value="${rp(o.due).slice(2)}" data-money required><div class="quick">${quick.map(q => `<button type="button" data-a="fill:${q}">${q === due ? 'Uang pas' : rp(q)}</button>`).join('')}</div>`
        : m === 'edc' ? `<label for="amt">Nominal di mesin EDC</label><input id="amt" name="amount" inputmode="numeric" value="${rp(o.due).slice(2)}" data-money required><label for="term">Mesin</label><select id="term" name="terminal">${state.terminals.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select><label for="ref">Kode approval</label><input id="ref" name="ref" maxlength="40" autocomplete="off" autocapitalize="characters" required><p class="hint">Ada di struk EDC. Jangan menulis nomor kartu.</p>`
        : `<label for="amt">Nominal yang masuk</label><input id="amt" name="amount" inputmode="numeric" value="${rp(o.due).slice(2)}" data-money required><label for="ref">Nomor referensi, bila ada</label><input id="ref" name="ref" maxlength="40" autocomplete="off"><label class="check"><input type="checkbox" id="seen" required> Dana terlihat masuk di soundbox atau aplikasi merchant</label><p class="hint">Tangkapan layar pelanggan bukan bukti bayar.</p>`}
      <button class="go">Simpan pembayaran</button></form>`;
    },
  };

  // ---- Aksi ----
  async function send() {
    if (!ui.cart.length) return;
    const ex = ui.table && state.openByTable.get(ui.table)?.[0], id = ex?.id ?? newId();
    const lines = ui.cart.map(({ menu, ...c }) => ({ ...c, menuId: menu, id: newId() }));
    await sync.commit(seq => [...(ex ? [] : [{ type: 'order.open', entityId: id, payload: { number: `${ctx.device.code}-${String(seq).padStart(4, '0')}`, table: ui.table, taxPct: state.store.taxPct } }]), { type: 'kitchen.send', entityId: id, payload: { lines } }]);
    ui.cart = []; ui.table = null; ui.orderId = id; ui.sheet = false; saveUi();
  }
  /** Mengirim struk ke server toko. ID tetap sama sampai server menerimanya, jadi ulangan tidak mencetak ganda. */
  async function print(drawer) {
    const o = order();
    try {
      await ctx.api('print', { id: `struk-${o.id}-${ctx.device.id}-${o.prints}-${o.payments.length}`, printer: 'struk', title: `Struk ${o.number}`, doc: receiptDoc(o, { copy: o.prints, store: state.store }), drawer });
      await sync.commit([{ type: 'receipt.print', entityId: o.id, payload: {} }]);
      return { text: 'Struk dikirim ke printer.' };
    } catch { return { bad: true, text: 'Server toko tidak terjangkau, struk belum tercetak. Pembayaran sudah tersimpan.' }; }
  }
  /** Mengembalikan karyawan pemilik PIN. Lima kali salah mengunci 60 detik. */
  async function checkPin(pin, who) {
    if (Date.now() < lockedUntil) throw new Error('Terlalu banyak PIN salah. Tunggu 1 menit.');
    for (const s of who) if (await pinHash(String(pin), s.salt) === s.hash) { wrong = 0; return s; }
    if (++wrong >= 5) { wrong = 0; lockedUntil = Date.now() + 60000; }
    throw new Error('PIN salah.');
  }
  const ask = (title, then, fields) => { ui.dialog = { type: 'approve', title, then, fields }; };
  const amountField = (label, v) => `<label for="amt">${label}</label><input id="amt" name="amount" inputmode="numeric" value="${v ? rp(v).slice(2) : ''}" data-money required>`;
  const stock = stockUi({ ui, esc, money, ask, toast, sync, root, pinField, saveUi, state: () => state, unlocked: () => unlocked });
  Object.assign(dialogs, stock.dialogs);
  const needShift = () => { if (myShift()) return true; toast('Buka shift dulu.', true); return false; };
  const A = {
    view: v => { ui.view = v; if (v !== 'atur' && v !== 'stok') unlocked = null; ui.sheet = false; saveUi(); }, cat: c => { ui.cat = c; }, station: s => { ui.station = s; saveUi(); },
    add: id => { const m = state.menu.find(x => x.id === id), c = ui.cart.find(x => x.menu === id && !x.note); if (c) c.qty++; else ui.cart.push({ menu: id, name: m.name, price: m.price, station: m.station, qty: 1, note: '' }); saveUi(); },
    inc: i => { ui.cart[i].qty++; saveUi(); }, dec: i => { if (--ui.cart[i].qty < 1) ui.cart.splice(i, 1); if (!ui.cart.length) ui.sheet = false; saveUi(); },
    note: i => { ui.dialog = { type: 'note', i: +i }; }, table: () => { ui.dialog = { type: 'table' }; }, setTable: t => { ui.table = t || null; ui.dialog = null; saveUi(); },
    sheet: () => { ui.sheet = !ui.sheet; }, close: () => { ui.dialog = null; },
    send: async () => { await send(); toast('Pesanan dikirim ke dapur.'); },
    sendPay: async () => { if (!needShift()) return; await send(); ui.dialog = { type: 'pay', method: 'tunai' }; },
    open: id => { ui.orderId = id; ui.view = 'order'; ui.sheet = true; saveUi(); }, closeOrder: () => { ui.orderId = null; ui.sheet = false; },
    pay: () => { if (needShift() && order()?.due > 0) ui.dialog = { type: 'pay', method: 'tunai' }; }, method: m => { ui.dialog.method = m; },
    move: () => { ui.dialog = { type: 'table', move: true }; },
    moveTo: async t => { const o = order(); if ((t || null) !== o.table) await sync.commit([{ type: 'order.move', entityId: o.id, payload: { table: t || null } }]); ui.dialog = null; toast('Meja dipindah.'); },
    merge: () => { ui.dialog = { type: 'merge' }; },
    mergeTo: async id => { const o = order(), to = state.orders.get(id); if (!to || o.taxPct !== to.taxPct) throw new Error('Bill dengan pajak berbeda tidak bisa digabung.'); await sync.commit([{ type: 'order.merge', entityId: o.id, payload: { into: id } }]); ui.orderId = id; ui.dialog = null; saveUi(); toast('Bill digabung.'); },
    split: () => { ui.dialog = { type: 'split', sel: {} }; },
    pickItem: a => { const [d, ...r] = a.split(':'), id = r.join(':'), l = order().lines.find(x => x.id === id), s = ui.dialog.sel; s[id] = Math.max(0, Math.min(l.qty - l.paidQty, (s[id] ?? 0) + Number(d))); },
    payPart: () => { ui.dialog = { type: 'pay', method: 'tunai', items: Object.entries(ui.dialog.sel).filter(([, q]) => q).map(([id, qty]) => ({ id, qty })) }; },
    item: id => { ui.dialog = { type: 'item', item: state.menu.find(m => m.id === id) ?? { name: '', cat: state.menu[0]?.cat ?? '', station: 'Dapur' } }; },
    bulk: () => { ui.dialog = { type: 'bulk' }; }, lock: () => { unlocked = null; },
    printShift: async id => { const s = state.shifts.get(id); try { await ctx.api('print', { id: 'shift-' + newId(), printer: 'struk', title: 'Laporan shift', doc: shiftDoc(s, state) }); toast('Laporan dikirim ke printer.'); } catch { throw new Error('Server toko tidak terjangkau, laporan belum tercetak.'); } },
    fill: v => { root.querySelector('#amt').value = rp(v).slice(2); },
    fresh: () => { ui.dialog = null; ui.orderId = null; ui.sheet = false; ui.view = 'jual'; saveUi(); },
    show: () => { ui.dialog = { type: 'receipt', doc: receiptDoc(order(), { store: state.store, copy: Math.max(0, order().prints - 1) }) }; },
    print: async () => { const r = await print(false); toast(r.text, r.bad); if (r.bad) A.show(); },
    airprint: () => window.print(),
    void: async id => {
      const o = order(), l = o.lines.find(x => x.id === id);
      if (!free(o, l)) return ask(`Batalkan ${l.qty} × ${l.name}`, async ok => { await sync.commit([{ type: 'line.void', entityId: o.id, payload: { lineId: id, ...ok } }]); });
      if (ui.sure !== id) { ui.sure = id; toast('Ketuk Batalkan sekali lagi untuk membatalkan item.'); return; } ui.sure = null; await sync.commit([{ type: 'line.void', entityId: ui.orderId, payload: { lineId: id } }]);
    },
    discount: () => { const o = order(); ask(`Diskon ${o.number}`, async (ok, f) => { const amount = money(f.get('amount')); if (amount > order().subtotal) throw new Error('Diskon melebihi subtotal.'); await sync.commit([{ type: 'order.discount', entityId: o.id, payload: { amount, ...ok } }]); }, () => amountField('Potongan harga', o.discount)); },
    refund: () => {
      if (!needShift()) return;
      const o = order(), over = -o.due, last = o.payments.filter(p => !p.refund).at(-1);
      ask(`Kembalikan ${rp(over)}`, async (ok, f) => {
        const now = -order().due, method = f.get('method'), sh = myShift(); if (now <= 0 || !sh) throw new Error('Tidak ada uang yang perlu dikembalikan.');
        await sync.commit([{ type: 'order.refund', entityId: o.id, payload: { method, amount: now, shiftId: sh.id, ...(method === 'edc' && { terminal: last.terminal ?? state.terminals[0]?.id }), ...ok } }]);
        toast('Pengembalian dicatat.');
      }, () => `<label for="rm">Dikembalikan lewat</label><select id="rm" name="method">${Object.entries(METHODS).filter(([k]) => k !== 'edc' || last?.method === 'edc').map(([k, v]) => `<option value="${k}" ${k === last?.method ? 'selected' : ''}>${v}</option>`).join('')}</select><p class="hint">Untuk EDC dan QRIS, lakukan pengembalian di mesin atau aplikasi merchant dulu.</p>`);
    },
    cash: kind => { const sh = myShift(); if (sh) ask(kind === 'masuk' ? 'Kas masuk' : 'Kas keluar', async (ok, f) => { const amount = money(f.get('amount')); if (!amount) throw new Error('Isi nominal lebih dulu.'); await sync.commit([{ type: 'cash.move', entityId: sh.id, payload: { kind, amount, ...ok } }]); }, () => amountField('Nominal')); },
    step: async id => { const t = state.tickets.find(x => x.lines.some(l => l.id === id)), l = t.lines.find(x => x.id === id); await sync.commit([{ type: 'line.status', entityId: t.orderId, payload: { lineId: id, status: STATUS[STATUS.indexOf(l.status) + 1] } }]); },
    net: () => { ui.dialog = { type: sync.unpaired ? 'pair' : 'net' }; }, retry: () => { sync.kick(); ui.dialog = null; },
  };
    const F = {
    unlock: async f => { unlocked = (await checkPin(f.get('pin'), sync.staff.filter(s => s.role === 'supervisor'))).name; },
    item: async f => { const name = String(f.get('name')).trim(), cat = String(f.get('cat')).trim(); if (!name || !cat) throw new Error('Isi nama dan kategori.'); await sync.commit([{ type: 'item.save', entityId: 'menu', payload: { id: ui.dialog.item.id ?? newId(), name, cat, price: money(f.get('price')), station: f.get('station'), active: f.has('active'), approvedBy: unlocked } }]); ui.dialog = null; toast('Menu disimpan.'); },
    bulk: async f => { const { items, errors } = parseMenu(f.get('text'));
      // Menu bernama sama mempertahankan ID, supaya resepnya tidak lepas.
      const ids = new Map(state.menu.map(m => [m.name.toLowerCase(), m.id])); for (const m of items) { const id = ids.get(m.name.toLowerCase()); if (id) { m.id = id; ids.delete(m.name.toLowerCase()); } } if (errors.length) throw new Error(errors.slice(0, 3).join('. ')); if (!items.length) throw new Error('Daftar menu kosong.'); await sync.commit([{ type: 'menu.replace', entityId: 'menu', payload: { items, approvedBy: unlocked } }]); ui.dialog = null; toast(`${items.length} menu disimpan.`); },
    settings: async f => {
      const list = k => [...new Set(String(f.get(k)).split(/[\n,]/).map(x => x.trim()).filter(Boolean))], name = String(f.get('name')).trim(), taxPct = Number(String(f.get('tax')).replace(',', '.')), tables = list('tables');
      if (!name) throw new Error('Isi nama toko.'); if (!(taxPct >= 0 && taxPct <= 100)) throw new Error('Pajak harus 0 sampai 100.'); if (tables.length > 200 || tables.some(t => t.length > 20)) throw new Error('Maksimal 200 meja, nama paling panjang 20 huruf.');
      const terminals = list('terminals').map(n => state.terminals.find(t => t.name === n) ?? { id: 'EDC-' + newId().slice(0, 8), name: n }); if (terminals.length > 20 || terminals.some(t => t.name.length > 40)) throw new Error('Maksimal 20 mesin EDC, nama paling panjang 40 huruf.');
      await sync.commit([{ type: 'settings.save', entityId: 'settings', payload: { name, address: String(f.get('address')).trim(), taxPct, tables, terminals, approvedBy: unlocked } }]); toast('Pengaturan disimpan.');
    },
    approve: async f => { const d = ui.dialog, reason = String(f.get('reason')).trim(); if (!reason) throw new Error('Isi alasan.'); const s = await checkPin(f.get('pin'), sync.staff.filter(s => s.role === 'supervisor')); await d.then({ approvedBy: s.name, reason }, f); if (ui.dialog === d) ui.dialog = null; },
    openShift: async f => { const s = await checkPin(f.get('pin'), sync.staff.filter(s => s.id === f.get('staff'))); if (!myShift()) await sync.commit([{ type: 'shift.open', entityId: newId(), payload: { cash: money(f.get('cash')), staff: s.name } }]); },
    closeShift: async f => { await sync.commit([{ type: 'shift.close', entityId: myShift().id, payload: { cash: money(f.get('cash')), terminals: Object.fromEntries([...state.terminals.map(t => t.id), 'qris'].map(k => [k, money(f.get(k))])) } }]); toast('Shift ditutup.'); },
    note: f => { ui.cart[ui.dialog.i].note = String(f.get('note')).trim(); ui.dialog = null; saveUi(); },
    pair: async f => { await ctx.pair(f.get('code')); ui.dialog = null; sync.kick(); toast('Perangkat terpasang.'); },
    pay: async f => {
      const o = order(), method = ui.dialog.method, value = money(f.get('amount')), sh = myShift();
      if (!sh || o.due <= 0) throw new Error('Order sudah lunas atau shift sudah ditutup.');
      const { items } = ui.dialog, due = items ? portion(o, items) : o.due;
      if (!value) throw new Error('Isi nominal lebih dulu.');
      if (items && (method === 'tunai' ? value < due : value !== due)) throw new Error(`Bagian ini harus dibayar ${rp(due)}.`);
      if (method === 'edc' && value > due) throw new Error(`Nominal EDC melebihi sisa ${rp(due)}. Batalkan di mesin EDC, lalu ulangi.`);
      const p = { method, shiftId: sh.id, amount: method === 'tunai' ? Math.min(value, due) : value, ...(items && { items }) };
      if (method === 'tunai') p.received = value; else { p.ref = String(f.get('ref') ?? '').trim(); if (method === 'edc') { p.terminal = f.get('terminal'); if (!p.ref) throw new Error('Isi kode approval dari struk EDC.'); } else if (!p.ref) delete p.ref; }
      await sync.commit([{ type: 'order.pay', entityId: o.id, payload: p }]);
      state = fold(sync.list()); ui.dialog = { type: 'done', pay: p }; const dlg = ui.dialog;
      // Pembayaran sudah tersimpan. Cetak berjalan terpisah supaya kasir tidak menunggu printer.
      print(method === 'tunai').then(r => { dlg.print = r; render(); });
    },
  };
  Object.assign(A, stock.A); Object.assign(F, stock.F);
  async function act(fn, ...args) {
    if (busy) return; busy = true;
    try { await fn(...args); } catch (e) { toast(e.message || 'Gagal menyimpan. Coba lagi.', true); }
    finally { busy = false; dirty = true; render(); }
  }
  root.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || b.disabled) return; const [a, ...r] = b.dataset.a.split(':'); act(A[a], r.join(':')); });
  root.addEventListener('submit', e => { e.preventDefault(); act(F[e.target.dataset.f], new FormData(e.target)); });
  root.addEventListener('input', e => { if ('money' in e.target.dataset) { const n = String(e.target.value).replace(/\D/g, '').slice(0, 11); e.target.value = n ? rp(Number(n)).slice(2) : ''; } });
  root.addEventListener('pointerdown', () => { pressed = true; });
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, () => { if (pressed) setTimeout(() => { pressed = false; render(); }, 0); });
  root.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.dialog) { ui.dialog = null; render(); } });
  setInterval(render, 20000);
  render();
  return { render, toast };
}
