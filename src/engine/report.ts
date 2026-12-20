import { AHSP, crewOf } from "./ahsp";
import { changedParams } from "./defaults";
import { CONFIGS } from "./labour";
import { bundleMetrics } from "./metrics";
import { buildPlan } from "./takt";
import type { Session } from "./types";

export const DISCLAIMER =
  "Angka pada laporan ini berasal dari model ajar Takt Sim dan bukan spesifikasi lapangan.";

export function formatNumber(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

export interface ReportModel {
  app: string;
  affiliation: string;
  scenario: string;
  mode: string;
  seed: number;
  stampedAt: string;
  changed: { key: string; label: string; status: string; value: string }[];
  metrics: {
    deviationDays: number;
    onTimeRatio: number;
    wip: number;
    cycleTimeMean: number | null;
    throughputLast: number;
    hokUsed: number;
    hokAction: number;
    hokWaitingSaved: number;
    costRp: number | null;
    finishDay: number;
    plannedDay: number;
  } | null;
  productivity: { wagon: string; ahsp: string; tim: string; terukur: string }[];
  actions: { code: string; cellId: string; disturbance: string; note: string; costHok: number }[];
  planLine: string;
}

export function buildReport(session: Session, stampedAt = new Date().toISOString()): ReportModel {
  const plan = buildPlan(session.params, session.commitments);
  const metrics = session.sim ? bundleMetrics(session.sim, session.params) : null;
  const productivity = CONFIGS[session.params.wagonConfig].wagons.map((wagon) => {
    const commitment = session.commitments[wagon.id];
    const measured = session.sim?.measured[wagon.id];
    const measuredMean =
      measured && measured.length > 0 ? measured.reduce((a, v) => a + v, 0) / measured.length : null;
    const heads = wagon.items[0] ? crewOf(wagon.items[0].startsWith("cor") ? "cor" : wagon.items[0].startsWith("besi") ? "besi_kolbal" : "bekisting").heads : 0;
    void heads;
    return {
      wagon: wagon.name,
      ahsp: "AHSP",
      tim: commitment ? `${commitment.source} ${formatNumber(commitment.outputFactor, 2)}` : "belum diisi",
      terukur: measuredMean === null ? "belum ada" : formatNumber(measuredMean, 3),
    };
  });
  return {
    app: "Takt Sim",
    affiliation: "ICE Center ITB",
    scenario: session.scenario,
    mode: session.mode,
    seed: session.sim?.seed ?? session.params.seed,
    stampedAt,
    changed: changedParams(session.params),
    metrics,
    productivity,
    actions: (session.sim?.actions ?? []).map((a) => ({
      code: a.code,
      cellId: a.cellId,
      disturbance: a.disturbance ?? "tanpa gangguan tercatat",
      note: a.note,
      costHok: a.costHok,
    })),
    planLine: `T ${plan.T}; W ${plan.W}; Z ${plan.Z}; D ${plan.D}; s_min ${formatNumber(plan.s_min, 1)}`,
  };
}

export function reportText(report: ReportModel): string {
  const lines = [
    report.app,
    report.affiliation,
    `Skenario: ${report.scenario}`,
    `Mode: ${report.mode}`,
    `Seed: ${report.seed}`,
    `Stempel waktu: ${report.stampedAt}`,
    `Rencana: ${report.planLine}`,
    "Parameter yang berubah dari nilai awal:",
  ];
  if (report.changed.length === 0) lines.push("- tidak ada");
  for (const row of report.changed) lines.push(`- ${row.label}: ${row.value} (${row.status})`);
  lines.push("Produktivitas:");
  for (const row of report.productivity) {
    lines.push(`- ${row.wagon}: AHSP ${row.ahsp}; disanggupi tim ${row.tim}; terukur ${row.terukur}`);
  }
  if (report.metrics) {
    const m = report.metrics;
    lines.push("Metrik:");
    lines.push(`- R1 deviasi hari: ${formatNumber(m.deviationDays, 1)}`);
    lines.push(`- R2 takt tepat waktu: ${formatNumber(m.onTimeRatio * 100, 1)} persen`);
    lines.push(`- R3 WIP zona: ${formatNumber(m.wip, 0)}`);
    lines.push(`- R4 cycle time zona: ${m.cycleTimeMean === null ? "belum ada" : formatNumber(m.cycleTimeMean, 2)}`);
    lines.push(`- R5 throughput: ${formatNumber(m.throughputLast, 0)}`);
    lines.push(`- R6 HOK terpakai: ${formatNumber(m.hokUsed, 2)}`);
    lines.push(`- R6 HOK tindakan: ${formatNumber(m.hokAction, 2)}`);
    lines.push(`- R6 HOK menunggu yang dihemat: ${formatNumber(m.hokWaitingSaved, 2)}`);
    lines.push(`- Hari selesai: ${formatNumber(m.finishDay, 0)}`);
    lines.push(`- Hari rencana: ${formatNumber(m.plannedDay, 0)}`);
    if (m.costRp !== null) lines.push(`- Biaya: ${formatNumber(m.costRp, 0)} rupiah`);
  } else {
    lines.push("Metrik: pelaksanaan belum dijalankan.");
  }
  lines.push("Tindakan per gangguan:");
  if (report.actions.length === 0) lines.push("- belum ada");
  for (const a of report.actions) {
    lines.push(`- ${a.code} pada ${a.cellId}; gangguan ${a.disturbance}; biaya ${formatNumber(a.costHok, 2)} HOK; ${a.note}`);
  }
  lines.push(DISCLAIMER);
  return lines.join("\n");
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function reportCsv(report: ReportModel): string {
  const rows: string[][] = [
    ["bagian", "kunci", "nilai"],
    ["identitas", "aplikasi", report.app],
    ["identitas", "afiliasi", report.affiliation],
    ["identitas", "skenario", report.scenario],
    ["identitas", "mode", report.mode],
    ["identitas", "seed", String(report.seed)],
    ["identitas", "stempel", report.stampedAt],
    ["rencana", "ringkas", report.planLine],
  ];
  for (const row of report.changed) rows.push(["parameter", row.label, `${row.value} (${row.status})`]);
  for (const row of report.productivity) {
    rows.push(["produktivitas", row.wagon, `AHSP ${row.ahsp}; tim ${row.tim}; terukur ${row.terukur}`]);
  }
  if (report.metrics) {
    const m = report.metrics;
    rows.push(["metrik", "R1", formatNumber(m.deviationDays, 1)]);
    rows.push(["metrik", "R2", formatNumber(m.onTimeRatio * 100, 1)]);
    rows.push(["metrik", "R3", formatNumber(m.wip, 0)]);
    rows.push(["metrik", "R4", m.cycleTimeMean === null ? "" : formatNumber(m.cycleTimeMean, 2)]);
    rows.push(["metrik", "R5", formatNumber(m.throughputLast, 0)]);
    rows.push(["metrik", "R6_hok", formatNumber(m.hokUsed, 2)]);
    rows.push(["metrik", "R6_tindakan", formatNumber(m.hokAction, 2)]);
    rows.push(["metrik", "R6_menunggu_dihemat", formatNumber(m.hokWaitingSaved, 2)]);
    rows.push(["metrik", "hari_selesai", formatNumber(m.finishDay, 0)]);
    rows.push(["metrik", "hari_rencana", formatNumber(m.plannedDay, 0)]);
  }
  for (const a of report.actions) rows.push(["tindakan", a.code, `${a.cellId}; ${a.disturbance}; ${a.note}`]);
  rows.push(["catatan", "batas", DISCLAIMER]);
  void AHSP;
  return rows.map((r) => r.map(csvEscape).join(",")).join("\n");
}
