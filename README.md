# Takt Sim v2

Takt Sim v2 adalah aplikasi web visual untuk latihan takt planning dan takt control ICE Center ITB / IAMKRI. Kasus rusun tiga lantai terbuka langsung saat aplikasi dibuka.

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

Buka **Info Model** di kepala halaman untuk asumsi, AHSP 2026, dan batas model ajar.
