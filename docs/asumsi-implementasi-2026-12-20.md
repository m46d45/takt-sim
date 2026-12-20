# Asumsi implementasi Takt Sim v1

Tanggal: 20 Desember 2026.
Dokumen ini mencatat aturan yang ditetapkan saat pembangunan karena blueprint menyerahkan nilainya kepada implementasi. Semua angka di bawah berlabel ASUMSI dan dapat ditelusuri pada mesin hitung.

## Gerbang

- Pemanfaatan wagon di atas 1 menolak rencana. Pemanfaatan di bawah `u_min` tidak menolak rencana bila pengguna menulis penerimaan. Aturan ini diperlukan karena wagon Pengecoran pada takt 4 hari berada di bawah 20 persen.
- Prasyarat pengerasan zona yang sama pada lantai sebelumnya dapat membuat durasi aktual melampaui rumus D = (W + Z − 1) × T. Tahap 6 menerima urutan disederhanakan bila pengguna menulis penerimaan. Pelaksanaan mengikuti penerimaan itu.
- Catatan penerimaan dianggap tertulis bila panjangnya sekurang-kurangnya 8 karakter.

## Gangguan Workshop

Nilai berikut dipilih dari hasil mesin pada kasus bawaan, T = 4 hari, K4, dan `s_min = 2,0`.

- G1: satu regu absen pada Pembesian zona U1 Lantai 2. Dengan regu rencana 4, kehilangan satu regu membuat durasi melampaui takt, dan TK1a dapat memulihkan kapasitas tanpa melampaui batas kepadatan pembesian.
- G2: beton ready mix terlambat satu takt pada Pengecoran zona U1 Lantai 2. Menambah regu tidak mengubah kapasitas.
- G3: kuantitas Pembesian zona Tangga Lantai 2 naik 25 persen.
- G4: kuantitas Bekisting pelat dan tangga zona U1 Lantai 2 naik 50 persen.

Aturan Workshop: bila kapasitas satu takt lebih kecil daripada isi kerja, sel diselesaikan pada takt kerja kedua. Mode Lanjutan memakai kapasitas per takt secara berulang sampai isi kerja habis.

## Simulasi dan metrik

- Seluruh undian Lanjutan dibangkitkan lebih dahulu dari seed dengan `createRng` dan konstanta `0x6d2b79f5`.
- Replikasi memakai seed berurutan. Simpangan baku yang dilaporkan adalah simpangan baku populasi.
- Bila replikasi berhenti pada pemicu kendali, mesin mencatat TK6 agar durasi dapat dibandingkan.
- Layar dan ekspor memakai pembangun laporan yang sama.
- Denah SVG dimuat pada Tahap 1 dan Tahap 2, bukan pada unduhan awal Tahap 0.

## Di luar cakupan

Tidak ada lembur, tidak ada kapasitas alat, dan tidak ada simulasi rinci sistem penyelesaian dan MEP.
