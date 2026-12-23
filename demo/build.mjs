import fs from 'node:fs';
const rd = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const strip = s => s.replace(/^import .*$/gm, '').replace(/^export /gm, '');
const js = ['web/stock.js', 'web/core.js', 'web/db.js', 'web/sync.js', 'web/stock-ui.js', 'web/app.js', 'demo/main.js'].map(f => `// ===== ${f} =====\n${strip(rd(f))}`).join('\n');
const html = `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo POS toko</title>
<meta name="claude:search" content="Demo interaktif aplikasi kasir (POS) kedai dengan tiga perangkat: kasir, pelayan, dan dapur. Orang bisa membuat pesanan, membayar tunai, EDC, atau QRIS statis, melihat struk, menutup shift, melihat stok bahan, resep, dan laba kotor, memberi diskon dan pengembalian uang dengan PIN supervisor, serta mematikan internet dan server toko untuk mencoba mode offline dan sinkronisasi. Tampilan hijau tua dengan kartu menu berwarna. Data hanya contoh.">
<style>
${rd('web/style.css')}
body{display:flex;flex-direction:column;overflow:hidden}
.sim{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;justify-content:space-between;padding:8px 12px;background:light-dark(#fff,#0b100f);border-bottom:1px solid var(--line)}
.sim div{display:flex;gap:6px;flex-wrap:wrap}.sim button{font:inherit;color:inherit;min-height:44px;padding:4px 12px;border:1px solid var(--line);border-radius:10px;background:none;cursor:pointer}.sim button[aria-pressed=true]{background:var(--ink);color:var(--panel);font-weight:700}
.sim label{display:flex;gap:8px;align-items:center;min-height:44px;margin-right:8px;font-weight:600}.sim input{appearance:none;width:48px;height:28px;margin:0;border-radius:99px;background:var(--go);position:relative;cursor:pointer}.sim input::after{content:"";position:absolute;width:22px;height:22px;left:3px;top:3px;border-radius:50%;background:#fff}.sim input:checked{background:#1d7a50}.sim input:checked::after{left:23px}
.sim :focus-visible{outline:3px solid #3f8cff;outline-offset:2px}.sim small{font-size:13px;color:var(--dim)}
.frames{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr)}.frames>*{display:none;min-height:0}
[data-d=kasir] #d-kasir,[data-d=pelayan] #d-pelayan,[data-d=dapur] #d-dapur{display:grid}[data-d=cetak] #cetak{display:flex}
#cetak{flex-wrap:wrap;gap:16px;align-content:flex-start;justify-content:center;overflow:auto;padding:16px}figure{margin:0}figcaption{font-size:14px;color:var(--dim);margin-bottom:6px}
</style>
</head>
<body data-d="kasir">
<div class="sim"><div role="group" aria-label="Pilih perangkat"><button data-d-btn="kasir">Kasir</button><button data-d-btn="pelayan">Pelayan</button><button data-d-btn="dapur">Dapur</button><button data-d-btn="cetak">Cetakan <span id="n-cetak"></span></button></div><div><label><input type="checkbox" id="t-internet" checked>Internet</label><label><input type="checkbox" id="t-server" checked>Server toko</label></div><small>Data contoh. PIN kasir 111111, supervisor 222222.</small></div>
<div class="frames"><div id="d-kasir"></div><div id="d-pelayan"></div><div id="d-dapur"></div><div id="cetak"></div></div>
<script type="module">
${js.replaceAll('</script', '<\\/script')}
</script>
</body>
</html>
`;
fs.writeFileSync(new URL('index.html', import.meta.url), html);
