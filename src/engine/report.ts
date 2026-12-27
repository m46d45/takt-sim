import { AHSP, crewOf } from "./ahsp";
import { changedParams } from "./defaults";
import { CONFIGS } from "./labour";
import { bundleMetrics } from "./metrics";
import { buildPlan } from "./takt";
import type { ActionCode, ControlFeedback, CycleName, DisturbanceCode, Session, ZoneCode } from "./types";

const FLOOR_LABEL: Record<CycleName, string> = {
  "Lantai 2": "Lantai 1",
  "Lantai 3": "Lantai 2",
  Atap: "Lantai 3",
};

const ZONE_LABEL: Record<ZoneCode, string> = {
  U1: "Z1",
  U2: "Z2",
  Tangga: "Z3 Tangga",
  U3: "Z4",
  U4: "Z5",
};

function cellLabel(session: Session, cellId: string): string {
  const cell = session.sim?.cells.find((c) => c.id === cellId);
  if (!cell) return cellId;
  return `${cell.wagonName} ${FLOOR_LABEL[cell.cycle]} ${ZONE_LABEL[cell.zone]}`;
}

const ACTION_TITLE: Record<ActionCode, string> = {
  TK1a: "Tambah regu siaga",
  TK1b: "Mobilisasi regu dari luar",
  TK3: "Pakai buffer waktu",
  TK4: "Tahan gerbong berikutnya",
  TK5: "Susun ulang zona",
  TK6: "Terima dan laporkan",
};

const DISTURBANCE_TITLE: Record<DisturbanceCode, string> = {
  G1: "Regu absen",
  G2: "Material terlambat",
  G3: "Perubahan desain",
  G4: "Pekerjaan ulang",
};

function modeLabel(session: Session): string {
  return session.mode === "lanjutan" ? "Mode Eksperimen (Lanjutan)" : "Mode Kelas (Workshop)";
}

function pathwayTitle(session: Session): string {
  if (session.scenario === "P1") return "Langsung Rancang Takt";
  if (session.scenario === "P2") return "Langsung Uji Gangguan Lapangan";
  return "Latihan Penuh (Dari Awal)";
}

export const DISCLAIMER =
  "Angka pada laporan ini berasal dari model ajar Takt Sim dan bukan spesifikasi lapangan.";

export function formatNumber(value: number, digits = 2): string {
  return value.toFixed(digits).replace(".", ",");
}

const MONTHS_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Stempel laporan dalam WIB, contoh: 20 Des 2026 07:00 WIB. */
export function formatStampWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = read("day");
  const month = MONTHS_ID[Number(read("month")) - 1] ?? read("month");
  const year = read("year");
  const hour = read("hour").padStart(2, "0");
  const minute = read("minute").padStart(2, "0");
  return `${day} ${month} ${year} ${hour}:${minute} WIB`;
}

function unitPerCrew(satuan: string): string {
  if (satuan === "m2") return "m²/regu/hari";
  if (satuan === "m3") return "m³/regu/hari";
  if (satuan === "kg") return "kg/regu/hari";
  return `${satuan}/regu/hari`;
}

export interface ReportModel {
  app: string;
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
    peakWorkers: number | null;
    costRp: number | null;
    finishDay: number;
    plannedDay: number;
  } | null;
  productivity: { wagon: string; ahsp: string; tim: string; terukur: string }[];
  actions: { code: string; cellId: string; disturbance: string; note: string; costHok: number }[];
  controlAttempts: ControlFeedback[];
  prediction: {
    bottleneckWagon: string | null;
    actualBottleneckWagon: string | null;
    cascade: "" | "ya" | "tidak";
    actualCascade: boolean | null;
  };
  alternative: { reasons: string[]; note: string };
  reflectionNote: string;
  planLine: string;
  incomplete: boolean;
}

function actualBottleneckWagon(session: Session): string | null {
  const sim = session.sim;
  if (!sim) return null;
  let worst: { wagonId: string; slip: number } | null = null;
  for (const cell of sim.cells) {
    if (cell.technical) continue;
    const plannedFinish = cell.plannedStart + cell.plannedSpan;
    const slip = cell.actualFinish !== null
      ? cell.actualFinish - plannedFinish
      : Math.max(0, sim.takt - plannedFinish);
    if (slip > 0 && (!worst || slip > worst.slip)) worst = { wagonId: cell.wagonId, slip };
  }
  if (!worst) return null;
  return CONFIGS[session.params.wagonConfig].wagons.find((wagon) => wagon.id === worst?.wagonId)?.name ?? null;
}

export function buildReport(session: Session, stampedAt = new Date().toISOString()): ReportModel {
  const plan = buildPlan(session.params, session.commitments);
  const finished = Boolean(session.sim?.finished);
  const incomplete = Boolean(session.sim && !finished);
  const metrics = session.sim ? bundleMetrics(session.sim, session.params) : null;
  const productivity = CONFIGS[session.params.wagonConfig].wagons.map((wagon) => {
    const commitment = session.commitments[wagon.id];
    const measured = session.sim?.measured[wagon.id];
    const measuredMean =
      measured && measured.length > 0 ? measured.reduce((a, v) => a + v, 0) / measured.length : null;
    const key = wagon.items[0]?.startsWith("cor") ? "cor" : wagon.items[0]?.startsWith("besi") ? "besi_kolbal" : "bekisting";
    const crew = crewOf(key);
    return {
      wagon: wagon.name,
      ahsp: `${formatNumber(crew.output, 2)} ${unitPerCrew(AHSP[key].satuan)}`,
      tim: commitment ? `${commitment.source} ${formatNumber(commitment.outputFactor, 2)}` : "belum diisi",
      terukur: measuredMean === null ? "belum ada" : formatNumber(measuredMean, 3),
    };
  });
  return {
    app: "Takt Sim",
    scenario: pathwayTitle(session),
    mode: modeLabel(session),
    seed: session.sim?.seed ?? session.params.seed,
    stampedAt: formatStampWib(stampedAt),
    changed: changedParams(session.params),
    metrics,
    productivity,
    actions: (session.sim?.actions ?? []).map((a) => ({
      code: ACTION_TITLE[a.code],
      cellId: cellLabel(session, a.cellId),
      disturbance: a.disturbance ? DISTURBANCE_TITLE[a.disturbance] : "tanpa gangguan tercatat",
      note: a.note,
      costHok: a.costHok,
    })),
    controlAttempts: session.controlAttempts ?? [],
    prediction: {
      bottleneckWagon: session.predictedBottleneckWagonId
        ? CONFIGS[session.params.wagonConfig].wagons.find((wagon) => wagon.id === session.predictedBottleneckWagonId)?.name ?? null
        : null,
      actualBottleneckWagon: finished ? actualBottleneckWagon(session) : null,
      cascade: session.predictedCascade,
      actualCascade: finished ? session.sim!.log.some((line) => line.includes("efek rambat")) : null,
    },
    alternative: {
      reasons: session.alternativeReasonTags ?? [],
      note: session.alternativeNote ?? "",
    },
    reflectionNote: session.reflectionNote ?? "",
    planLine: `Durasi takt ${plan.T} hari; ${plan.crewedWagons} paket kerja; ${plan.Z} zona; durasi ${plan.D} hari; ruang kerja ${formatNumber(plan.s_min, 1)} m²/orang`,
    incomplete,
  };
}

export function reportText(report: ReportModel): string {
  const lines = [
    report.app,
    `Jalur latihan: ${report.scenario}`,
    `Mode: ${report.mode}`,
    `Stempel waktu: ${report.stampedAt}`,
    `Rencana: ${report.planLine}`,
    "Prediksi vs Aktual:",
    `- Gerbong pembatas aliran: prediksi ${report.prediction.bottleneckWagon ?? "belum diisi"}; aktual ${report.prediction.actualBottleneckWagon ?? (report.metrics && !report.incomplete ? "tidak ada keterlambatan" : "belum tersedia")}.`,
    `- Gangguan merambat: prediksi ${report.prediction.cascade || "belum diisi"}; aktual ${report.prediction.actualCascade === null ? "belum tersedia" : report.prediction.actualCascade ? "ya" : "tidak"}.`,
    `- Alasan memilih alternatif: ${report.alternative.reasons.length ? report.alternative.reasons.join(", ") : "tidak dicatat"}.`,
    `- Catatan alternatif: ${report.alternative.note || "tidak ada"}.`,
    "Parameter yang berubah dari nilai awal:",
  ];
  if (report.changed.length === 0) lines.push("- tidak ada");
  for (const row of report.changed) lines.push(`- ${row.label}: ${row.value}`);
  lines.push("Produktivitas:");
  for (const row of report.productivity) {
    lines.push(`- ${row.wagon}: AHSP ${row.ahsp}; disanggupi tim ${row.tim}; terukur ${row.terukur}`);
  }
  if (report.metrics) {
    const m = report.metrics;
    lines.push("Metrik:");
    lines.push(`- Deviasi jadwal: ${formatNumber(m.deviationDays, 1)} hari`);
    lines.push(`- Takt tepat waktu: ${formatNumber(m.onTimeRatio * 100, 1)} persen`);
    lines.push(`- Zona aktif: ${formatNumber(m.wip, 0)}`);
    lines.push(`- Waktu siklus zona: ${m.cycleTimeMean === null ? "belum ada" : formatNumber(m.cycleTimeMean, 2)}`);
    lines.push(`- Zona selesai pada takt terakhir: ${formatNumber(m.throughputLast, 0)}`);
    lines.push(`- Total HOK terpakai: ${formatNumber(m.hokUsed, 2)}`);
    lines.push(`- Puncak pekerja aktual: ${m.peakWorkers === null ? "belum tersedia" : formatNumber(m.peakWorkers, 1)}`);
    lines.push(`- HOK tindakan: ${formatNumber(m.hokAction, 2)}`);
    lines.push(`- HOK menunggu yang dihemat: ${formatNumber(m.hokWaitingSaved, 2)}`);
    lines.push(`- Hari selesai: ${formatNumber(m.finishDay, 0)}`);
    lines.push(`- Hari rencana: ${formatNumber(m.plannedDay, 0)}`);
    if (m.costRp !== null) lines.push(`- Biaya: ${formatNumber(m.costRp, 0)} rupiah`);
  } else if (report.incomplete) {
    lines.push("Metrik: simulasi belum selesai. Hari selesai dan deviasi akhir ditahan.");
  } else {
    lines.push("Metrik: pelaksanaan belum dijalankan.");
  }
  lines.push("Tindakan per gangguan:");
  if (report.actions.length === 0) lines.push("- belum ada");
  for (const a of report.actions) {
    lines.push(`- ${a.code} pada ${a.cellId}; gangguan ${a.disturbance}; biaya ${formatNumber(a.costHok, 2)} HOK; ${a.note}`);
  }
  lines.push("Percobaan kendali:");
  if (report.controlAttempts.length === 0) lines.push("- belum ada");
  for (const attempt of report.controlAttempts) {
    lines.push(`- ${ACTION_TITLE[attempt.action]} pada ${attempt.cellLabel}; ${attempt.reason} ${attempt.cellEffect} ${attempt.flowEffect} ${attempt.resourceEffect}`);
  }
  lines.push(`Catatan refleksi: ${report.reflectionNote || "tidak diisi"}`);
  if (report.mode === "Mode Kelas (Workshop)") {
    lines.push("Catatan Workshop: gangguan tetap; sel terdampak dibatasi selesai paling lama 2 takt untuk latihan kelas.");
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
    ["identitas", "jalur", report.scenario],
    ["identitas", "mode", report.mode],
    ["identitas", "stempel", report.stampedAt],
    ["rencana", "ringkas", report.planLine],
    ["prediksi_vs_aktual", "gerbong_pembatas_prediksi", report.prediction.bottleneckWagon ?? "belum diisi"],
    ["prediksi_vs_aktual", "gerbong_pembatas_aktual", report.prediction.actualBottleneckWagon ?? (report.metrics && !report.incomplete ? "tidak ada keterlambatan" : "belum tersedia")],
    ["prediksi_vs_aktual", "rambatan_prediksi", report.prediction.cascade || "belum diisi"],
    ["prediksi_vs_aktual", "rambatan_aktual", report.prediction.actualCascade === null ? "belum tersedia" : report.prediction.actualCascade ? "ya" : "tidak"],
    ["alternatif", "alasan", report.alternative.reasons.join("; ") || "tidak dicatat"],
    ["alternatif", "catatan", report.alternative.note || "tidak ada"],
  ];
  for (const row of report.changed) rows.push(["parameter", row.label, row.value]);
  for (const row of report.productivity) {
    rows.push(["produktivitas", row.wagon, `AHSP ${row.ahsp}; tim ${row.tim}; terukur ${row.terukur}`]);
  }
  if (report.incomplete && !report.metrics) {
    rows.push(["metrik", "status", "simulasi belum selesai"]);
  } else if (report.metrics) {
    const m = report.metrics;
    rows.push(["metrik", "deviasi_jadwal", formatNumber(m.deviationDays, 1)]);
    rows.push(["metrik", "takt_tepat_waktu", formatNumber(m.onTimeRatio * 100, 1)]);
    rows.push(["metrik", "zona_aktif", formatNumber(m.wip, 0)]);
    rows.push(["metrik", "waktu_siklus", m.cycleTimeMean === null ? "" : formatNumber(m.cycleTimeMean, 2)]);
    rows.push(["metrik", "zona_selesai", formatNumber(m.throughputLast, 0)]);
    rows.push(["metrik", "hok_terpakai", formatNumber(m.hokUsed, 2)]);
    rows.push(["metrik", "puncak_pekerja_aktual", m.peakWorkers === null ? "belum tersedia" : formatNumber(m.peakWorkers, 1)]);
    rows.push(["metrik", "hok_tindakan", formatNumber(m.hokAction, 2)]);
    rows.push(["metrik", "hok_menunggu_dihemat", formatNumber(m.hokWaitingSaved, 2)]);
    rows.push(["metrik", "hari_selesai", formatNumber(m.finishDay, 0)]);
    rows.push(["metrik", "hari_rencana", formatNumber(m.plannedDay, 0)]);
  }
  for (const a of report.actions) rows.push(["tindakan", a.code, `${a.cellId}; ${a.disturbance}; ${a.note}`]);
  for (const attempt of report.controlAttempts) {
    rows.push(["percobaan_kendali", ACTION_TITLE[attempt.action], `${attempt.cellLabel}; ${attempt.reason} ${attempt.cellEffect} ${attempt.flowEffect} ${attempt.resourceEffect}`]);
  }
  rows.push(["refleksi", "catatan", report.reflectionNote || "tidak diisi"]);
  if (report.mode === "Mode Kelas (Workshop)") {
    rows.push(["mode_latihan", "workshop", "Gangguan tetap; sel terdampak dibatasi selesai paling lama 2 takt untuk latihan kelas"]);
  }
  rows.push(["catatan", "batas", DISCLAIMER]);
  return rows.map((r) => r.map(csvEscape).join(",")).join("\n");
}
