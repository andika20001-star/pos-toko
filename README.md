# Prototipe POS fase 0

Prototipe untuk membuktikan tiga hal: kasir tetap jalan saat offline, semua perangkat terhubung lewat server toko, dan iPad atau iPhone bisa mencetak. Ini bukan versi siap pakai untuk toko.

## Menjalankan di komputer toko

Perlu Node.js 22.13 atau lebih baru, dan openssl (di Windows, pakai Git Bash). Tidak ada paket lain yang dipasang.

**Windows:** pasang Node.js LTS dan Git, lalu klik dua kali `MULAI-WINDOWS.bat`. Sertifikat, IP printer, uji cetak, dan server diatur dari sana. Langkah di bawah untuk Mac atau Linux.

1. Atur IP tetap untuk komputer ini di router.
2. Buat sertifikat HTTPS, satu kali: `npm run cert`
3. Jalankan server dengan IP printer struk (LAN, port 9100): `PRINTER=tcp://192.168.1.50:9100 npm start`

Tanpa `PRINTER`, hasil cetak disimpan sebagai berkas di `data/cetak`. Printer dapur terpisah memakai `PRINTER_DAPUR`. Untuk kertas 80 mm, tambahkan `PAPER=48` (berlaku untuk tiket dapur; struk masih 32 kolom).

Kode pemasangan ada di `https://localhost:8443/server`, hanya bisa dibuka di komputer itu. Buka "Atur karyawan dan PIN" dan buat minimal satu supervisor, karena shift tidak bisa dibuka tanpa karyawan.

## Memasang iPad, iPhone, atau HP

1. Hubungkan ke WiFi toko.
2. Buka alamat "Pasang sertifikat" yang tampil saat server dijalankan, lalu ikuti langkahnya.
3. Buka alamat kasir di Safari, lalu Bagikan, Tambah ke Layar Utama.
4. Buka dari ikon di layar utama, baru isi kode 6 angka. Data Safari dan aplikasi layar utama terpisah.

## Mengisi menu dan pengaturan

Di perangkat kasir, buka Atur dengan PIN supervisor. Menu bisa ditambah satu per satu atau ditempel sekaligus, satu baris per menu: `Es kopi susu; 22.000; Kopi; Bar`. Nama toko, pajak, meja, dan mesin EDC juga diatur di sana. Selama belum diisi, aplikasi memakai data contoh.

## Stok dan resep

1. Stok, Tempel daftar bahan: `Beras; g; 5.000; karung; 25.000` (nama; satuan; minimum; satuan beli; isi).
2. Barang masuk: catat stok awal beserta harga belinya.
3. Resep: isi bahan untuk satu porsi tiap menu. Perlu PIN supervisor.

Stok terpotong dari lokasi Dapur saat pesanan dikirim. Item yang dibatalkan sebelum dimasak mengembalikan stok; sesudahnya dihitung sebagai bahan terbuang. HPP memakai harga rata-rata bergerak. Perangkat dengan peran Gudang hanya melihat menu Stok.

## Uji internet mati

Cloud tiruan: `npm run cloud`. Lalu jalankan server dengan `CLOUD_URL=http://localhost:9000 npm start`. Hentikan cloud tiruan untuk meniru internet mati.

## Syarat lulus fase 0 (perangkat fisik)

- [ ] PWA terpasang dan terhubung lewat HTTPS, termasuk saat kabel internet router dicabut.
- [ ] 100 struk tercetak berturut-turut tanpa gagal: `npm run uji-cetak -- IP-PRINTER 100`
- [ ] 50 order dibuat saat server mati, iPad dimatikan lalu dinyalakan, dan semua order masih ada.
- [ ] Aplikasi terhubung lagi sendiri setelah layar terkunci 30 menit.

## Pemeriksaan otomatis

- `npm test`: aturan bisnis, sinkronisasi, cetak, sertifikat.
- `npm run e2e`: layar lewat browser. Perlu Playwright.
- `npm run demo`: membuat ulang `demo/index.html`.

## Batasan yang diketahui

- Persetujuan supervisor diperiksa di perangkat kasir supaya bisa offline. Server mencatat nama penyetuju, tetapi tidak memeriksa ulang PIN-nya.
- Setelah server toko diganti, data pulih dari perangkat kasir. Pelayan dan dapur hanya mengirim data miliknya sendiri. Karyawan dan PIN harus diisi ulang.
- Pencegahannya: periksa daftar persetujuan di laporan shift, dan cabut akses perangkat yang hilang.
- Printer hanya lewat LAN. USB dan Bluetooth belum ada.
- "Tercetak" berarti data diterima printer. Kertas habis belum terdeteksi. Bila koneksi putus di tengah cetak, struk bisa tercetak dua kali.
- Data di komputer server belum dienkripsi.
- Payment gateway, purchase order, hutang pemasok, dan bahan setengah jadi belum ada.
- Catatan stok tidak memblokir penjualan. Stok minus berarti ada barang masuk, pindah lokasi, atau opname yang belum dicatat.
- Penjualan sebelum resep dibuat tidak memotong stok.
