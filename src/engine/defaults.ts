import type { Geometry, ParamMeta, Params } from "./types";
import { SEED_DEFAULT } from "./rng";

export const DEFAULT_GEOMETRY: Geometry = {
  bay_x: 4.0,
  span_AB: 6.0,
  span_BC: 1.8,
  H: 3.2,
  col: 0.35,
  b_beam: 0.25,
  h_B1: 0.4,
  h_B2: 0.35,
  h_B3: 0.3,
  h_B4: 0.3,
  h_Bs: 0.3,
  ts_floor: 0.13,
  ts_gallery: 0.12,
  ts_roof: 0.13,
  n_riser: 20,
  tread: 0.27,
  flight_w: 1.6,
  waist: 0.15,
  landing_depth: 1.7,
  landing_t: 0.15,
  stair_cycles: [1, 1, 0],
  rho: { kolom: 200, balok: 150, pelat: 100, tangga: 150 },
};

/** Nilai awal Workshop. s_min = 2,0 m²/orang adalah keputusan PO 20 Desember 2026, tetap berlabel ASUMSI. */
export function defaultParams(): Params {
  return {
    geometry: structuredClone(DEFAULT_GEOMETRY),
    oh_hours: 7,
    s_min: 2.0,
    delta: 0.05,
    eta_min: 0.3,
    semi_frac: 0,
    curing_days: 7,
    tau: 0.1,
    u_min: 0.8,
    theta_ahsp: 0.25,
    lambda_l: 0,
    d_l: 1,
    k_min: 1,
    theta: 1,
    delta_siaga: 1,
    jeda_siaga: 0,
    jeda_mobilisasi: 1,
    jeda_susun: 1,
    m: 0,
    m_mob: 0,
    wage: null,
    dice_lo: 4,
    dice_hi: 6,
    dice_c0: 5,
    seed: SEED_DEFAULT,
    replications: 1,
    T: 4,
    wagonConfig: "K4",
    g: 0,
    handover: "parsial",
    d_total: null,
    s2_W: 5,
    s2_Z: 15,
    s2_T: 5,
    s2_start: 0,
    s1_start: 0,
    buffer_takt: 1,
    hold_takt: 1,
    zones_independent: false,
    p_g1: 0,
    p_g2: 0,
    p_g3: 0,
    p_g4: 0,
    use_dice: false,
  };
}

export const PARAM_META: ParamMeta[] = [
  { key: "s_min", label: "Ruang kerja minimum per orang", status: "ASUMSI", unit: "m²/orang" },
  { key: "delta", label: "Penurunan produktivitas per regu tambahan", status: "ASUMSI", unit: "" },
  { key: "eta_min", label: "Batas bawah faktor kehilangan", status: "ASUMSI", unit: "" },
  { key: "semi_frac", label: "Porsi pembesian semi mekanis", status: "ASUMSI", unit: "" },
  { key: "curing_days", label: "Waktu pengerasan", status: "ASUMSI", unit: "hari" },
  { key: "tau", label: "Toleransi keseimbangan zona", status: "ASUMSI", unit: "" },
  { key: "u_min", label: "Ambang bawah pemanfaatan wagon", status: "ASUMSI", unit: "" },
  { key: "theta_ahsp", label: "Ambang selisih tim terhadap AHSP", status: "ASUMSI", unit: "" },
  { key: "lambda_l", label: "Efek belajar", status: "ASUMSI", unit: "" },
  { key: "d_l", label: "Durasi efek belajar", status: "ASUMSI", unit: "hari" },
  { key: "k_min", label: "Jumlah pengamatan minimum", status: "ASUMSI", unit: "" },
  { key: "delta_siaga", label: "Regu siaga paling banyak per takt", status: "ASUMSI", unit: "regu" },
  { key: "jeda_mobilisasi", label: "Jeda mobilisasi dari luar", status: "ASUMSI", unit: "takt" },
  { key: "jeda_susun", label: "Jeda susun ulang", status: "ASUMSI", unit: "takt" },
  { key: "m", label: "Biaya tetap per tindakan", status: "ASUMSI", unit: "HOK" },
  { key: "m_mob", label: "Biaya mobilisasi per orang", status: "ASUMSI", unit: "HOK" },
  { key: "g", label: "Jeda serah terima antarsistem", status: "ASUMSI", unit: "hari" },
  { key: "buffer_takt", label: "Buffer waktu", status: "ASUMSI", unit: "takt" },
  { key: "hold_takt", label: "Tunda mobilisasi wagon hilir", status: "ASUMSI", unit: "takt" },
  { key: "dice_lo", label: "Dadu kapasitas bawah", status: "ASUMSI", unit: "" },
  { key: "dice_hi", label: "Dadu kapasitas atas", status: "ASUMSI", unit: "" },
  { key: "dice_c0", label: "Dadu acuan", status: "ASUMSI", unit: "" },
  { key: "oh_hours", label: "Jam efektif per HOK", status: "KEPUTUSAN", unit: "jam" },
  { key: "theta", label: "Pemicu kendali", status: "KEPUTUSAN", unit: "takt" },
  { key: "seed", label: "Seed", status: "KEPUTUSAN", unit: "" },
  { key: "T", label: "Takt", status: "KEPUTUSAN", unit: "hari kerja" },
  { key: "bay_x", label: "Jarak kolom memanjang", status: "ASUMSI", unit: "m" },
  { key: "span_AB", label: "Kedalaman sarusun", status: "ASUMSI", unit: "m" },
  { key: "span_BC", label: "Lebar selasar", status: "ASUMSI", unit: "m" },
  { key: "H", label: "Tinggi antar lantai", status: "ASUMSI", unit: "m" },
  { key: "rho.kolom", label: "Rasio tulangan kolom", status: "ASUMSI", unit: "kg/m³" },
  { key: "rho.balok", label: "Rasio tulangan balok", status: "ASUMSI", unit: "kg/m³" },
  { key: "rho.pelat", label: "Rasio tulangan pelat", status: "ASUMSI", unit: "kg/m³" },
  { key: "rho.tangga", label: "Rasio tulangan tangga", status: "ASUMSI", unit: "kg/m³" },
];

export function changedParams(params: Params): { key: string; label: string; status: string; value: string }[] {
  const base = defaultParams();
  const out: { key: string; label: string; status: string; value: string }[] = [];
  const read = (p: Params, key: string): unknown => {
    if (key.startsWith("rho.")) return p.geometry.rho[key.slice(4) as keyof typeof p.geometry.rho];
    if (key in p.geometry) return p.geometry[key as keyof Geometry];
    return (p as unknown as Record<string, unknown>)[key];
  };
  for (const meta of PARAM_META) {
    const a = read(params, meta.key);
    const b = read(base, meta.key);
    if (a !== b) {
      out.push({ key: meta.key, label: meta.label, status: meta.status, value: String(a) });
    }
  }
  return out;
}
