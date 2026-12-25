# Jadwal Shift

Kalender shift grup A–D (Cilacap, Lhoknga, Narogong, Tuban) dengan tanggal merah dan CLA.
Bisa dipasang di HP seperti aplikasi dan tetap jalan tanpa internet.

## Cara pasang di GitHub Pages

1. Masuk ke github.com, buat repo baru bernama `jadwal-shift`, pilih **Public**.
2. Di repo itu pilih **Add file → Upload files**, lalu unggah semua file di folder ini
   (`index.html`, `sw.js`, `manifest.webmanifest`, `robots.txt`, dan tiga file ikon `.png`).
   Tekan **Commit changes**.
3. Buka **Settings → Pages**. Di bagian *Build and deployment* pilih
   **Deploy from a branch**, branch **main**, folder **/ (root)**, lalu **Save**.
4. Tunggu 1–2 menit. Alamatnya: `https://NAMA-AKUN.github.io/jadwal-shift/`

## Cara pasang di HP

1. Buka alamat di atas dengan Chrome.
2. Ketuk titik tiga → **Instal aplikasi** (atau **Tambahkan ke layar utama**).
3. Ikon Jadwal Shift muncul di layar utama. Setelah dibuka sekali, bisa dipakai tanpa internet.

## Catatan

- Halaman diberi `noindex` dan `robots.txt` supaya tidak muncul di pencarian Google,
  tapi siapa pun yang punya link tetap bisa membukanya.
- Daftar anggota, catatan cuti, lembur, dan tukar shift tersimpan di HP masing-masing,
  tidak ikut ke GitHub. Aplikasi mengingatkan pengguna untuk mengunduh cadangan
  (Excel atau teks) kalau ada data baru yang belum dicadangkan.
- Tanggal merah diperbarui dengan mengganti `index.html`. HP mengambil versi baru
  saat online; saat offline memakai salinan terakhir.
- Tersedia tombol **Tema** (Otomatis/Terang/Gelap), ekspor jadwal ke kalender HP (`.ics`),
  ekspor/bagikan gambar bulanan (`.png`), tampilan cetak rapi (`Cetak / PDF`), serta
  **Cetak A3 jadwal setahun** (1 halaman A3 Landscape & Poster A3 PNG 3508×2480 px).

## Pengujian otomatis

Jalankan unit test menggunakan Node.js (v20+, tanpa dependensi tambahan):

```bash
node --test
```

