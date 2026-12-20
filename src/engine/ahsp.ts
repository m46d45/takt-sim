import type { ActivityId, AhspItem, AhspKey, CrewInfo } from "./types";

/** Koefisien SE DJBK 47/SE/Dk/2026 Lampiran VI. BERBASIS STANDAR. */
export const AHSP: Record<AhspKey, AhspItem> = {
  bekisting: { kode: "2.2.1.3.3-5", nama: "Bekisting kolom, balok, pelat", satuan: "m2", L: [0.66, 0.33, 0.033, 0.011] },
  bongkar: { kode: "2.2.1.3.9", nama: "Bongkar bekisting", satuan: "m2", L: [0.04, 0, 0, 0.004] },
  besi_pelat: { kode: "2.2.1.1.1", nama: "Pembesian pelat manual", satuan: "kg", L: [0.007, 0.007, 0.0007, 0.0007] },
  besi_kolbal: { kode: "2.2.1.1.3", nama: "Pembesian kolom dan balok manual", satuan: "kg", L: [0.016, 0.016, 0.0016, 0.0016] },
  besi_semi: { kode: "2.2.1.1.4", nama: "Pembesian semi mekanis", satuan: "kg", L: [0.0016, 0.0008, 0.00008, 0.00016] },
  cor: { kode: "2.2.1.6.6", nama: "Pengecoran ready mix", satuan: "m3", L: [0.4, 0.1, 0.01, 0.04] },
};

export const ACTIVITY_LABEL: Record<ActivityId, string> = {
  bekisting_kolom: "Bekisting kolom",
  bekisting_balok: "Bekisting balok",
  bekisting_pelat: "Bekisting pelat",
  bekisting_tangga: "Bekisting tangga",
  besi_kolom: "Pembesian kolom",
  besi_balok: "Pembesian balok",
  besi_pelat: "Pembesian pelat",
  besi_tangga: "Pembesian tangga",
  cor_kolom: "Pengecoran kolom",
  cor_balok: "Pengecoran balok",
  cor_pelat: "Pengecoran pelat",
  cor_tangga: "Pengecoran tangga",
  bongkar_kolom: "Bongkar bekisting kolom",
  bongkar_balok: "Bongkar bekisting balok",
  bongkar_pelat: "Bongkar bekisting pelat",
  bongkar_tangga: "Bongkar bekisting tangga",
};

export function ahspKeyFor(item: ActivityId): AhspKey {
  if (item.startsWith("bekisting")) return "bekisting";
  if (item.startsWith("bongkar")) return "bongkar";
  if (item.startsWith("cor")) return "cor";
  if (item === "besi_pelat" || item === "besi_tangga") return "besi_pelat";
  return "besi_kolbal";
}

export function sumL(key: AhspKey): number {
  const L = AHSP[key].L;
  return L[0] + L[1] + L[2] + L[3];
}

/** D2 dan D3: regu utuh = 1 tukang, atau 1 pekerja bila butir tanpa tukang. */
export function crewOf(key: AhspKey): CrewInfo {
  const L = AHSP[key].L;
  const base = L[1] > 0 ? L[1] : L[0];
  return { heads: sumL(key) / base, output: 1 / base, base };
}

export function hokOf(key: AhspKey, quantity: number): number {
  return quantity * sumL(key);
}
