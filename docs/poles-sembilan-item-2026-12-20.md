# Poles sembilan item Takt Sim

Tanggal: 20 Desember 2026.
Sumber: daftar perbaikan yang disetujui untuk Takt Sim v2. Tab INDEKS pada Pelacak Abduh belum mencatat berkas Takt Sim; naskah ini mengikuti daftar yang ditempel pada permintaan kerja.

## Identitas layar

Nama aplikasi adalah Takt Sim. Subjudul netral: Simulator Perencanaan dan Pengendalian Takt. Baris afiliasi lembaga dihapus dari kepala halaman, Info Model, meta deskripsi, dan ekspor.

## Sembilan perbaikan

1. Merek lembaga dihapus dari UI, HTML, dan ekspor.
2. Garis waktu makro Fase 1 memberi ruang label kiri dan menahan label tenggat di dalam viewBox.
3. Kontrol Mode di kepala halaman sejajar tombol lain. Histogram pekerja Fase 2 memakai kolom yang sama dengan kereta 15 zona, lengkap dengan skala, garis puncak/rata-rata, dan nilai batang.
4. Peta hidup memakai label Rawat, status Terlambat, batang mengikuti mulai/rentang aktual, dan filter legenda curing memeriksa sel teknis.
5. Panel hambatan muncul di bawah kendali putar saat simulasi dijeda. Parameter Mode Eksperimen pindah ke Fase 3.
6. Perkiraan HOK kartu selaras dengan applyAction. Kuota buffer tampil di Fase 3. Fase 4 menahan hari selesai dan deviasi akhir bila simulasi belum selesai.
7. Judul diperkecil, kartu paket kerja tidak aktif diringkas, sel kereta lebih terbaca, dan jarak vertikal CTA/details diseragamkan.
8. Parameter penyelesaian sekunder masuk Pengaturan lanjutan. Peta zona menjelaskan perbedaan Lantai 3. Ganti jalur latihan meminta konfirmasi bila sesi sudah berubah.
9. Satuan AHSP fisik, stempel WIB, desimal koma, label rentang replikasi, serta tabel rencana-aktual dan tiga catatan refleksi di Fase 4.

## Kriteria selesai

- `rg -i "ICE Center|IAMKRI"` tidak menemukan sisa pada UI, HTML, dan ekspor.
- `npm test`, `npm run typecheck`, dan `npm run build` lulus.
- Empat fase diperiksa pada lebar 1440 px, termasuk keadaan jeda hambatan.
