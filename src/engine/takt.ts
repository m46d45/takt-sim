import { cellKey, computeQuantities } from "./denah";
import { CONFIGS, curingSlots, daysOneCrew, dominantHeads, labourOf, sumItems, totalOh } from "./labour";
import type {
  CellQuantity,
  Commitment,
  CycleName,
  FeasibilityCell,
  Params,
  PlanCell,
  PlanSummary,
  ZoneBalanceRow,
  ZoneCode,
} from "./types";
import { CYCLES, ZONES } from "./types";

export function eta(n: number, delta: number, etaMin: number): number {
  if (n <= 0) return 0;
  return Math.max(etaMin, 1 - delta * (n - 1));
}

export function durationWithCrews(d1: number, n: number, delta: number, etaMin: number): number {
  if (n <= 0) return Number.POSITIVE_INFINITY;
  return d1 / (n * eta(n, delta, etaMin));
}

export function crewsNeeded(d1: number, T: number, delta: number, etaMin: number, nmax = 20): number | null {
  if (d1 <= 0) return 0;
  for (let n = 1; n <= nmax; n++) {
    if (durationWithCrews(d1, n, delta, etaMin) <= T + 1e-9) return n;
  }
  return null;
}

export function peopleLimit(area: number, sMin: number): number {
  return Math.floor(area / sMin);
}

export function crewLimit(area: number, sMin: number, heads: number): number {
  if (heads <= 0) return 0;
  return Math.floor(peopleLimit(area, sMin) / heads);
}

function factorOf(commitments: Record<string, Commitment> | undefined, wagonId: string): number {
  const c = commitments?.[wagonId];
  if (!c || c.acceptedAhsp) return 1;
  return c.outputFactor > 0 ? c.outputFactor : 1;
}

export function analyseCell(
  q: CellQuantity,
  params: Params,
  cycle: CycleName,
  zone: ZoneCode,
  commitments?: Record<string, Commitment>,
): FeasibilityCell[] {
  const days = daysOneCrew(q, params.semi_frac);
  const npers = peopleLimit(q.luas_zona, params.s_min);
  const rows: FeasibilityCell[] = [];
  for (const wagon of CONFIGS[params.wagonConfig].wagons) {
    const factor = factorOf(commitments, wagon.id);
    const d1 = sumItems(days, wagon.items) / factor;
    const heads = dominantHeads(wagon.items, days);
    const nMax = crewLimit(q.luas_zona, params.s_min, heads);
    const n = crewsNeeded(d1, params.T, params.delta, params.eta_min);
    let feasible = false;
    let reason = "";
    if (n === null) {
      reason = "Tidak ada jumlah regu sampai 20 yang memenuhi takt.";
    } else if (n > nMax) {
      reason = `Jumlah regu ${n} melampaui batas ${nMax} regu pada s_min.`;
    } else {
      feasible = true;
      reason = "layak";
    }
    rows.push({
      cycle,
      zone,
      wagonId: wagon.id,
      wagonName: wagon.name,
      d1,
      heads,
      nMax,
      n,
      people: n === null ? null : n * heads,
      feasible,
      reason,
    });
    void npers;
  }
  return rows;
}

export function minTakt(params: Params, sMin = params.s_min, delta = params.delta, Tmax = 40): number | null {
  const q = computeQuantities(params.geometry);
  for (let T = 1; T <= Tmax; T++) {
    let ok = true;
    for (const cyc of CYCLES) {
      for (const z of ZONES) {
        const cell = q[cellKey(cyc, z)]!;
        const days = daysOneCrew(cell, params.semi_frac);
        const npers = peopleLimit(cell.luas_zona, sMin);
        for (const wagon of CONFIGS[params.wagonConfig].wagons) {
          const d1 = sumItems(days, wagon.items);
          if (d1 <= 0) continue;
          const heads = dominantHeads(wagon.items, days);
          const n = crewsNeeded(d1, T, delta, params.eta_min);
          const nMax = Math.floor(npers / heads);
          if (n === null || n > nMax) {
            ok = false;
            break;
          }
        }
        if (!ok) break;
      }
      if (!ok) break;
    }
    if (ok) return T;
  }
  return null;
}

export function zoneBalance(params: Params, cycle: CycleName): ZoneBalanceRow[] {
  const q = computeQuantities(params.geometry);
  const rows: { zone: ZoneCode; wd: number; area: number }[] = [];
  for (const z of ZONES) {
    const cell = q[cellKey(cycle, z)]!;
    rows.push({ zone: z, wd: totalOh(labourOf(cell, params.semi_frac)), area: cell.luas_zona });
  }
  const mean = rows.reduce((a, r) => a + r.wd, 0) / rows.length;
  return rows.map((r) => {
    const deviation = mean === 0 ? 0 : (r.wd - mean) / mean;
    let flag: ZoneBalanceRow["flag"] = "seimbang";
    if (deviation > params.tau) flag = "lebih";
    else if (deviation < -params.tau) flag = "kurang";
    return { cycle, zone: r.zone, wd: r.wd, mean, deviation, flag, area: r.area };
  });
}

export function allZonesBalanced(params: Params): boolean {
  return CYCLES.every((cyc) => zoneBalance(params, cyc).every((r) => r.flag === "seimbang"));
}

/** Regu rencana per wagon: yang terbesar di antara zona, agar satu regu keliling memenuhi semua zona. */
export function plannedCrews(params: Params, commitments?: Record<string, Commitment>): Record<string, number> {
  const q = computeQuantities(params.geometry);
  const crews: Record<string, number> = {};
  for (const wagon of CONFIGS[params.wagonConfig].wagons) crews[wagon.id] = 1;
  for (const cyc of CYCLES) {
    for (const z of ZONES) {
      const rows = analyseCell(q[cellKey(cyc, z)]!, params, cyc, z, commitments);
      for (const row of rows) {
        if (row.n !== null) crews[row.wagonId] = Math.max(crews[row.wagonId] ?? 1, row.n);
      }
    }
  }
  return crews;
}

export function taktRealistic(params: Params, commitments?: Record<string, Commitment>): boolean {
  const q = computeQuantities(params.geometry);
  const crews = plannedCrews(params, commitments);
  for (const cyc of CYCLES) {
    for (const z of ZONES) {
      const cell = q[cellKey(cyc, z)]!;
      const days = daysOneCrew(cell, params.semi_frac);
      for (const wagon of CONFIGS[params.wagonConfig].wagons) {
        const factor = factorOf(commitments, wagon.id);
        const d1 = sumItems(days, wagon.items) / factor;
        const heads = dominantHeads(wagon.items, days);
        const n = crews[wagon.id] ?? 1;
        const nMax = crewLimit(cell.luas_zona, params.s_min, heads);
        const d = durationWithCrews(d1, n, params.delta, params.eta_min);
        if (n > nMax || d > params.T + 1e-9) return false;
      }
    }
  }
  return true;
}

export function buildPlan(params: Params, commitments?: Record<string, Commitment>, measured?: Record<string, number[]>): PlanSummary {
  const q = computeQuantities(params.geometry);
  const wagons = CONFIGS[params.wagonConfig].wagons;
  const slots = curingSlots(params.curing_days, params.T);
  const Z = CYCLES.length * ZONES.length;
  const W = wagons.length + slots;
  const crews = plannedCrews(params, commitments);
  const cells: PlanCell[] = [];
  let zoneIndex = 0;
  let hokWork = 0;
  for (const cyc of CYCLES) {
    for (const z of ZONES) {
      const cellQ = q[cellKey(cyc, z)]!;
      const days = daysOneCrew(cellQ, params.semi_frac);
      const oh = labourOf(cellQ, params.semi_frac);
      hokWork += totalOh(oh);
      wagons.forEach((wagon, w) => {
        const measuredList = measured?.[wagon.id];
        const useMeasured = measuredList && measuredList.length >= params.k_min;
        const measuredMean = useMeasured ? measuredList.reduce((a, v) => a + v, 0) / measuredList.length : 0;
        const factor = useMeasured && measuredMean > 0 ? measuredMean : factorOf(commitments, wagon.id);
        let d1 = sumItems(days, wagon.items) / factor;
        if (zoneIndex === 0) d1 = d1 + params.lambda_l * params.d_l;
        const n = crews[wagon.id] ?? 1;
        const heads = dominantHeads(wagon.items, days);
        const durationDays = durationWithCrews(d1, n, params.delta, params.eta_min);
        cells.push({
          id: `${wagon.id}|${zoneIndex}`,
          wagonId: wagon.id,
          wagonName: wagon.name,
          technical: false,
          cycle: cyc,
          zone: z,
          zoneIndex,
          wagonIndex: w,
          taktStart: zoneIndex + w,
          taktSpan: 1,
          d1,
          n,
          heads,
          durationDays,
          utilization: params.T === 0 ? 0 : durationDays / params.T,
          quantityFactor: 1,
        });
      });
      cells.push({
        id: `cure|${zoneIndex}`,
        wagonId: "cure",
        wagonName: "Pengerasan",
        technical: true,
        cycle: cyc,
        zone: z,
        zoneIndex,
        wagonIndex: wagons.length,
        taktStart: zoneIndex + wagons.length,
        taktSpan: slots,
        d1: 0,
        n: 0,
        heads: 0,
        durationDays: params.curing_days,
        utilization: 0,
        quantityFactor: 1,
      });
      zoneIndex += 1;
    }
  }
  const D = (W + Z - 1) * params.T;
  let N = 0;
  for (const wagon of wagons) N += (crews[wagon.id] ?? 0) * dominantHeads(wagon.items, daysOneCrew(q[cellKey("Lantai 2", "U1")]!, params.semi_frac));
  // heads of dominant activity can differ by zone; use max heads across zones for paid crew size
  const headsByWagon: Record<string, number> = {};
  for (const wagon of wagons) {
    let h = 0;
    for (const cyc of CYCLES) {
      for (const z of ZONES) {
        const days = daysOneCrew(q[cellKey(cyc, z)]!, params.semi_frac);
        h = Math.max(h, dominantHeads(wagon.items, days));
      }
    }
    headsByWagon[wagon.id] = h;
  }
  N = 0;
  for (const wagon of wagons) N += (crews[wagon.id] ?? 0) * (headsByWagon[wagon.id] ?? 0);

  const taktCount = W + Z - 1;
  const profile: number[] = [];
  for (let k = 0; k < taktCount; k++) {
    let people = 0;
    for (const cell of cells) {
      if (cell.technical) continue;
      if (k >= cell.taktStart && k < cell.taktStart + cell.taktSpan) {
        people += cell.n * (headsByWagon[cell.wagonId] ?? cell.heads);
      }
    }
    profile.push(people);
  }
  const peak = profile.length ? Math.max(...profile) : 0;
  let hokTotal = 0;
  for (const wagon of wagons) {
    hokTotal += (crews[wagon.id] ?? 0) * (headsByWagon[wagon.id] ?? 0) * Z * params.T;
  }
  const utilization = hokTotal === 0 ? 0 : hokWork / hokTotal;
  const deadlineGap = params.d_total === null ? null : D - params.d_total;
  return {
    T: params.T,
    Z,
    W,
    crewedWagons: wagons.length,
    curingSlots: slots,
    D,
    N,
    peak,
    profile,
    hokTotal,
    hokWork,
    utilization,
    deadlineGap,
    feasible: taktRealistic(params, commitments),
    cells,
    crews,
    s_min: params.s_min,
  };
}

export function shortWagons(plan: PlanSummary, uMin: number): PlanCell[] {
  return plan.cells.filter((c) => !c.technical && c.utilization + 1e-9 < uMin);
}

export function overTakt(plan: PlanSummary): PlanCell[] {
  return plan.cells.filter((c) => !c.technical && c.utilization > 1 + 1e-9);
}

export function densityOf(area: number, people: number): number {
  if (people <= 0) return Number.POSITIVE_INFINITY;
  return area / people;
}
