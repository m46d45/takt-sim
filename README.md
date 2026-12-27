# Takt Sim v2

Takt Sim adalah simulator perencanaan dan pengendalian takt. Kasus rusun tiga lantai terbuka langsung saat aplikasi dibuka.

## Menjalankan

```bash
npm install
npm test
npm run typecheck
npm run build
npm run preview
```

## Isi

- Mesin hitung murni ada di `src/engine`.
- Antarmuka empat fase ada di `src/ui`.
- Kunci kuantitas ada di `fixtures/denah_volume_hasil.json`.
- Catatan model dan keputusan ada di `docs/`.
- Checkpoint prediksi, alasan alternatif, umpan balik kendali, dan catatan refleksi bersifat opsional; navigasi fase tetap bebas.
- Mode Workshop memakai gangguan tetap dan membatasi penyelesaian sel terdampak paling lama dua takt untuk latihan kelas.

Buka **Info Model** di kepala halaman untuk asumsi, AHSP 2026, dan batas model ajar.
