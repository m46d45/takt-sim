import { formatNumber } from "./report";
import { crewLimit } from "./takt";
import type { ActionCode, ActionRecord, ControlFeedback, DisturbanceCode, Params, Session, SimCell, SimState } from "./types";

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

export function bufferRemainingOf(sim: SimState, params: Params): number {
  if (typeof sim.bufferRemaining === "number") return Math.max(0, sim.bufferRemaining);
  const used = sim.cells.filter((c) => c.usedBuffer).length;
  return Math.max(0, params.buffer_takt - used);
}

export interface ActionPreview {
  code: ActionCode;
  costHok: number;
  delayTakt: number;
  disabled: boolean;
  canReduceDuration: boolean;
  badge: string;
  note: string;
}

function densityState(params: Params, cell: SimCell) {
  const area = params.geometry.bay_x * (params.geometry.span_AB + params.geometry.span_BC);
  const limit = crewLimit(area, params.s_min, cell.heads || 1);
  const deltaCrews = Math.min(params.delta_siaga, 1);
  const nextN = cell.n - cell.absent + deltaCrews;
  return { limit, deltaCrews, nextN, exceeded: nextN > limit };
}

/** Perkiraan kartu pemulihan, diselaraskan dengan applyAction. */
export function previewAction(session: Session, code: ActionCode, cellId: string): ActionPreview {
  const sim = session.sim;
  const cell = sim?.cells.find((c) => c.id === cellId);
  const delayTakt = actionDelay(code, session.params);
  if (!sim || !cell) {
    return {
      code,
      costHok: 0,
      delayTakt,
      disabled: true,
      canReduceDuration: false,
      badge: "Tidak tersedia",
      note: "Tidak ada sel pemicu.",
    };
  }
  const dist = disturbanceOf(sim, cellId);
  const { limit, deltaCrews, exceeded } = densityState(session.params, cell);
  const remaining = bufferRemainingOf(sim, session.params);

  if (code === "TK1a" || code === "TK1b") {
    if (dist?.code === "G2") {
      return {
        code,
        costHok: session.params.m,
        delayTakt,
        disabled: true,
        canReduceDuration: false,
        badge: "Tidak mengatasi material",
        note: "Gangguan material tidak dapat diatasi dengan menambah regu. Kapasitas tidak berubah.",
      };
    }
    if (exceeded) {
      return {
        code,
        costHok: session.params.m,
        delayTakt,
        disabled: true,
        canReduceDuration: false,
        badge: "Dibatasi kepadatan zona",
        note: `Penambahan regu melampaui kepadatan (batas ${limit} regu). Durasi tidak diperpendek.`,
      };
    }
    const restoring = cell.absent > 0;
    return {
      code,
      costHok: actionCost(code, session.params, cell.heads, deltaCrews),
      delayTakt,
      disabled: false,
      canReduceDuration: true,
      badge: restoring ? "Memulihkan kapasitas" : "Menambah kapasitas",
      note:
        code === "TK1a"
          ? `Regu siaga menambah kapasitas ${deltaCrews} regu pada takt ini.`
          : `Regu dari luar dimobilisasi. Efek berlaku setelah jeda ${delayTakt} takt.`,
    };
  }

  if (code === "TK3") {
    if (session.params.buffer_takt <= 0 || remaining <= 0) {
      return {
        code,
        costHok: actionCost(code, session.params, cell.heads, deltaCrews),
        delayTakt,
        disabled: true,
        canReduceDuration: false,
        badge: "Buffer habis",
        note:
          session.params.buffer_takt <= 0
            ? "Rencana tidak menyediakan buffer waktu."
            : "Kuota buffer waktu sudah terpakai.",
      };
    }
    return {
      code,
      costHok: actionCost(code, session.params, cell.heads, deltaCrews),
      delayTakt,
      disabled: false,
      canReduceDuration: true,
      badge: `Sisa buffer ${remaining} takt`,
      note: `Buffer waktu dipakai. Sisa setelah tindakan: ${remaining - 1} dari ${session.params.buffer_takt} takt.`,
    };
  }

  if (code === "TK5" && !session.params.zones_independent) {
    return {
      code,
      costHok: actionCost(code, session.params, cell.heads, deltaCrews),
      delayTakt,
      disabled: true,
      canReduceDuration: false,
      badge: "Zona tidak independen",
      note: "Zona struktur tidak independen, sehingga susun ulang tidak mengubah urutan.",
    };
  }

  return {
    code,
    costHok: actionCost(code, session.params, cell.heads, deltaCrews),
    delayTakt,
    disabled: false,
    canReduceDuration: code !== "TK6",
    badge: code === "TK6" ? "Mencatat keterlambatan" : "Dapat dipakai",
    note: "",
  };
}

export function applyAction(session: Session, code: ActionCode, cellId: string): Session {
  if (!session.sim || !session.sim.paused || session.sim.triggerCellId !== cellId) {
    return session;
  }
  if (code === "TK3") {
    const remaining = bufferRemainingOf(session.sim, session.params);
    if (session.params.buffer_takt <= 0 || remaining <= 0) return session;
  }
  const sim: SimState = structuredClone(session.sim);
  const cell = sim.cells.find((c) => c.id === cellId);
  if (!cell) return session;
  const params = session.params;
  const dist = disturbanceOf(sim, cellId);
  const { limit, deltaCrews, exceeded } = densityState(params, cell);
  let note = "";

  if ((code === "TK1a" || code === "TK1b") && dist?.code === "G2") {
    note = "Gangguan material tidak dapat diatasi dengan menambah regu. Kapasitas tidak berubah.";
  } else if (code === "TK1a" || code === "TK1b") {
    if (exceeded) {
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
    const remaining = bufferRemainingOf(sim, params);
    sim.bufferRemaining = remaining - 1;
    cell.usedBuffer = true;
    note = `Buffer waktu dipakai. Sisa buffer ${sim.bufferRemaining} dari ${params.buffer_takt} takt. Gerbong hilir tidak ditunda oleh sel ini.`;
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
    note = `Gerbong hilir ditahan ${params.hold_takt} takt. HOK menunggu turun ${formatNumber(saved, 2)}.`;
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

  const cost =
    code === "TK1a" || code === "TK1b"
      ? dist?.code === "G2" || exceeded
        ? params.m
        : actionCost(code, params, cell.heads, deltaCrews)
      : actionCost(code, params, cell.heads, deltaCrews);
  sim.hokAction += cost;
  if (typeof sim.bufferRemaining !== "number") sim.bufferRemaining = bufferRemainingOf(sim, params);
  const record: ActionRecord = {
    code,
    cellId,
    disturbance: dist?.code ?? null,
    takt: sim.takt,
    costHok: cost,
    delayTakt: actionDelay(code, params),
    note,
    exceededDensity: exceeded && (code === "TK1a" || code === "TK1b"),
  };
  sim.actions.push(record);
  sim.resolvedTriggers.push(cellId);
  sim.paused = false;
  sim.triggerCellId = null;
  sim.log.push(`Tindakan kendali pada ${cell.wagonName} ${cell.cycle} ${cell.zone}. ${note}`);
  return { ...session, sim, currentStage: 7 };
}

function actionReason(code: ActionCode, disturbance: DisturbanceCode | null): string {
  if ((code === "TK1a" || code === "TK1b") && disturbance === "G2") {
    return "Kurang cocok: tambahan regu tidak mengatasi keterlambatan material.";
  }
  if (code === "TK1a" || code === "TK1b") {
    return "Menambah kapasitas tenaga kerja; paling relevan saat volume kerja atau ketersediaan regu menjadi penyebab.";
  }
  if (code === "TK3") return "Cocok untuk menyerap deviasi jadwal dan membatasi rambatan, bukan mempercepat sel pemicu.";
  if (code === "TK4") return "Cocok untuk mengurangi pekerja menunggu dengan menahan gerbong hilir, dengan konsekuensi jadwal hilir bergeser.";
  if (code === "TK5") return "Cocok bila zona independen memungkinkan urutan kerja ditukar; tidak menambah kapasitas.";
  return "Keterlambatan diterima dan dicatat; tidak ada tambahan kapasitas atau buffer.";
}

function displayCellLabel(cell: SimCell): string {
  const floor = cell.cycle === "Lantai 2" ? "Lantai 1" : cell.cycle === "Lantai 3" ? "Lantai 2" : "Lantai 3";
  const zone = cell.zone === "Tangga" ? "Z3 Tangga" : cell.zone === "U1" ? "Z1" : cell.zone === "U2" ? "Z2" : cell.zone === "U3" ? "Z4" : "Z5";
  return `${cell.wagonName} ${floor} ${zone}`;
}

function nextCellLabel(cell: SimCell | undefined): string {
  return cell ? displayCellLabel(cell) : "tidak ada sel berikutnya";
}

export function buildControlFeedback(before: SimState, after: SimState, params: Params): ControlFeedback | null {
  const record = after.actions.at(-1);
  if (!record) return null;
  const source = before.cells.find((cell) => cell.id === record.cellId);
  const result = after.cells.find((cell) => cell.id === record.cellId);
  if (!source || !result) return null;
  const nextWagon = before.cells.find(
    (cell) => !cell.technical && cell.zoneIndex === source.zoneIndex && cell.wagonIndex === source.wagonIndex + 1,
  );
  const nextZone = before.cells.find(
    (cell) => cell.zoneIndex === source.zoneIndex + 1 && cell.wagonIndex === source.wagonIndex && !cell.technical,
  );
  const workerBefore = Math.max(0, source.n - source.absent);
  const workerAfter = Math.max(0, result.n - result.absent);
  const workersAdded = workerAfter - workerBefore;
  const bufferUsed = Math.max(0, before.bufferRemaining - after.bufferRemaining);
  const waitingSaved = after.hokWaitingSaved - before.hokWaitingSaved;
  const mobilized = after.pending.find((effect) => effect.cellId === record.cellId && effect.kind === "tambah-regu");
  let cellEffect: string;
  let flowEffect: string;
  let resourceEffect = `Biaya tindakan ${formatNumber(record.costHok, 1)} HOK.`;

  if (record.code === "TK1a") {
    cellEffect = workersAdded > 0
      ? `Kapasitas langsung pada sel bertambah ${workersAdded} regu.`
      : "Regu yang absen dipulihkan; jumlah regu rencana tidak berubah.";
    flowEffect = `Sel berikutnya: ${nextCellLabel(nextWagon)}. Sel zona berikutnya: ${nextCellLabel(nextZone)}. Keduanya tetap mengikuti prasyarat penyelesaian sel ini.`;
    resourceEffect += ` Tenaga efektif pada sel: ${workerBefore} menjadi ${workerAfter} regu.`;
  } else if (record.code === "TK1b") {
    cellEffect = `Mobilisasi ${mobilized?.deltaCrews ?? Math.min(params.delta_siaga, 1)} regu dijadwalkan setelah jeda ${record.delayTakt} takt.`;
    flowEffect = `Sel berikutnya: ${nextCellLabel(nextWagon)}. Sel zona berikutnya: ${nextCellLabel(nextZone)}. Keduanya dapat menunggu sampai sel ini selesai.`;
    resourceEffect += ` Tambahan regu belum aktif pada takt keputusan.`;
  } else if (record.code === "TK3") {
    cellEffect = "Sel pemicu tetap mengerjakan sisa volumenya; satu takt buffer dipakai.";
    flowEffect = "Buffer memungkinkan gerbong/zona penerus mengikuti jadwal rencana tanpa menunggu sel ini melewati batas takt.";
    resourceEffect += ` Buffer terpakai ${bufferUsed} takt; sisa ${after.bufferRemaining} takt.`;
  } else if (record.code === "TK4") {
    cellEffect = "Durasi sel pemicu tidak berubah.";
    flowEffect = `Gerbong hilir pada zona yang sama ditahan ${params.hold_takt} takt; contohnya ${nextCellLabel(nextWagon)}.`;
    resourceEffect += ` Perkiraan HOK menunggu yang dihemat ${formatNumber(waitingSaved, 1)}.`;
  } else if (record.code === "TK5") {
    cellEffect = "Kapasitas sel pemicu tidak berubah.";
    flowEffect = `Zona berikutnya yang dapat dipertukarkan: ${nextCellLabel(nextZone)}.`;
    resourceEffect += " Tidak ada tambahan regu; dampak utama pada urutan aliran.";
  } else {
    cellEffect = "Tidak ada perubahan kapasitas atau durasi pada sel pemicu.";
    flowEffect = "Sel penerus tetap menunggu prasyarat; deviasi jadwal dapat merambat.";
    resourceEffect += " Tidak ada tambahan pekerja atau buffer.";
  }

  return {
    cellId: source.id,
    cellLabel: displayCellLabel(source),
    action: record.code,
    disturbance: record.disturbance,
    reason: actionReason(record.code, record.disturbance),
    cellEffect,
    flowEffect,
    resourceEffect,
    costHok: record.costHok,
  };
}
