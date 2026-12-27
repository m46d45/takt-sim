import type { MetricBundle, Params, SimCell, SimState, TaktMetric } from "./types";

function crewed(cells: SimCell[]): SimCell[] {
  return cells.filter((c) => !c.technical);
}

export function onTimeRatio(cells: SimCell[]): number {
  const list = crewed(cells);
  if (list.length === 0) return 0;
  const ok = list.filter(
    (c) =>
      c.actualStart !== null &&
      c.actualFinish !== null &&
      c.actualStart === c.plannedStart &&
      c.actualFinish === c.plannedStart + c.plannedSpan,
  ).length;
  return ok / list.length;
}

export function wipZones(cells: SimCell[], takt: number): number {
  const zones = new Set(cells.map((c) => c.zoneIndex));
  let wip = 0;
  for (const z of zones) {
    const mine = crewed(cells).filter((c) => c.zoneIndex === z);
    if (mine.length === 0) continue;
    const first = mine.reduce((a, c) => (c.wagonIndex < a.wagonIndex ? c : a));
    const last = mine.reduce((a, c) => (c.wagonIndex > a.wagonIndex ? c : a));
    const started = first.actualStart !== null && first.actualStart <= takt;
    const done = last.actualFinish !== null && last.actualFinish <= takt;
    if (started && !done) wip += 1;
  }
  return wip;
}

export function cycleTimes(cells: SimCell[]): number[] {
  const zones = [...new Set(cells.map((c) => c.zoneIndex))];
  const out: number[] = [];
  for (const z of zones) {
    const mine = crewed(cells).filter((c) => c.zoneIndex === z);
    const first = mine.reduce((a, c) => (c.wagonIndex < a.wagonIndex ? c : a));
    const last = mine.reduce((a, c) => (c.wagonIndex > a.wagonIndex ? c : a));
    if (first.actualStart !== null && last.actualFinish !== null) {
      out.push(last.actualFinish - first.actualStart);
    }
  }
  return out;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, v) => a + v, 0) / values.length;
}

export function throughputAt(cells: SimCell[], takt: number): number {
  const zones = new Set(cells.map((c) => c.zoneIndex));
  let n = 0;
  for (const z of zones) {
    const mine = crewed(cells).filter((c) => c.zoneIndex === z);
    const last = mine.reduce((a, c) => (c.wagonIndex > a.wagonIndex ? c : a));
    if (last.actualFinish === takt) n += 1;
  }
  return n;
}

export function snapshotMetric(sim: SimState, params: Params): TaktMetric {
  const plannedTakts = Math.max(...sim.cells.map((c) => c.plannedStart + c.plannedSpan), 0);
  const day = sim.takt * params.T;
  const plannedDay = Math.min(sim.takt, plannedTakts) * params.T;
  const cycles = cycleTimes(sim.cells);
  return {
    takt: sim.takt,
    day,
    deviationDays: day - plannedDay,
    onTimeRatio: onTimeRatio(sim.cells),
    wip: wipZones(sim.cells, sim.takt),
    cycleTimeMean: mean(cycles),
    throughput: throughputAt(sim.cells, sim.takt),
    hokUsed: sim.hokUsed,
    hokAction: sim.hokAction,
    hokWaitingSaved: sim.hokWaitingSaved,
    workersActive: sim.cells.reduce((total, cell) => {
      const workedLastTakt =
        !cell.technical &&
        cell.actualStart !== null &&
        cell.actualStart < sim.takt &&
        (cell.actualFinish === null || cell.actualFinish >= sim.takt);
      return workedLastTakt ? total + Math.max(0, cell.n - cell.absent) * cell.heads : total;
    }, 0),
  };
}

/** Deviasi hidup: keterlambatan terbesar sel terhadap rencana, dalam hari. 0 = sesuai jadwal. */
export function liveDeviationDays(sim: SimState, params: Params): number {
  let slipTakts = 0;
  for (const cell of sim.cells) {
    if (cell.technical) continue;
    const plannedFinish = cell.plannedStart + cell.plannedSpan;
    if (cell.actualStart !== null) {
      slipTakts = Math.max(slipTakts, cell.actualStart - cell.plannedStart);
    }
    if (cell.actualFinish !== null) {
      slipTakts = Math.max(slipTakts, cell.actualFinish - plannedFinish);
    } else if (sim.takt >= plannedFinish) {
      slipTakts = Math.max(slipTakts, sim.takt - plannedFinish + 1);
    }
  }
  return Math.max(0, slipTakts) * params.T;
}

export function bundleMetrics(sim: SimState, params: Params): MetricBundle {
  const plannedDay = Math.max(...sim.cells.map((c) => c.plannedStart + c.plannedSpan), 0) * params.T;
  const finishDay = sim.takt * params.T;
  const cycles = cycleTimes(sim.cells);
  const last = sim.history[sim.history.length - 1];
  const hokAction = sim.hokAction;
  const hokUsed = sim.hokUsed;
  const workerSnapshots = sim.history
    .map((entry) => entry.workersActive)
    .filter((workers): workers is number => typeof workers === "number" && Number.isFinite(workers));
  return {
    deviationDays: finishDay - plannedDay,
    onTimeRatio: onTimeRatio(sim.cells),
    wip: wipZones(sim.cells, sim.takt),
    cycleTimeMean: mean(cycles),
    throughputLast: last ? last.throughput : 0,
    hokUsed,
    hokAction,
    hokWaitingSaved: sim.hokWaitingSaved,
    peakWorkers: workerSnapshots.length > 0 ? Math.max(...workerSnapshots) : null,
    costRp: params.wage === null ? null : (hokUsed + hokAction) * params.wage,
    finishDay,
    plannedDay,
  };
}

export function stdevPopulation(values: number[]): number {
  if (values.length === 0) return 0;
  const m = values.reduce((a, v) => a + v, 0) / values.length;
  const v = values.reduce((a, x) => a + (x - m) * (x - m), 0) / values.length;
  return Math.sqrt(v);
}
