import { crewLimit } from "./takt";
import type { ActionCode, ActionRecord, Params, Session, SimState } from "./types";

export const ACTION_CODES: ActionCode[] = ["TK1a", "TK1b", "TK3", "TK4", "TK5", "TK6"];

export function actionCost(code: ActionCode, params: Params, heads: number, deltaCrews: number): number {
  if (code === "TK6") return 0;
  if (code === "TK1a") return deltaCrews * heads * params.T + params.m;
  if (code === "TK1b") return deltaCrews * heads * params.T + deltaCrews * heads * params.m_mob + params.m;
  return params.m;
}

export function actionDelay(code: ActionCode, params: Params): number {
  if (code === "TK1b") return params.jeda_mobilisasi;
  if (code === "TK5") return params.jeda_susun;
  if (code === "TK1a") return params.jeda_siaga;
  return 0;
}

function disturbanceOf(sim: SimState, cellId: string) {
  return sim.disturbances.find((d) => d.cellId === cellId) ?? null;
}

export function applyAction(session: Session, code: ActionCode, cellId: string): Session {
  if (!session.sim || !session.sim.paused || session.sim.triggerCellId !== cellId) {
    return session;
  }
  const sim: SimState = structuredClone(session.sim);
  const cell = sim.cells.find((c) => c.id === cellId);
  if (!cell) return session;
  const params = session.params;
  const dist = disturbanceOf(sim, cellId);
  const deltaCrews = Math.min(params.delta_siaga, 1);
  let exceeded = false;
  let note = "";
  const area = params.geometry.bay_x * (params.geometry.span_AB + params.geometry.span_BC);
  const limit = crewLimit(area, params.s_min, cell.heads || 1);

  if ((code === "TK1a" || code === "TK1b") && dist?.code === "G2") {
    note = "Gangguan material tidak dapat diatasi dengan menambah regu. Kapasitas tidak berubah.";
  } else if (code === "TK1a" || code === "TK1b") {
    const nextN = cell.n - cell.absent + deltaCrews;
    if (nextN > limit) {
      exceeded = true;
      note = `Penambahan regu melampaui kepadatan (batas ${limit} regu). Durasi tidak diperpendek.`;
    } else if (code === "TK1a") {
      const restore = Math.min(cell.absent, deltaCrews);
      cell.absent -= restore;
      cell.n += deltaCrews - restore;
      note = `Regu siaga menambah kapasitas ${deltaCrews} regu pada takt ini.`;
    } else {
      sim.pending.push({
        atTakt: sim.takt + actionDelay(code, params),
        cellId,
        kind: "tambah-regu",
        deltaCrews,
        holdTakt: 0,
      });
      note = `Regu dari luar dimobilisasi. Efek berlaku setelah jeda ${actionDelay(code, params)} takt.`;
    }
  } else if (code === "TK3") {
    cell.usedBuffer = true;
    note = `Buffer waktu ${params.buffer_takt} takt dipakai. Wagon hilir tidak ditunda oleh sel ini.`;
  } else if (code === "TK4") {
    sim.pending.push({
      atTakt: sim.takt,
      cellId,
      kind: "tahan",
      deltaCrews: 0,
      holdTakt: params.hold_takt,
    });
    const downstream = sim.cells.filter((c) => c.zoneIndex === cell.zoneIndex && c.wagonIndex > cell.wagonIndex && !c.technical);
    const saved = downstream.reduce((a, c) => a + c.n * c.heads * params.hold_takt * params.T, 0);
    sim.hokWaitingSaved += saved;
    note = `Wagon hilir ditahan ${params.hold_takt} takt. HOK menunggu turun ${saved.toFixed(2)}.`;
  } else if (code === "TK5") {
    if (!params.zones_independent) {
      note = "Zona struktur tidak independen, sehingga susun ulang tidak mengubah urutan. Keterlambatan tetap dicatat.";
    } else {
      sim.pending.push({
        atTakt: sim.takt + actionDelay(code, params),
        cellId,
        kind: "susun",
        deltaCrews: 0,
        holdTakt: 0,
      });
      note = `Susun ulang zona berlaku setelah jeda ${actionDelay(code, params)} takt.`;
    }
  } else {
    note = "Keterlambatan diterima dan dilaporkan. Kapasitas tidak berubah.";
  }

  const cost = code === "TK1a" || code === "TK1b"
    ? (dist?.code === "G2" || exceeded ? params.m : actionCost(code, params, cell.heads, deltaCrews))
    : actionCost(code, params, cell.heads, deltaCrews);
  sim.hokAction += cost;
  const record: ActionRecord = {
    code,
    cellId,
    disturbance: dist?.code ?? null,
    takt: sim.takt,
    costHok: cost,
    delayTakt: actionDelay(code, params),
    note,
    exceededDensity: exceeded,
  };
  sim.actions.push(record);
  sim.resolvedTriggers.push(cellId);
  sim.paused = false;
  sim.triggerCellId = null;
  sim.log.push(`Tindakan kendali pada ${cell.wagonName} ${cell.cycle} ${cell.zone}. ${note}`);
  return { ...session, sim, currentStage: 7 };
}
