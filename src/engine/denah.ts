import { DEFAULT_GEOMETRY } from "./defaults";
import type { CellQuantity, CycleName, Geometry, ZoneCode } from "./types";
import { CYCLES, ZONES } from "./types";

export function cellKey(cycle: CycleName, zone: ZoneCode): string {
  return `${cycle}|${zone}`;
}

function shareOf(zone: ZoneCode): number[] {
  const share = [0, 0, 0, 0, 0, 0];
  const i = ZONES.indexOf(zone);
  share[i] = (share[i] ?? 0) + 0.5;
  share[i + 1] = (share[i + 1] ?? 0) + 0.5;
  if (zone === "U1") share[0] = (share[0] ?? 0) + 0.5;
  if (zone === "U4") share[5] = (share[5] ?? 0) + 0.5;
  return share;
}

/** Kuantitas struktur per zona per siklus. Port setia dari denah_volume.py. */
export function computeQuantities(geometry: Geometry = DEFAULT_GEOMETRY): Record<string, CellQuantity> {
  const P = geometry;
  const bx = P.bay_x;
  const AB = P.span_AB;
  const BC = P.span_BC;
  const H = P.H;
  const c = P.col;
  const b = P.b_beam;
  const res: Record<string, CellQuantity> = {};

  for (let ci = 0; ci < CYCLES.length; ci++) {
    const cyc = CYCLES[ci]!;
    const ts = cyc === "Atap" ? P.ts_roof : P.ts_floor;
    for (const z of ZONES) {
      const share = shareOf(z);
      const nLine = share.reduce((a, v) => a + v, 0);
      const nCol = nLine * 3;
      const hcol = H - ts;
      const Lc = bx - c;
      const lA_m3 = b * (P.h_B2 - ts) * Lc;
      const lA_form = (2 * (P.h_B2 - ts) + b) * Lc;
      const lC_m3 = b * (P.h_B3 - ts) * Lc;
      const lC_form = (2 * (P.h_B3 - ts) + b) * Lc;
      const t1_m3 = b * (P.h_B1 - ts) * (AB - c);
      const t1_form = (2 * (P.h_B1 - ts) + b) * (AB - c);
      const t4_m3 = b * (P.h_B4 - ts) * (BC - c);
      const t4_form = (2 * (P.h_B4 - ts) + b) * (BC - c);
      let beam_m3 = lA_m3 + lA_m3 + lC_m3 + nLine * (t1_m3 + t4_m3);
      let beam_form = lA_form + lA_form + lC_form + nLine * (t1_form + t4_form);
      const beam_soffit = b * Lc * 3 + nLine * b * (AB - c + (BC - c));
      const stairOn = z === "Tangga" && P.stair_cycles[ci] === 1;
      if (stairOn) {
        const hs = P.h_Bs;
        const Ls = bx - b;
        beam_m3 += 3 * b * (hs - P.landing_t) * Ls;
        beam_form += 3 * (2 * (hs - P.landing_t) + b) * Ls;
      }
      const area_AB = z === "Tangga" && cyc !== "Atap" ? bx * P.landing_depth : bx * AB;
      const slab_m3 = area_AB * ts + bx * BC * P.ts_gallery;
      const col_area = nCol * c * c;
      let soffit = area_AB + bx * BC - beam_soffit - col_area;
      if (z === "Tangga" && cyc !== "Atap") {
        soffit = area_AB + bx * BC - beam_soffit - col_area;
      }
      let tangga_m3 = 0;
      let tangga_form = 0;
      if (stairOn) {
        const nr = Math.floor(P.n_riser / 2);
        const rise = H / P.n_riser;
        const nt = nr - 1;
        const run = nt * P.tread;
        const incl = Math.sqrt(run * run + (rise * nr) * (rise * nr));
        const w = P.flight_w;
        const flight_m3 = w * incl * P.waist + nr * 0.5 * rise * P.tread * w;
        const flight_form = w * incl + nr * w * rise + 2 * incl * P.waist;
        const land_m3 = bx * P.landing_depth * P.landing_t;
        const land_form = bx * P.landing_depth + 2 * (bx + P.landing_depth) * P.landing_t;
        tangga_m3 = 2 * flight_m3 + land_m3;
        tangga_form = 2 * flight_form + land_form;
      }
      const kolom_m3 = nCol * c * c * hcol;
      const kolom_form = nCol * 4 * c * hcol;
      const pelat_m3 = slab_m3;
      const pelat_form = Math.max(soffit, 0);
      res[cellKey(cyc, z)] = {
        n_kolom: nCol,
        kolom_m3,
        kolom_form,
        balok_m3: beam_m3,
        balok_form: beam_form,
        pelat_m3,
        pelat_form,
        tangga_m3,
        tangga_form,
        kolom_kg: kolom_m3 * P.rho.kolom,
        balok_kg: beam_m3 * P.rho.balok,
        pelat_kg: pelat_m3 * P.rho.pelat,
        tangga_kg: tangga_m3 * P.rho.tangga,
        luas_zona: bx * (AB + BC),
      };
    }
  }
  return res;
}

export function zoneArea(geometry: Geometry): number {
  return geometry.bay_x * (geometry.span_AB + geometry.span_BC);
}

export function totals(q: Record<string, CellQuantity>): {
  beton: number;
  bekisting: number;
  tulangan: number;
  byCycle: Record<CycleName, { beton: number; bekisting: number; tulangan: number }>;
} {
  const byCycle = {
    "Lantai 2": { beton: 0, bekisting: 0, tulangan: 0 },
    "Lantai 3": { beton: 0, bekisting: 0, tulangan: 0 },
    Atap: { beton: 0, bekisting: 0, tulangan: 0 },
  };
  let beton = 0;
  let bekisting = 0;
  let tulangan = 0;
  for (const cyc of CYCLES) {
    for (const z of ZONES) {
      const v = q[cellKey(cyc, z)]!;
      const b = v.kolom_m3 + v.balok_m3 + v.pelat_m3 + v.tangga_m3;
      const f = v.kolom_form + v.balok_form + v.pelat_form + v.tangga_form;
      const k = v.kolom_kg + v.balok_kg + v.pelat_kg + v.tangga_kg;
      byCycle[cyc].beton += b;
      byCycle[cyc].bekisting += f;
      byCycle[cyc].tulangan += k;
      beton += b;
      bekisting += f;
      tulangan += k;
    }
  }
  return { beton, bekisting, tulangan, byCycle };
}

/** Pemeriksaan kasar desain awal, bukan desain struktur. */
export function preliminaryChecks(geometry: Geometry): {
  Pu: number;
  Ag: number;
  side: number;
  slabMin: number;
  beamB1: number;
  beamB2: number;
} {
  const DL = 0.13 * 24 + 1.5 + 2.0;
  const LL = 2.0;
  const trib = 4.0 * (6.0 / 2 + 1.8 / 2);
  const Pu = 3 * (1.2 * DL + 1.6 * LL) * trib;
  const Ag = (Pu * 1000) / (0.3 * 25);
  const side = Math.sqrt(Ag);
  const ln = 6.0 - 0.25;
  const lns = 4.0 - 0.25;
  const beta = ln / lns;
  const slabMin = ln * 1000 * (0.8 + 420 / 1400) / (36 + 9 * beta);
  return { Pu, Ag, side, slabMin, beamB1: 6000 / 16, beamB2: 4000 / 16 };
}

export function quantityFields(): (keyof CellQuantity)[] {
  return [
    "n_kolom",
    "kolom_m3",
    "kolom_form",
    "balok_m3",
    "balok_form",
    "pelat_m3",
    "pelat_form",
    "tangga_m3",
    "tangga_form",
    "kolom_kg",
    "balok_kg",
    "pelat_kg",
    "tangga_kg",
    "luas_zona",
  ];
}
