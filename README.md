# Takt Sim

Takt Sim adalah simulasi takt planning dan takt control untuk latihan ICE Center ITB. Aplikasi ini berjalan di peramban, tanpa akun, tanpa server aplikasi, dan tanpa penghitung kunjungan.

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
- Antarmuka Tahap 0 sampai 8 ada di `src/ui`.
- Kunci kuantitas ada di `fixtures/denah_volume_hasil.json`.
- Keputusan produk dan asumsi implementasi ada di `docs/`.

Denah contoh adalah model zona struktur untuk latihan takt, bukan gambar izin bangunan.
