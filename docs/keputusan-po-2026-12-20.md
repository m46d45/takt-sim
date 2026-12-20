# Keputusan PO Takt Sim v1

Tanggal: 20 Desember 2026.
Sumber: instruksi pembangunan Takt Sim v1 dan berkas unggahan blueprint v3.

## Keputusan yang dikunci

1. Preset Workshop memakai `s_min = 2,0 m²/orang`. Nilai ini tetap berlabel ASUMSI dan dapat diubah. Pada kasus bawaan, takt layak terkecil adalah 4 hari dengan 4 wagon beregu ditambah 2 takt pengerasan, sehingga W = 6.
2. Pengecoran tetap menjadi wagon sendiri, bukan tonggak waktu di akhir Pembesian. Wagon teknis Pengerasan selama 7 hari mengikuti pengecoran, tanpa regu, dengan lama `ceil(7 / T)` takt.
3. Denah contoh rusun 3 lantai tipe 24 m² dipakai sebagaimana adanya. Layar Tahap 1 dan Tahap 2 menyatakan bahwa denah itu adalah model zona struktur untuk latihan takt, bukan gambar izin bangunan.

## Identitas

Nama aplikasi adalah Takt Sim. Tidak ada logo kelembagaan. Baris afiliasi lembaga pada layar dan ekspor dihapus pada 20 Desember 2026; lihat `docs/poles-sembilan-item-2026-12-20.md`.
