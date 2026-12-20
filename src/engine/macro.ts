import { curingSlots } from "./labour";
import { buildPlan } from "./takt";
import type { MacroResult, Params } from "./types";
import { CYCLES, ZONES } from "./types";

/** M1 */
export function durationSystem(W: number, Z: number, T: number): number {
  return (W + Z - 1) * T;
}

/** M2 */
export function taktFromDeadline(D: number, W: number, Z: number): number {
  return D / (W + Z - 1);
}

/** M3: selesai zona z (z mulai dari 1). */
export function finishZone(start: number, z: number, W: number, T: number): number {
  return start + (z + W - 1) * T;
}

/** M4: awal minimum sistem berikutnya, serah terima parsial. a(z') = z' pada versi 1. */
export function minStartPartial(
  startA: number,
  WA: number,
  TA: number,
  TB: number,
  ZB: number,
  g: number,
): number {
  let best = Number.NEGATIVE_INFINITY;
  for (let zp = 1; zp <= ZB; zp++) {
    const FA = finishZone(startA, zp, WA, TA);
    const need = FA + g - (zp - 1) * TB;
    if (need > best) best = need;
  }
  return best;
}

/** M5 */
export function minStartFull(startA: number, DA: number, g: number): number {
  return startA + DA + g;
}

/** M6 */
export function buildingDuration(finishes: number[]): number {
  return Math.max(...finishes);
}

export function evaluateMacro(params: Params, systemsDefined: boolean): MacroResult {
  const plan = buildPlan(params);
  const W = plan.W;
  const Z = plan.Z;
  const T = params.T;
  const D1 = durationSystem(W, Z, T);
  const start1 = params.s1_start;
  const finish1 = start1 + D1;
  const W2 = params.s2_W;
  const Z2 = params.s2_Z;
  const T2 = params.s2_T;
  const D2 = durationSystem(W2, Z2, T2);
  const minStart =
    params.handover === "penuh"
      ? minStartFull(start1, D1, params.g)
      : minStartPartial(start1, W, T, T2, Z2, params.g);
  const start2 = Math.max(params.s2_start, 0);
  const handoverOk = start2 + 1e-9 >= minStart;
  const finish2 = start2 + D2;
  const building = buildingDuration([finish1, finish2]);
  const deadlineOk = params.d_total === null ? true : building <= params.d_total + 1e-9;
  const warnings: string[] = [];
  if (!systemsDefined) warnings.push("Kedua sistem takt belum didefinisikan.");
  if (!handoverOk) {
    warnings.push(
      `Sistem penyelesaian dan MEP mulai pada hari ${start2}, sebelum batas serah terima hari ${minStart.toFixed(1)}.`,
    );
  }
  // Peringatan per lantai: S2 tidak boleh mulai pada suatu lantai sebelum struktur lantai itu selesai.
  const zonesPerFloor = ZONES.length;
  const slots = curingSlots(params.curing_days, T);
  void slots;
  for (let f = 0; f < CYCLES.length; f++) {
    const lastZone = (f + 1) * zonesPerFloor; // 1-based zone index of last zone on floor
    const structureDone = finishZone(start1, lastZone, W, T);
    const s2FloorStart = start2 + f * zonesPerFloor * T2;
    if (s2FloorStart + 1e-9 < structureDone + params.g) {
      warnings.push(
        `Penyelesaian dan MEP pada ${CYCLES[f]} mulai sebelum struktur lantai itu selesai ditambah jeda.`,
      );
    }
  }
  if (!deadlineOk) warnings.push("Durasi total bangunan melampaui tenggat pemilik.");
  return {
    s1: { W, Z, T, D: D1, start: start1, finish: finish1 },
    s2: { W: W2, Z: Z2, T: T2, D: D2, start: start2, finish: finish2 },
    building,
    handoverOk,
    handoverMinStart: minStart,
    deadlineOk,
    warnings,
  };
}
