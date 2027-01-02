import { CONFIGS } from "./labour";
import { bundleMetrics, snapshotMetric, stdevPopulation } from "./metrics";
import { createRng, rollInt } from "./rng";
import { buildPlan, eta } from "./takt";
import type {
  Commitment,
  Disturbance,
  Mode,
  Params,
  PreDraw,
  ReplicationStats,
  SimCell,
  SimState,
} from "./types";

export function preDraw(params: Params, seed: number, crewedWagons: number, zones: number): PreDraw[] {
  const rng = createRng(seed);
  const draws: PreDraw[] = [];
  for (let zoneIndex = 0; zoneIndex < zones; zoneIndex++) {
    for (let wagonIndex = 0; wagonIndex < crewedWagons; wagonIndex++) {
      const dice = rollInt(rng, params.dice_lo, params.dice_hi);
      draws.push({
        zoneIndex,
        wagonIndex,
        dice,
        phi: dice / params.dice_c0,
        uG1: rng(),
        uG2: rng(),
        uG3: rng(),
        uG4: rng(),
      });
    }
  }
  return draws;
}

function findCell(cells: SimCell[], wagonId: string, zoneIndex: number): SimCell | undefined {
  return cells.find((c) => c.wagonId === wagonId && c.zoneIndex === zoneIndex);
}

/** Gangguan Workshop deterministik. Nilai sel dan besar perubahan adalah ASUMSI implementasi. */
export function workshopDisturbances(params: Params, cells: SimCell[]): Disturbance[] {
  const wagons = CONFIGS[params.wagonConfig].wagons;
  const first = wagons[0]?.id ?? "bkb";
  const second = wagons[1]?.id ?? first;
  const besi = wagons.find((w) => w.id === "besi")?.id ?? wagons[Math.min(2, wagons.length - 1)]!.id;
  const cor = wagons.find((w) => w.id === "cor")?.id ?? wagons[wagons.length - 1]!.id;
  // Sel dipilih agar satu regu absen atau kenaikan kuantitas membuat durasi melampaui takt pada kasus bawaan.
  const g1 = findCell(cells, besi, 0) ?? findCell(cells, first, 0);
  const g2 = findCell(cells, cor, 0);
  const g3 = findCell(cells, besi, 2) ?? findCell(cells, first, 2);
  const g4 = findCell(cells, second, 0);
  const list: Disturbance[] = [];
  if (g1) {
    list.push({
      code: "G1",
      cellId: g1.id,
      announceTakt: g1.plannedStart,
      detail: "Satu regu absen pada Pembesian zona Z1 Lantai 1.",
      crewDelta: -1,
      materialDelayTakt: 0,
      quantityFactor: 1,
    });
  }
  if (g2) {
    list.push({
      code: "G2",
      cellId: g2.id,
      announceTakt: g2.plannedStart,
      detail: "Beton ready mix terlambat satu takt pada pengecoran zona Z1 Lantai 1. Menambah regu tidak mengatasi keterlambatan material.",
      crewDelta: 0,
      materialDelayTakt: 1,
      quantityFactor: 1,
    });
  }
  if (g3) {
    list.push({
      code: "G3",
      cellId: g3.id,
      announceTakt: g3.plannedStart,
      detail: "Perubahan desain menaikkan kuantitas pembesian zona Z3 Tangga Lantai 1 sebesar 25 persen.",
      crewDelta: 0,
      materialDelayTakt: 0,
      quantityFactor: 1.25,
    });
  }
  if (g4) {
    list.push({
      code: "G4",
      cellId: g4.id,
      announceTakt: g4.plannedStart,
      detail: "Pekerjaan ulang menaikkan kuantitas bekisting pelat zona Z1 Lantai 1 sebesar 50 persen.",
      crewDelta: 0,
      materialDelayTakt: 0,
      quantityFactor: 1.5,
    });
  }
  return list;
}

function randomDisturbances(params: Params, cells: SimCell[], draws: PreDraw[]): Disturbance[] {
  const list: Disturbance[] = [];
  for (const cell of cells) {
    if (cell.technical) continue;
    const draw = draws.find((d) => d.zoneIndex === cell.zoneIndex && d.wagonIndex === cell.wagonIndex);
    if (!draw) continue;
    if (params.p_g1 > 0 && draw.uG1 < params.p_g1) {
      list.push({
        code: "G1",
        cellId: cell.id,
        announceTakt: cell.plannedStart,
        detail: "Regu absen diundi dari seed.",
        crewDelta: -1,
        materialDelayTakt: 0,
        quantityFactor: 1,
      });
    }
    if (params.p_g2 > 0 && draw.uG2 < params.p_g2) {
      list.push({
        code: "G2",
        cellId: cell.id,
        announceTakt: cell.plannedStart,
        detail: "Material terlambat diundi dari seed.",
        crewDelta: 0,
        materialDelayTakt: 1,
        quantityFactor: 1,
      });
    }
    if (params.p_g3 > 0 && draw.uG3 < params.p_g3) {
      list.push({
        code: "G3",
        cellId: cell.id,
        announceTakt: cell.plannedStart,
        detail: "Perubahan desain diundi dari seed.",
        crewDelta: 0,
        materialDelayTakt: 0,
        quantityFactor: 1.2,
      });
    }
    if (params.p_g4 > 0 && draw.uG4 < params.p_g4) {
      list.push({
        code: "G4",
        cellId: cell.id,
        announceTakt: cell.plannedStart,
        detail: "Pekerjaan ulang diundi dari seed.",
        crewDelta: 0,
        materialDelayTakt: 0,
        quantityFactor: 1.2,
      });
    }
  }
  return list;
}

export function createSim(
  params: Params,
  mode: Mode,
  commitments?: Record<string, Commitment>,
  seed = params.seed,
  simplifiedSequence = false,
  autoCascade = mode === "workshop",
): SimState {
  const plan = buildPlan(params, commitments);
  const draws = preDraw(params, seed, plan.crewedWagons, plan.Z);
  const cells: SimCell[] = plan.cells.map((c) => {
    const draw = draws.find((d) => d.zoneIndex === c.zoneIndex && d.wagonIndex === c.wagonIndex);
    const phi = mode === "lanjutan" && params.use_dice && draw ? draw.phi : 1;
    return {
      id: c.id,
      wagonId: c.wagonId,
      wagonName: c.wagonName,
      technical: c.technical,
      cycle: c.cycle,
      zone: c.zone,
      zoneIndex: c.zoneIndex,
      wagonIndex: c.wagonIndex,
      plannedStart: c.taktStart,
      plannedSpan: c.taktSpan,
      baseWorkDays: c.d1,
      quantityFactor: 1,
      n: c.n,
      heads: c.heads,
      phi,
      absent: 0,
      materialReadyTakt: c.taktStart,
      actualStart: null,
      actualFinish: null,
      remaining: c.d1,
      status: "belum",
      usedBuffer: false,
      forcedWorkshopFinish: false,
      workingTakts: 0,
    };
  });
  const disturbances =
    mode === "workshop" ? workshopDisturbances(params, cells) : randomDisturbances(params, cells, draws);
  return {
    takt: 0,
    cells,
    paused: false,
    finished: false,
    triggerCellId: null,
    history: [],
    hokUsed: 0,
    hokAction: 0,
    hokWaitingSaved: 0,
    log: ["Pelaksanaan dimulai."],
    pending: [],
    actions: [],
    disturbances,
    measured: {},
    seed,
    draws,
    resolvedTriggers: [],
    simplifiedSequence,
    autoCascade,
    bufferRemaining: Math.max(0, params.buffer_takt),
  };
}

function applyAnnouncements(sim: SimState): void {
  for (const d of sim.disturbances) {
    if (d.announceTakt !== sim.takt) continue;
    const cell = sim.cells.find((c) => c.id === d.cellId);
    if (!cell) continue;
    if (d.crewDelta !== 0) cell.absent = Math.max(0, cell.absent - d.crewDelta);
    if (d.materialDelayTakt > 0) cell.materialReadyTakt = Math.max(cell.materialReadyTakt, cell.plannedStart + d.materialDelayTakt);
    if (d.quantityFactor !== 1) {
      cell.quantityFactor = d.quantityFactor;
      cell.remaining = cell.baseWorkDays * cell.quantityFactor;
    }
    sim.log.push(`Takt ${sim.takt + 1}: gangguan diumumkan. ${d.detail}`);
  }
}

function predecessorDone(sim: SimState, cell: SimCell, takt: number): boolean {
  if (cell.zoneIndex > 0) {
    const prevZone = sim.cells.find((c) => c.wagonId === cell.wagonId && c.zoneIndex === cell.zoneIndex - 1 && c.technical === cell.technical);
    if (prevZone && (prevZone.actualFinish === null || prevZone.actualFinish > takt)) {
      if (!(prevZone.usedBuffer && takt >= prevZone.plannedStart + prevZone.plannedSpan)) return false;
    }
  }
  if (!cell.technical && cell.wagonIndex > 0) {
    const prevWagon = sim.cells.find(
      (c) => c.zoneIndex === cell.zoneIndex && c.wagonIndex === cell.wagonIndex - 1 && !c.technical,
    );
    if (prevWagon && (prevWagon.actualFinish === null || prevWagon.actualFinish > takt)) {
      if (!(prevWagon.usedBuffer && takt >= prevWagon.plannedStart + prevWagon.plannedSpan)) return false;
    }
  }
  if (cell.technical) {
    const pour = sim.cells.find((c) => c.zoneIndex === cell.zoneIndex && !c.technical && c.wagonName === "Pengecoran")
      ?? sim.cells.filter((c) => c.zoneIndex === cell.zoneIndex && !c.technical).sort((a, b) => b.wagonIndex - a.wagonIndex)[0];
    if (pour && (pour.actualFinish === null || pour.actualFinish > takt)) return false;
  }
  if (!sim.simplifiedSequence && !cell.technical && cell.wagonIndex === 0 && cell.zoneIndex >= 5) {
    const below = sim.cells.find((c) => c.zoneIndex === cell.zoneIndex - 5 && c.technical);
    if (below && (below.actualFinish === null || below.actualFinish > takt)) {
      if (!(below.usedBuffer && takt >= below.plannedStart + below.plannedSpan)) return false;
    }
  }
  return true;
}

function recordMeasured(sim: SimState, cell: SimCell, params: Params): void {
  if (cell.technical || cell.actualStart === null || cell.actualFinish === null) return;
  const nEff = Math.max(1, cell.n - cell.absent);
  const plannedDays = cell.baseWorkDays / (Math.max(cell.n, 1) * eta(Math.max(cell.n, 1), params.delta, params.eta_min));
  const actualDays = (cell.baseWorkDays * cell.quantityFactor) / (nEff * eta(nEff, params.delta, params.eta_min) * cell.phi);
  const factor = actualDays <= 0 ? 1 : plannedDays / actualDays;
  const list = sim.measured[cell.wagonId] ?? [];
  list.push(factor);
  sim.measured[cell.wagonId] = list;
}

export function stepSim(sim: SimState, params: Params, mode: Mode): SimState {
  if (sim.finished || sim.paused) return sim;
  const next: SimState = structuredClone(sim);
  for (const effect of next.pending.filter((p) => p.atTakt <= next.takt)) {
    const cell = next.cells.find((c) => c.id === effect.cellId);
    if (!cell) continue;
    if (effect.kind === "tambah-regu") {
      const restore = Math.min(cell.absent, effect.deltaCrews);
      cell.absent -= restore;
      cell.n += effect.deltaCrews - restore;
    }
    if (effect.kind === "tahan") {
      for (const other of next.cells) {
        if (other.zoneIndex === cell.zoneIndex && other.wagonIndex > cell.wagonIndex && other.actualStart === null) {
          other.plannedStart += effect.holdTakt;
          other.materialReadyTakt += effect.holdTakt;
        }
      }
    }
    if (effect.kind === "susun" && params.zones_independent) {
      const swapWith = cell.zoneIndex + 1;
      for (const other of next.cells) {
        if (other.actualStart !== null) continue;
        if (other.zoneIndex === cell.zoneIndex) other.plannedStart += 0;
      }
      const a = next.cells.filter((c) => c.zoneIndex === cell.zoneIndex);
      const b = next.cells.filter((c) => c.zoneIndex === swapWith);
      if (b.length > 0) {
        for (const c of a) {
          const mate = b.find((x) => x.wagonId === c.wagonId);
          if (!mate || mate.actualStart !== null) continue;
          const tmp = c.plannedStart;
          c.plannedStart = mate.plannedStart;
          mate.plannedStart = tmp;
        }
        next.log.push(`Takt ${next.takt + 1}: susunan zona ${cell.zone} ditukar dengan zona berikutnya.`);
      }
    }
  }
  next.pending = next.pending.filter((p) => p.atTakt > next.takt);
  applyAnnouncements(next);

  const order = [...next.cells].sort((a, b) => a.zoneIndex - b.zoneIndex || a.wagonIndex - b.wagonIndex);
  for (const cell of order) {
    if (cell.status === "selesai") continue;
    if (next.takt < cell.plannedStart) continue;
    if (next.takt < cell.materialReadyTakt) continue;
    if (!predecessorDone(next, cell, next.takt)) continue;
    if (cell.actualStart === null) {
      cell.actualStart = next.takt;
      cell.status = "berjalan";
    }
    if (cell.technical) {
      cell.workingTakts += 1;
      if (cell.workingTakts >= cell.plannedSpan) {
        cell.status = "selesai";
        cell.actualFinish = next.takt + 1;
        cell.remaining = 0;
      }
      continue;
    }
    const nEff = Math.max(0, cell.n - cell.absent);
    if (nEff <= 0) {
      cell.workingTakts += 1;
      continue;
    }
    const production = nEff * eta(nEff, params.delta, params.eta_min) * cell.phi * params.T;
    cell.remaining -= production;
    cell.workingTakts += 1;
    next.hokUsed += nEff * cell.heads * params.T;
    if (cell.remaining <= 1e-8) {
      cell.remaining = 0;
      cell.status = "selesai";
      cell.actualFinish = next.takt + 1;
      recordMeasured(next, cell, params);
    } else if (mode === "workshop" && cell.workingTakts >= 2) {
      cell.remaining = 0;
      cell.status = "selesai";
      cell.actualFinish = next.takt + 1;
      cell.forcedWorkshopFinish = true;
      recordMeasured(next, cell, params);
      next.log.push(`Takt ${next.takt + 1}: sel ${cell.wagonName} ${cell.cycle} ${cell.zone} diselesaikan pada takt kedua menurut aturan Mode Kelas.`);
    }
  }

  next.takt += 1;
  next.history.push(snapshotMetric(next, params));

  // Pemicu kendali: gangguan baru G1–G4 membuka Tahap 8. Rambatan tanpa gangguan sendiri dicatat, lalu dapat dilanjutkan otomatis.
  const lateCells = next.cells.filter((c) => {
    if (c.technical || c.status === "selesai") return false;
    if (next.resolvedTriggers.includes(c.id)) return false;
    return next.takt >= c.plannedStart + c.plannedSpan + params.theta - 1;
  });
  for (const cell of lateCells) {
    const own = next.disturbances.some((d) => d.cellId === cell.id);
    if (own) continue;
    next.log.push(
      `Takt ${next.takt}: efek rambat. Sel ${cell.wagonName} ${cell.cycle} ${cell.zone} terlambat karena sel sebelumnya terlambat. Deviasi tetap dicatat.`,
    );
    if (next.autoCascade) next.resolvedTriggers.push(cell.id);
  }
  const trigger = lateCells.find((c) => next.disturbances.some((d) => d.cellId === c.id))
    ?? (next.autoCascade ? undefined : lateCells.find((c) => !next.resolvedTriggers.includes(c.id)));
  if (trigger) {
    next.paused = true;
    next.triggerCellId = trigger.id;
    const own = next.disturbances.find((d) => d.cellId === trigger.id);
    next.log.push(
      own
        ? `Takt ${next.takt}: gangguan pada sel ${trigger.wagonName} ${trigger.cycle} ${trigger.zone} membuat sel terlambat satu takt. Pilih tindakan kendali.`
        : `Takt ${next.takt}: efek rambat pada sel ${trigger.wagonName} ${trigger.cycle} ${trigger.zone}. Pilih tindakan kendali karena pelanjutan otomatis tidak aktif.`,
    );
  }
  if (next.cells.every((c) => c.status === "selesai")) {
    next.finished = true;
    next.paused = false;
    next.triggerCellId = null;
    next.log.push(`Pelaksanaan selesai pada hari ${next.takt * params.T}.`);
  }
  return next;
}

export function runUntilPause(sim: SimState, params: Params, mode: Mode, limit = 400): SimState {
  let state = sim;
  let guard = 0;
  while (!state.finished && !state.paused && guard < limit) {
    state = stepSim(state, params, mode);
    guard += 1;
  }
  return state;
}

export function runReplication(params: Params, mode: Mode, commitments: Record<string, Commitment> | undefined, count: number): ReplicationStats {
  count = Number.isFinite(count) ? Math.max(1, Math.ceil(count)) : 1;
  const seeds: number[] = [];
  const finishDays: number[] = [];
  const onTime: number[] = [];
  for (let i = 0; i < count; i++) {
    const seed = params.seed + i;
    seeds.push(seed);
    let sim = createSim(params, mode, commitments, seed, true);
    let guard = 0;
    while (!sim.finished && guard < 500) {
      if (sim.paused && sim.triggerCellId) {
        sim.resolvedTriggers.push(sim.triggerCellId);
        sim.paused = false;
        sim.triggerCellId = null;
        sim.actions.push({
          code: "TK6",
          cellId: sim.resolvedTriggers[sim.resolvedTriggers.length - 1]!,
          disturbance: null,
          takt: sim.takt,
          costHok: 0,
          delayTakt: 0,
          note: "Replikasi menerima keterlambatan dan melaporkannya.",
          exceededDensity: false,
        });
      }
      sim = stepSim(sim, params, mode);
      guard += 1;
    }
    const metrics = bundleMetrics(sim, params);
    finishDays.push(metrics.finishDay);
    onTime.push(metrics.onTimeRatio);
  }
  return {
    seeds,
    finishDays,
    mean: finishDays.reduce((a, v) => a + v, 0) / finishDays.length,
    stdev: stdevPopulation(finishDays),
    min: Math.min(...finishDays),
    max: Math.max(...finishDays),
    onTimeMean: onTime.reduce((a, v) => a + v, 0) / onTime.length,
  };
}
