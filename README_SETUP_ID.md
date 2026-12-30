# COSMIC DASHBOARD — versi cloud sync

## Yang diperbaiki

## Identitas visual — Observatory Edition

- Arah visual menggunakan palet ink, mineral blue, muted teal, dan brass; bukan neon-gradient penuh.
- Lapisan nebula, star field, dan orbital engraving bergerak dengan parallax 11%–22% dari kecepatan scroll konten.
- Kartu memiliki pantulan cahaya yang mengikuti pointer, dengan hover yang ditahan agar tidak terasa seperti template.
- Reveal konten dibuat bertahap dan menghormati pengaturan `prefers-reduced-motion`.

- Semua fungsi lama tetap menggunakan LocalStorage sebagai penyimpanan lokal/offline.
- Ditambahkan sinkronisasi Supabase untuk tugas, sesi belajar, transaksi, riwayat aktivitas, profil, tema, format tanggal, dan anggaran.
- Perubahan disimpan ke browser terlebih dahulu, lalu dikirim otomatis ke cloud setelah jeda singkat.
- Saat kembali online, aplikasi mencoba mengirim perubahan yang tertunda.
- PIN aplikasi tetap lokal dan sengaja tidak dikirim ke cloud.
- Impor JSON juga akan ikut disinkronkan setelah akun cloud terhubung.

## File

- `index.html` — halaman aplikasi.
- `script.js` — logika aplikasi dan sinkronisasi.
- `style.css` — tampilan.
- `supabase_setup.sql` — tabel dan kebijakan akses database.

## Menyiapkan Supabase

1. Buat project di Supabase.
2. Buka **SQL Editor**, tempel seluruh isi `supabase_setup.sql`, lalu jalankan.
3. Buka **Project Settings → API** (atau bagian API Keys) dan salin Project URL serta **publishable/anon key**. Jangan gunakan `service_role` key.
4. Jalankan aplikasi melalui server lokal (misalnya ekstensi VS Code Live Server) atau hosting statis. Hindari membuka `index.html` langsung dengan `file://` untuk penggunaan cloud.
5. Masuk ke aplikasi menggunakan PIN lokal. PIN awal proyek adalah `5758` bila belum pernah diganti.
6. Buka **Pengaturan → Sinkronisasi antarperangkat**. Masukkan Project URL dan publishable/anon key, lalu tekan **Simpan konfigurasi cloud**.
7. Isi email dan password, lalu tekan **Buat akun**. Jika Supabase meminta verifikasi email, verifikasi email terlebih dahulu.
8. Setelah akun aktif, tekan **Masuk & sinkronkan**. Gunakan akun cloud yang sama di perangkat lain.

## Penting saat pertama kali menghubungkan perangkat

Jika akun cloud sudah memiliki data dan browser ini juga berisi data lokal, aplikasi akan meminta pilihan. Pilih memuat cloud untuk mengganti data browser ini, atau pilih mengunggah data browser untuk menggantikan isi cloud. Ekspor JSON terlebih dahulu sebelum memilih.

Sinkronisasi menyimpan satu snapshot data per akun. Hindari mengedit data yang sama secara bersamaan di banyak perangkat karena perubahan terakhir dapat menggantikan snapshot sebelumnya. LocalStorage tetap menjadi salinan lokal, tetapi bukan pengganti backup JSON berkala.

## Batasan

- Cloud sync baru aktif setelah project Supabase dibuat, SQL dijalankan, dan akun cloud masuk. File ini tidak dapat membuat project Supabase atas nama pengguna.
- Jika email confirmation aktif, akun baru perlu diverifikasi dahulu.
- PIN 5758 adalah pengunci tampilan lokal sederhana, bukan sistem autentikasi. Autentikasi cloud menggunakan akun Supabase.
- Project URL dan publishable/anon key disimpan di browser. Jangan memasukkan secret/service_role key ke aplikasi frontend.
