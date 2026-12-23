// Tampilan stok, resep, dan laporan laba kotor.
import { rp, newId } from './core.js';
import { LOCS, MOVE_LABEL, SELL_FROM, UNITS, fmtQty, parseIngredients, parseQty, profit, stockState } from './stock.js';

/** h berisi alat dari app.js: ui, esc, money, ask, toast, sync, root, state(), unlocked(), pinField, saveUi. */
export function stockUi(h) {
  const { ui, esc, toast, sync } = h, st = () => stockState(h.state());
  const when = t => new Date(t).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const active = () => st().items.filter(i => i.active);
  const back = go => `<div class="acts"><button type="button" data-a="close">Kembali</button><button class="go">${go}</button></div>`;
  const locks = html => h.unlocked() ? html() : `<form class="card narrow" data-f="unlock"><h2>Khusus supervisor</h2><p>Resep, harga bahan, dan laba hanya terlihat dengan PIN supervisor.</p>${h.pinField}<button class="go">Buka</button></form>`;
  const TABS = { stok: 'Stok', resep: 'Resep', laba: 'Laba', riwayat: 'Riwayat' };

  function view() {
    const tab = TABS[ui.stab] ? ui.stab : 'stok';
    return `<div class="tabs">${Object.entries(TABS).map(([k, v]) => `<button data-a="stab:${k}" aria-pressed="${tab === k}">${v}</button>`).join('')}</div>${{ stok: stockView, resep: () => locks(recipeView), laba: () => locks(profitView), riwayat: historyView }[tab]()}`;
  }
  function stockView() {
    const items = active(), low = items.filter(i => i.low);
    if (!items.length) return `<section class="card"><h2>Belum ada bahan</h2><p>Masukkan bahan baku dulu, lalu catat stok awal lewat Barang masuk. Setelah itu isi resep supaya stok terpotong saat berjualan.</p><div class="acts"><button class="go" data-a="ing:">Tambah bahan</button><button data-a="ingBulk">Tempel daftar bahan</button></div></section>`;
    const row = i => `<button class="stk ${i.low ? 'low' : ''}" data-a="card:${esc(i.id)}"><b>${esc(i.name)}</b><span class="num">${fmtQty(i.qty.Gudang, i.unit)}</span><span class="num">${fmtQty(i.qty.Dapur, i.unit)}</span>${i.low ? `<em>${i.qty.Dapur < 0 || i.qty.Gudang < 0 ? 'Minus. Catat barang masuk, pindah lokasi, atau opname.' : `Di bawah minimum ${fmtQty(i.min, i.unit)}`}</em>` : ''}</button>`;
    return `<div class="acts wide"><button class="go" data-a="doc:receive">Barang masuk</button><button data-a="doc:transfer">Pindah lokasi</button><button data-a="doc:waste">Rusak</button><button data-a="count">Opname</button></div>
      <div class="stk headr"><b>Bahan</b><span>Gudang</span><span>Dapur</span></div>${[...low, ...items.filter(i => !i.low)].map(row).join('')}
      <div class="acts wide"><button data-a="ing:">Tambah bahan</button><button data-a="ingBulk">Tempel daftar bahan</button></div>`;
  }
  function recipeView() {
    const s = st(), menu = h.state().menu.filter(m => m.active);
    return `<p class="hint">Resep baru berlaku untuk penjualan sesudahnya. Penjualan lama memakai resep lama.</p>${menu.map(m => { const r = s.recipes.get(m.id), c = s.recipeCost(m.id); return `<button class="ord" data-a="recipe:${esc(m.id)}"><b>${esc(m.name)}</b><span>${r?.length ? `HPP ${rp(c)}, laba kotor ${m.price ? Math.round((1 - c / m.price) * 100) : 0}%` : 'Belum ada resep'}</span><b class="num">${rp(m.price)}</b></button>`; }).join('')}`;
  }
  const DAYS = { 1: 'Hari ini', 7: '7 hari', 30: '30 hari' };
  function profitView() {
    const d = DAYS[ui.days] ? Number(ui.days) : 1, a = new Date(); a.setHours(0, 0, 0, 0); a.setDate(a.getDate() - d + 1);
    const p = profit(h.state(), a.getTime()), net = p.sales - p.cogs - p.loss + p.variance;
    const list = (title, xs, f) => xs.length ? `<h2 class="sub">${title}</h2><ul class="lines">${xs.slice(-20).reverse().map(f).join('')}</ul>` : '';
    return `<div class="tabs">${Object.entries(DAYS).map(([k, v]) => `<button data-a="days:${k}" aria-pressed="${d === Number(k)}">${v}</button>`).join('')}</div>
      ${p.incomplete ? '<p class="alert">Laba di bawah terlalu tinggi, karena ada menu tanpa resep atau bahan tanpa harga beli. Menu itu bertanda *.</p>' : ''}
      <section class="card"><h2>Laba kotor</h2><p class="big">${rp(net)}</p><dl><dt>Penjualan setelah diskon, sebelum pajak</dt><dd>${rp(p.sales)}</dd><dt>HPP bahan</dt><dd>${rp(-p.cogs)}</dd><dt>Bahan terbuang</dt><dd>${rp(-p.loss)}</dd><dt>Selisih opname</dt><dd>${rp(p.variance)}</dd></dl><p class="hint">Belum dikurangi gaji, sewa, dan biaya lain. Belanja bahan pada periode ini ${rp(p.bought)}.</p></section>
      <section class="card">${p.rows.length ? `<div class="scroll"><table><thead><tr><th>Menu<th>Terjual<th>HPP<th>Laba</tr></thead>${p.rows.map(r => `<tr><td>${esc(r.name)}${r.noRecipe || r.noCost ? ' *' : ''}<td>${r.qty}<td>${rp(r.cogs)}<td>${rp(r.sales - r.cogs)}</tr>`).join('')}</table></div>` : '<p class="empty">Belum ada penjualan pada periode ini.</p>'}${list('Bahan terbuang', p.losses, x => `<li><div class="name"><b>${esc(x.name)}</b><span>${when(x.time)}, ${esc(x.reason)}</span></div><span class="num">${rp(x.value)}</span></li>`)}${list('Selisih opname', p.variances, x => `<li><div class="name"><b>${esc(x.name)}</b><span>${when(x.time)}, ${x.loc}, ${x.q > 0 ? '+' : ''}${fmtQty(x.q, x.unit)}</span></div><span class="num">${rp(x.value)}</span></li>`)}</section>`;
  }
  function historyView() {
    const s = st(), docs = s.docs.slice(0, 50);
    return docs.map(d => `<div class="card doc ${d.cancelled ? 'void' : ''}"><div class="head"><b>${MOVE_LABEL[d.type]}${d.payload.supplier ? ', ' + esc(d.payload.supplier) : ''}</b>${d.cancelled ? `<span>Dibatalkan, ${esc(d.cancelled.reason)}</span>` : `<button class="link" data-a="cancelDoc:${esc(d.id)}">Batalkan</button>`}</div><p class="hint">${when(d.time)}, ${d.payload.loc ? esc(d.payload.loc) : `${esc(d.payload.from)} ke ${esc(d.payload.to)}`}${d.payload.approvedBy ? `, ${esc(d.payload.approvedBy)}` : ''}</p>${d.payload.lines.map(l => { const g = s.byId.get(l.id); return `<div>${esc(g?.name ?? 'Bahan dihapus')}, ${fmtQty(l.qty, g?.unit ?? '')}</div>`; }).join('')}</div>`).join('') || '<p class="empty">Belum ada mutasi stok.</p>';
  }

  // ---- Dialog ----
  const DOC = { receive: ['Barang masuk', 'Simpan barang masuk'], transfer: ['Pindah lokasi', 'Pindahkan'], waste: ['Barang rusak atau terbuang', 'Lanjut ke persetujuan'], recipe: ['Resep', 'Simpan resep'] };
  const per = (i, k) => k === 'receive' && i.buyUnit ? `${i.buyUnit} isi ${fmtQty(i.buyFactor, i.unit)}` : i.unit;
  const rowsHtml = k => ui.dialog.rows.map((r, n) => `<div class="row"><label for="r${n}">Bahan</label><select id="r${n}" data-k="id"><option value="">Pilih bahan</option>${active().map(i => `<option value="${esc(i.id)}" ${i.id === r.id ? 'selected' : ''}>${esc(i.name)} (${esc(per(i, k))})</option>`).join('')}</select><div class="two"><div><label for="q${n}">Jumlah</label><input id="q${n}" data-k="qty" inputmode="decimal" autocomplete="off" value="${esc(r.qty)}"></div>${k === 'receive' ? `<div><label for="c${n}">Total harga beli</label><input id="c${n}" data-k="cost" inputmode="numeric" autocomplete="off" data-money value="${esc(r.cost)}"></div>` : ''}</div></div>`).join('') + '<button type="button" data-a="addRow">Tambah baris</button>';
  const locSelect = (id, name, v, label) => `<label for="${id}">${label}</label><select id="${id}" name="${name}">${LOCS.map(l => `<option ${l === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const dialogs = {
    doc: () => { const k = ui.dialog.kind, [t, go] = DOC[k], hd = ui.dialog.head ?? {}; return `<form data-f="doc"><h2>${t}${k === 'recipe' ? ' ' + esc(ui.dialog.name) : ''}</h2>${k === 'recipe' ? '<p>Bahan untuk satu porsi.</p>' : ''}${k === 'receive' ? `<label for="sp">Pemasok</label><input id="sp" name="supplier" maxlength="60" autocomplete="off" value="${esc(hd.supplier)}" required>${locSelect('lc', 'loc', hd.loc ?? ui.loc ?? 'Gudang', 'Masuk ke')}` : k === 'waste' ? locSelect('lc', 'loc', hd.loc ?? SELL_FROM, 'Lokasi') : k === 'transfer' ? locSelect('lf', 'from', hd.from ?? 'Gudang', 'Dari') + '<p class="hint">Dipindah ke lokasi lainnya.</p>' : ''}${rowsHtml(k)}${back(go)}</form>`; },
    ing: () => { const i = ui.dialog.item; return `<form data-f="ing"><h2>${i.id ? 'Ubah bahan' : 'Tambah bahan'}</h2><label for="g-n">Nama</label><input id="g-n" name="name" maxlength="60" autocomplete="off" value="${esc(i.name)}" required>${i.id ? `<p class="hint">Satuan ${esc(i.unit)}. Satuan tidak bisa diubah, karena resep dan stok lama memakainya.</p>` : `<label for="g-u">Satuan di resep</label><select id="g-u" name="unit"><option value="g">gram</option><option value="ml">mililiter</option><option value="pcs">buah (pcs)</option></select>`}<label for="g-m">Stok minimum, dalam satuan resep</label><input id="g-m" name="min" inputmode="decimal" value="${esc(i.min ?? 0)}" required><label for="g-b">Satuan beli, bila berbeda</label><input id="g-b" name="buyUnit" maxlength="30" autocomplete="off" placeholder="Contoh: karung" value="${esc(i.buyUnit)}"><label for="g-f">Isi per satuan beli, dalam satuan resep</label><input id="g-f" name="buyFactor" inputmode="decimal" placeholder="Contoh: 25.000" value="${i.buyUnit ? esc(i.buyFactor) : ''}"><label class="check"><input type="checkbox" id="g-a" name="active" ${i.active === false ? '' : 'checked'}> Masih dipakai</label>${back('Simpan')}</form>`; },
    ingBulk: () => `<form data-f="ingBulk"><h2>Tempel daftar bahan</h2><p>Satu baris per bahan: nama; satuan (g, ml, pcs); stok minimum; satuan beli; isi. Dua kolom terakhir boleh kosong. Nama yang sudah ada dilewati.</p><label for="ib">Daftar bahan</label><textarea id="ib" name="text" rows="8" required placeholder="Beras; g; 5.000; karung; 25.000\nTelur; pcs; 30"></textarea>${back('Tambahkan')}</form>`,
    count: () => `<form data-f="count"><h2>Opname</h2>${locSelect('cl', 'loc', SELL_FROM, 'Lokasi yang dihitung')}<p class="hint">Isi hasil hitung fisik. Kosongkan bahan yang tidak dihitung. Stok sistem sengaja tidak ditampilkan. Lakukan saat tidak ada penjualan, supaya selisihnya benar.</p>${active().map(i => `<label for="n-${esc(i.id)}">${esc(i.name)} (${esc(i.unit)})</label><input id="n-${esc(i.id)}" name="${esc(i.id)}" inputmode="decimal" autocomplete="off">`).join('')}${back('Lanjut ke persetujuan')}</form>`,
    card: () => { const i = st().byId.get(ui.dialog.id); return `<h2>${esc(i.name)}</h2><dl><dt>Gudang</dt><dd>${fmtQty(i.qty.Gudang, i.unit)}</dd><dt>Dapur</dt><dd>${fmtQty(i.qty.Dapur, i.unit)}</dd>${h.unlocked() ? `<dt>Harga rata-rata</dt><dd>${rp(i.avg * (i.unit === 'pcs' ? 1 : 1000))} per ${{ g: 'kg', ml: 'liter', pcs: 'pcs' }[i.unit]}</dd><dt>Nilai stok</dt><dd>${rp(i.value)}</dd>` : ''}</dl><ul class="lines">${i.moves.slice(-40).reverse().map(m => `<li><div class="name"><b>${MOVE_LABEL[m.kind]}</b><span>${when(m.time)}, ${m.loc}${m.note ? ', ' + esc(m.note) : ''}</span></div><span class="num">${m.q > 0 ? '+' : ''}${fmtQty(m.q, i.unit)}</span></li>`).join('') || '<li class="empty">Belum ada mutasi.</li>'}</ul><div class="acts"><button data-a="ing:${esc(i.id)}">Ubah bahan</button><button data-a="close">Tutup</button></div>`; },
  };

  // ---- Aksi ----
  const read = () => [...h.root.querySelectorAll('.dialog .row')].map(r => Object.fromEntries([...r.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
  const blank = () => ({ id: '', qty: '', cost: '' });
  function lines(k) {
    const out = [];
    for (const r of read()) {
      if (!r.id && !r.qty && !r.cost) continue;
      const g = st().byId.get(r.id), q = parseQty(r.qty);
      if (!g) throw new Error('Pilih bahan di setiap baris.'); if (!(q > 0)) throw new Error(`Jumlah ${g.name} tidak valid.`);
      if (out.some(x => x.id === g.id)) throw new Error(`${g.name} tertulis dua kali. Gabungkan jadi satu baris.`);
      if (k === 'receive' && !r.cost) throw new Error(`Isi harga beli ${g.name}. Tulis 0 bila gratis.`);
      out.push({ id: g.id, qty: Math.round(q * (k === 'receive' && g.buyUnit ? g.buyFactor : 1) * 1000) / 1000, ...(k === 'receive' && { cost: h.money(r.cost) }) });
      if (!(out.at(-1).qty > 0)) throw new Error(`Jumlah ${g.name} terlalu kecil.`);
    }
    if (!out.length && k !== 'recipe') throw new Error('Isi minimal satu bahan.');
    return out;
  }
  /** Perubahan data induk memakai supervisor yang sudah membuka kunci, atau meminta PIN. */
  const master = (title, commit) => { const by = h.unlocked(); if (by) return commit(by); h.ask(title, ok => commit(ok.approvedBy)); };
  const save = async (type, payload, msg) => { await sync.commit([{ type, entityId: 'stok', payload }]); ui.dialog = null; toast(msg); };
  const A = {
    stab: t => { ui.stab = t; h.saveUi(); }, days: d => { ui.days = d; },
    ing: id => { ui.dialog = { type: 'ing', item: st().byId.get(id) ?? { name: '', buyUnit: '' } }; }, ingBulk: () => { ui.dialog = { type: 'ingBulk' }; },
    card: id => { ui.dialog = { type: 'card', id }; }, count: () => { ui.dialog = { type: 'count' }; },
    doc: kind => { ui.dialog = { type: 'doc', kind, rows: [blank()] }; }, addRow: () => { const f = Object.fromEntries(new FormData(h.root.querySelector('.dialog form'))); ui.dialog.head = f; ui.dialog.rows = [...read(), blank()]; },
    recipe: id => { const r = st().recipes.get(id) ?? []; ui.dialog = { type: 'doc', kind: 'recipe', menuId: id, name: h.state().menu.find(m => m.id === id).name, rows: [...r.map(x => ({ id: x.id, qty: String(x.qty).replace('.', ',') })), blank()] }; },
    cancelDoc: id => h.ask('Batalkan mutasi stok', ok => sync.commit([{ type: 'stock.cancel', entityId: 'stok', payload: { target: id, ...ok } }])),
  };
  const F = {
    ing: async f => {
      const old = ui.dialog.item, name = String(f.get('name')).trim(), min = parseQty(f.get('min')), buyUnit = String(f.get('buyUnit')).trim(), buyFactor = buyUnit ? parseQty(f.get('buyFactor')) : 1;
      if (!name) throw new Error('Isi nama bahan.'); if (!(min >= 0)) throw new Error('Stok minimum tidak valid.'); if (!(buyFactor > 0)) throw new Error('Isi per satuan beli tidak valid.');
      if (st().items.some(i => i.id !== old.id && i.name.toLowerCase() === name.toLowerCase())) throw new Error('Nama bahan itu sudah ada.');
      const p = { id: old.id ?? newId(), name, unit: old.unit ?? f.get('unit'), min, buyUnit, buyFactor, active: f.has('active') };
      await master('Simpan bahan', by => save('ingredient.save', { ...p, approvedBy: by }, 'Bahan disimpan.'));
    },
    ingBulk: async f => {
      const { items, errors } = parseIngredients(f.get('text'), newId); if (errors.length) throw new Error(errors.slice(0, 3).join('. '));
      const seen = new Set(st().items.map(i => i.name.toLowerCase())), add = items.filter(i => !seen.has(i.name.toLowerCase()) && seen.add(i.name.toLowerCase())); if (!add.length) throw new Error('Tidak ada bahan baru.');
      await master(`Tambah ${add.length} bahan`, async by => { await sync.commit(add.map(i => ({ type: 'ingredient.save', entityId: 'stok', payload: { ...i, approvedBy: by } }))); ui.dialog = null; toast(`${add.length} bahan ditambahkan.`); });
    },
    doc: async f => {
      const k = ui.dialog.kind, ls = lines(k), { menuId } = ui.dialog;
      if (k === 'recipe') return master('Simpan resep', by => save('recipe.save', { menuId, lines: ls, approvedBy: by }, 'Resep disimpan.'));
      if (k === 'receive') { ui.loc = f.get('loc'); const supplier = String(f.get('supplier')).trim(); if (!supplier) throw new Error('Isi pemasok.'); return save('stock.receive', { loc: ui.loc, supplier, lines: ls }, 'Barang masuk dicatat.'); }
      if (k === 'transfer') { const from = f.get('from'); return save('stock.transfer', { from, to: LOCS.find(l => l !== from), lines: ls }, 'Stok dipindah.'); }
      const loc = f.get('loc'); h.ask('Catat barang rusak', ok => save('stock.waste', { loc, lines: ls, ...ok }, 'Barang rusak dicatat.'));
    },
    count: async f => {
      const loc = f.get('loc'), ls = active().filter(i => String(f.get(i.id)).trim()).map(i => { const qty = parseQty(f.get(i.id)); if (!(qty >= 0)) throw new Error(`Hasil hitung ${i.name} tidak valid.`); return { id: i.id, qty }; });
      if (!ls.length) throw new Error('Isi minimal satu bahan.');
      h.ask(`Opname ${loc}, ${ls.length} bahan`, ok => save('stock.count', { loc, lines: ls, ...ok }, 'Opname dicatat. Lihat selisih di Laba.'));
    },
  };
  return { view, dialogs, A, F, portions: id => st().portions(id), lowCount: () => active().filter(i => i.low).length };
}
