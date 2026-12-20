# Label Rawat dan legenda perawatan beton

Tanggal: 20 Desember 2026.
Sumber: permintaan poles label dan legenda papan Kereta Takt Takt Sim v2.

## Perubahan layar

1. Label pendek batang perawatan beton pada papan Kereta Takt, termasuk Fase 2 dan Fase 3, menjadi `Rawat`. Label itu menyingkat *Perawatan beton (curing)*: dua takt tanpa regu aktif setelah pengecoran.
2. Legenda warna di atas papan Kereta Takt memuat `Perawatan beton (curing)` beserta contoh warna abu-abu `#718096`, sama dengan batang perawatan di papan. Legenda yang sama dipakai di Fase 2 dan Fase 3 agar setiap warna batang terbaca dari legenda.
3. Istilah lain tetap: peringatan dan detail sel masih memakai `Pengerasan 7 hari`. Rumus, tes lama, dan perilaku fokus gerbong tidak diubah.

## Kriteria selesai

- Batang perawatan di papan rencana dan papan hidup menampilkan `Rawat`.
- Legenda Fase 2 dan Fase 3 menampilkan `Perawatan beton (curing)` dengan contoh warna abu-abu.
- `npm test`, `npm run typecheck`, dan `npm run build` lulus.
