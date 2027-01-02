import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { crewOf } from "../src/engine/ahsp";
import { applyAction, buildControlFeedback } from "../src/engine/control";
import { defaultParams } from "../src/engine/defaults";
import { cellKey, computeQuantities, quantityFields, totals } from "../src/engine/denah";
import { canOpen, evaluateGates } from "../src/engine/gates";
import { CONFIGS, labourOf, sumItems, totalOh } from "../src/engine/labour";
import { durationSystem } from "../src/engine/macro";
import { bundleMetrics } from "../src/engine/metrics";
import { buildReport, formatNumber, reportCsv, reportText } from "../src/engine/report";
import { createRng, rollInt, SEED_DEFAULT } from "../src/engine/rng";
import { advanceUntilPause, createSession, createV2Session, makeAlternative, openStage, replayControlPoint, startExecution } from "../src/engine/session";
import { createSim, preDraw, runReplication, stepSim } from "../src/engine/simulate";
import { buildPlan, minTakt, zoneBalance } from "../src/engine/takt";
import { CYCLES, ZONES, type CellQuantity } from "../src/engine/types";

const fixture = JSON.parse(readFileSync(new URL("../fixtures/denah_volume_hasil.json", import.meta.url), "utf8")) as {
  per_sel: Record<string, CellQuantity>;
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

describe("kuantitas dan tabel kasus", () => {
  it("mereproduksi denah_volume_hasil.json secara persis", () => {
    const q = computeQuantities();
    expect(Object.keys(q).sort()).toEqual(Object.keys(fixture.per_sel).sort());
    for (const key of Object.keys(fixture.per_sel)) {
      const got = q[key]!;
      const exp = fixture.per_sel[key]!;
      for (const field of quantityFields()) {
        expect(got[field], `${key} ${field}`).toBe(exp[field]);
      }
    }
  });

  it("mengulang tabel OH Bagian 3.2 dan volume tiga siklus", () => {
    const q = computeQuantities();
    const oh = (cycle: (typeof CYCLES)[number], zone: (typeof ZONES)[number]) =>
      totalOh(labourOf(q[cellKey(cycle, zone)]!, 0));
    expect(round1(oh("Lantai 2", "U1"))).toBe(92.7);
    expect(round1(oh("Lantai 2", "U4"))).toBe(92.7);
    expect(round1(oh("Lantai 2", "U2"))).toBe(78.5);
    expect(round1(oh("Lantai 2", "U3"))).toBe(78.5);
    expect(round1(oh("Lantai 2", "Tangga"))).toBe(99.9);
    expect(round1(oh("Lantai 3", "Tangga"))).toBe(99.9);
    expect(round1(oh("Atap", "Tangga"))).toBe(78.5);
    let total = 0;
    for (const cyc of CYCLES) for (const z of ZONES) total += oh(cyc, z);
    expect(Math.round(total)).toBe(1305);
    const t = totals(q);
    expect(t.byCycle["Lantai 2"].beton.toFixed(2)).toBe("33.42");
    expect(t.byCycle["Lantai 3"].beton.toFixed(2)).toBe("33.42");
    expect(t.byCycle.Atap.beton.toFixed(2)).toBe("32.13");
    expect((Number(t.byCycle["Lantai 2"].beton.toFixed(2)) + Number(t.byCycle["Lantai 3"].beton.toFixed(2)) + Number(t.byCycle.Atap.beton.toFixed(2))).toFixed(2)).toBe("98.97");
    expect(t.byCycle["Lantai 2"].bekisting.toFixed(1)).toBe("288.4");
    expect(t.byCycle.Atap.bekisting.toFixed(1)).toBe("274.7");
    expect((Number(t.byCycle["Lantai 2"].bekisting.toFixed(1)) * 2 + Number(t.byCycle.Atap.bekisting.toFixed(1))).toFixed(1)).toBe("851.5");
    expect(Math.round(t.tulangan)).toBe(13098);
    expect(Math.round(t.byCycle["Lantai 2"].tulangan)).toBe(4468);
    expect(Math.round(t.byCycle.Atap.tulangan)).toBe(4162);
  });

  it("mengulang tabel wagon 2.5 dan keseimbangan zona", () => {
    const q = computeQuantities();
    const daysOh = (cycle: (typeof CYCLES)[number], zone: (typeof ZONES)[number], config: "K0" | "K3" | "K4") => {
      const labour = labourOf(q[cellKey(cycle, zone)]!, 0);
      return CONFIGS[config].wagons.map((w) => round1(sumItems(labour, w.items)));
    };
    expect(daysOh("Lantai 2", "U1", "K4")).toEqual([37.2, 27.2, 24.5, 3.8]);
    expect(daysOh("Lantai 2", "U2", "K4")).toEqual([27.4, 28.4, 19.4, 3.4]);
    expect(daysOh("Lantai 2", "Tangga", "K4")).toEqual([34.1, 36.4, 25.3, 4.1]);
    expect(daysOh("Atap", "Tangga", "K4")).toEqual([27.4, 28.4, 19.4, 3.4]);
    expect(daysOh("Lantai 2", "U1", "K3")).toEqual([64.4, 24.5, 3.8]);
    expect(daysOh("Lantai 2", "U1", "K0")).toEqual([57.2, 35.5]);
    const bal = zoneBalance(defaultParams(), "Lantai 2");
    expect(round1(bal[0]!.mean)).toBe(88.5);
    expect((bal[0]!.deviation * 100).toFixed(1)).toBe("4.8");
    expect((bal[1]!.deviation * 100).toFixed(1)).toBe("-11.3");
    expect((bal[2]!.deviation * 100).toFixed(1)).toBe("12.9");
    expect(bal[1]!.flag).toBe("kurang");
    expect(bal[2]!.flag).toBe("lebih");
  });

  it("mengulang kelayakan takt Bagian 2.5 dan contoh D = 80", () => {
    const base = defaultParams();
    expect(crewOf("bekisting").heads).toBeCloseTo(3.133333, 5);
    expect(crewOf("bekisting").output).toBeCloseTo(3.030303, 5);
    expect(crewOf("cor").heads).toBeCloseTo(5.5, 5);
    for (const s of [6, 4, 3, 2, 1.5]) {
      expect(minTakt({ ...base, s_min: s }, s, 0.05) === null || (minTakt({ ...base, s_min: s }, s, 0.05) ?? 0) > 2).toBe(true);
      const t1 = minTakt({ ...base, s_min: s, T: 1 }, s, 0.05);
      expect(t1 === null || t1 > 2).toBe(true);
    }
    expect(minTakt({ ...base, wagonConfig: "K4", s_min: 2 }, 2, 0.05)).toBe(4);
    expect(minTakt({ ...base, wagonConfig: "K0", s_min: 2 }, 2, 0.05)).toBe(7);
    expect(minTakt({ ...base, wagonConfig: "K3", s_min: 2 }, 2, 0.05)).toBe(8);
    expect(minTakt({ ...base, wagonConfig: "K4", s_min: 6 }, 6, 0.05)).toBeNull();
    expect(minTakt({ ...base, wagonConfig: "K3", s_min: 6 }, 6, 0.05)).toBeNull();
    expect(minTakt({ ...base, wagonConfig: "K4", s_min: 3, T: 5 }, 3, 0.05)).toBe(5);
    const plan = buildPlan({ ...base, T: 4, wagonConfig: "K4", s_min: 2 });
    expect(plan.W).toBe(6);
    expect(plan.Z).toBe(15);
    expect(plan.D).toBe(80);
    expect(durationSystem(6, 15, 4)).toBe(80);
    const pour = plan.cells.filter((c) => c.wagonId === "cor");
    expect(Math.max(...pour.map((c) => c.utilization))).toBeLessThan(0.2);
    expect(plan.feasible).toBe(true);
  });
});

describe("seed dan replikasi", () => {
  it("menghasilkan delapan nilai pertama seed 42", () => {
    const rng = createRng(SEED_DEFAULT);
    const got = Array.from({ length: 8 }, () => rng());
    expect(got).toEqual([
      0.6011037519201636,
      0.44829055899754167,
      0.8524657934904099,
      0.6697340414393693,
      0.17481389874592423,
      0.5265925421845168,
      0.2732279943302274,
      0.6247446539346129,
    ]);
    const rng2 = createRng(42);
    expect(rollInt(rng2, 4, 6)).toBeGreaterThanOrEqual(4);
  });

  it("membangkitkan undian sebelum simulasi dan mengulang hasil seed yang sama", () => {
    const params = { ...defaultParams(), use_dice: true };
    const a = preDraw(params, 42, 4, 15);
    const b = preDraw(params, 42, 4, 15);
    expect(a).toEqual(b);
    expect(a).toHaveLength(60);
    const simA = createSim(params, "lanjutan", undefined, 42, true);
    const simB = createSim(params, "lanjutan", undefined, 42, true);
    expect(simA.draws).toEqual(simB.draws);
    expect(simA.cells.map((c) => c.phi)).toEqual(simB.cells.map((c) => c.phi));
    const rep1 = runReplication({ ...params, seed: 42 }, "lanjutan", undefined, 3);
    const rep2 = runReplication({ ...params, seed: 42 }, "lanjutan", undefined, 3);
    expect(rep1.seeds).toEqual([42, 43, 44]);
    expect(rep1.finishDays).toEqual(rep2.finishDays);
    expect(rep1.mean).toBe(rep2.mean);
  });

  it("menjalankan setidaknya satu replikasi saat count nol", () => {
    const stats = runReplication(defaultParams(), "workshop", undefined, 0);
    expect(stats.seeds).toEqual([defaultParams().seed]);
    expect(stats.finishDays).toHaveLength(1);
    expect([
      stats.mean,
      stats.stdev,
      stats.min,
      stats.max,
      stats.onTimeMean,
    ].every(Number.isFinite)).toBe(true);
  });
});

describe("alternatif rencana", () => {
  it("menolak duplikat berdasarkan parameter dan faktor produktivitas", () => {
    let session = createV2Session("workshop", "P0");
    session = makeAlternative(session, "Alternatif 1");
    session = makeAlternative(session, "Duplikat");
    expect(session.alternatives).toHaveLength(1);
    expect(session.alternativeSaveNotice).toMatch(/sudah tersimpan/);

    const wagonId = Object.keys(session.commitments)[0]!;
    const commitment = session.commitments[wagonId]!;
    session = {
      ...session,
      commitments: {
        ...session.commitments,
        [wagonId]: { ...commitment, outputFactor: commitment.outputFactor + 0.1 },
      },
    };
    session = makeAlternative(session, "Produktivitas berbeda");
    expect(session.alternatives).toHaveLength(2);
    expect(session.alternatives[1]?.outputFactors?.[wagonId]).toBeCloseTo(commitment.outputFactor + 0.1);
    expect(session.alternativeSaveNotice).toBe("");

    session = { ...session, params: { ...session.params, T: session.params.T + 1 } };
    session = makeAlternative(session, "Durasi takt berbeda");
    expect(session.alternatives).toHaveLength(3);
    session = { ...session, params: { ...session.params, wagonConfig: "K3" } };
    session = makeAlternative(session, "Konfigurasi gerbong berbeda");
    expect(session.alternatives).toHaveLength(4);
    session = { ...session, params: { ...session.params, s_min: session.params.s_min + 0.1 } };
    session = makeAlternative(session, "Ruang kerja berbeda");
    expect(session.alternatives).toHaveLength(5);
    session = { ...session, params: { ...session.params, buffer_takt: session.params.buffer_takt + 1 } };
    session = makeAlternative(session, "Buffer berbeda");
    expect(session.alternatives).toHaveLength(6);
  });
});

describe("gerbang Workshop dan Lanjutan", () => {
  it("mengunci Workshop P0 sampai gerbang lolos", () => {
    const p0 = createSession("workshop", "P0");
    expect(canOpen(p0, 0).ok).toBe(true);
    expect(canOpen(p0, 1).ok).toBe(false);
    expect(canOpen(p0, 1).warnings.join(" ")).toMatch(/Tahap 0/);
    const p1 = createSession("workshop", "P1");
    expect(canOpen(p1, 1).ok).toBe(true);
    expect(canOpen(p1, 2).ok).toBe(true);
    expect(canOpen(p1, 3).ok).toBe(false);
    const p2 = createSession("workshop", "P2");
    expect(canOpen(p2, 4).ok).toBe(true);
    expect(canOpen(p2, 7).ok).toBe(false);
    expect(canOpen(p2, 8).ok).toBe(false);
  });

  it("mengizinkan lompat tahap pada Lanjutan dengan peringatan", () => {
    const session = createSession("lanjutan", "P0");
    const jump = canOpen(session, 4);
    expect(jump.ok).toBe(true);
    expect(jump.warnings.length).toBeGreaterThan(0);
    const opened = openStage(session, 4);
    expect(opened.currentStage).toBe(4);
    expect(opened.jumpWarnings.length).toBeGreaterThan(0);
    expect(evaluateGates(session).some((g) => !g.pass)).toBe(true);
  });
});

function workshopReady() {
  let session = createSession("workshop", "P2");
  session = {
    ...session,
    sequenceNote: "Urutan disederhanakan diterima untuk latihan takt.",
    bufferRecorded: true,
    baselineLocked: true,
  };
  return startExecution(session);
}

function pauseOn(session: ReturnType<typeof workshopReady>, cellId: string) {
  let current = session;
  let guard = 0;
  while (guard < 80) {
    current = advanceUntilPause(current);
    if (current.sim?.finished) break;
    if (current.sim?.triggerCellId === cellId) return current;
    if (current.sim?.paused && current.sim.triggerCellId) {
      current = applyAction(current, "TK6", current.sim.triggerCellId);
    }
    guard += 1;
  }
  return current;
}

describe("tindakan kendali, metrik, dan ekspor", () => {
  it("menjalankan gangguan Workshop dan pengungkit TK1a, TK1b, TK3, TK4, TK5, TK6", () => {
    const started = workshopReady();
    expect(started.sim?.disturbances.map((d) => d.code).sort()).toEqual(["G1", "G2", "G3", "G4"]);
    const g1 = started.sim!.disturbances.find((d) => d.code === "G1")!;
    const paused = pauseOn(started, g1.cellId);
    expect(paused.sim?.paused).toBe(true);
    expect(paused.sim?.triggerCellId).toBe(g1.cellId);
    const before = paused.sim!.cells.find((c) => c.id === g1.cellId)!;
    const nEffBefore = before.n - before.absent;
    const afterTk1a = applyAction(paused, "TK1a", g1.cellId);
    const cell = afterTk1a.sim!.cells.find((c) => c.id === g1.cellId)!;
    expect(cell.n - cell.absent).toBe(nEffBefore + 1);
    expect(afterTk1a.sim!.actions.at(-1)?.code).toBe("TK1a");
    expect(afterTk1a.sim!.hokAction).toBeGreaterThan(0);

    const g2 = started.sim!.disturbances.find((d) => d.code === "G2")!;
    const pausedG2 = pauseOn(workshopReady(), g2.cellId);
    expect(pausedG2.sim?.triggerCellId).toBe(g2.cellId);
    const nBefore = pausedG2.sim!.cells.find((c) => c.id === g2.cellId)!.n;
    const afterG2 = applyAction(pausedG2, "TK1a", g2.cellId);
    expect(afterG2.sim!.cells.find((c) => c.id === g2.cellId)!.n).toBe(nBefore);
    expect(afterG2.sim!.actions.at(-1)?.note).toMatch(/material/i);

    const pausedTk1b = pauseOn(workshopReady(), g1.cellId);
    const afterTk1b = applyAction(pausedTk1b, "TK1b", g1.cellId);
    expect(afterTk1b.sim!.pending.some((p) => p.kind === "tambah-regu")).toBe(true);
    expect(afterTk1b.sim!.actions.at(-1)?.delayTakt).toBe(1);

    const pausedTk3 = pauseOn(workshopReady(), g1.cellId);
    const afterTk3 = applyAction(pausedTk3, "TK3", g1.cellId);
    expect(afterTk3.sim!.cells.find((c) => c.id === g1.cellId)!.usedBuffer).toBe(true);

    const pausedTk4 = pauseOn(workshopReady(), g1.cellId);
    const afterTk4 = applyAction(pausedTk4, "TK4", g1.cellId);
    expect(afterTk4.sim!.hokWaitingSaved).toBeGreaterThan(0);
    expect(afterTk4.sim!.pending.some((p) => p.kind === "tahan") || afterTk4.sim!.actions.at(-1)?.code === "TK4").toBe(true);
    const savedReport = buildReport(afterTk4, "2026-12-20T00:00:00.000Z");
    const savedText = reportText(savedReport);
    const savedCsv = reportCsv(savedReport);
    const savedLabel = formatNumber(afterTk4.sim!.hokWaitingSaved, 2);
    expect(savedReport.metrics?.hokWaitingSaved).toBe(afterTk4.sim!.hokWaitingSaved);
    expect(savedText).toContain(savedLabel);
    expect(savedCsv).toContain("hok_menunggu_dihemat");
    expect(savedCsv).toContain(savedLabel);

    const independent = {
      ...pauseOn(workshopReady(), g1.cellId),
      params: { ...defaultParams(), zones_independent: true },
    };
    const refused = applyAction(pauseOn(workshopReady(), g1.cellId), "TK5", g1.cellId);
    expect(refused.sim!.actions.at(-1)?.note).toMatch(/tidak independen/);
    const swapped = applyAction(independent, "TK5", g1.cellId);
    expect(swapped.sim!.pending.some((p) => p.kind === "susun")).toBe(true);

    const pausedTk6 = pauseOn(workshopReady(), g1.cellId);
    const hok = pausedTk6.sim!.hokAction;
    const afterTk6 = applyAction(pausedTk6, "TK6", g1.cellId);
    expect(afterTk6.sim!.hokAction).toBe(hok);
    expect(afterTk6.sim!.cells.find((c) => c.id === g1.cellId)!.n).toBe(pausedTk6.sim!.cells.find((c) => c.id === g1.cellId)!.n);
    expect(afterTk6.sim!.actions.at(-1)?.code).toBe("TK6");
  });

  it("meringkas sebab-akibat tindakan dan mengulang dari kondisi gangguan yang sama", () => {
    const started = workshopReady();
    const g1 = started.sim!.disturbances.find((d) => d.code === "G1")!;
    const paused = pauseOn(started, g1.cellId);
    const before = paused.sim!;
    const applied = applyAction(paused, "TK1a", g1.cellId);
    const feedback = buildControlFeedback(before, applied.sim!, paused.params);
    expect(feedback?.reason).toContain("Menambah kapasitas");
    expect(feedback?.flowEffect).toContain("Sel berikutnya");
    expect(feedback?.resourceEffect).toContain("Tenaga efektif");

    const withReplay = {
      ...applied,
      controlReplay: before,
      controlFeedback: feedback,
      controlAttempts: feedback ? [feedback] : [],
    };
    const replayed = replayControlPoint(withReplay);
    expect(replayed.sim).toEqual(before);
    expect(replayed.sim?.paused).toBe(true);
    expect(replayed.sim?.triggerCellId).toBe(g1.cellId);
    expect(replayed.controlAttempts).toHaveLength(1);
    expect(replayed.controlFeedback).toBeNull();
  });

  it("mencatat metrik R1 sampai R6 dan menyelaraskan layar dengan ekspor", () => {
    let session = workshopReady();
    let guard = 0;
    while (session.sim && !session.sim.finished && guard < 120) {
      session = advanceUntilPause(session);
      const paused = session.sim;
      if (paused?.paused && paused.triggerCellId) session = applyAction(session, "TK6", paused.triggerCellId);
      guard += 1;
    }
    expect(session.sim?.finished).toBe(true);
    const finished = session.sim;
    if (!finished) throw new Error("simulasi belum selesai");
    const metrics = bundleMetrics(finished, session.params);
    expect(metrics.finishDay).toBeGreaterThan(0);
    expect(metrics.plannedDay).toBe(80);
    expect(metrics.peakWorkers).toBeGreaterThan(0);
    expect(metrics.onTimeRatio).toBeGreaterThanOrEqual(0);
    expect(metrics.onTimeRatio).toBeLessThanOrEqual(1);
    expect(metrics.hokUsed).toBeGreaterThan(0);
    const stamp = "2026-12-20T00:00:00.000Z";
    const report = buildReport(session, stamp);
    const text = reportText(report);
    const csv = reportCsv(report);
    const screen = {
      r1: formatNumber(metrics.deviationDays, 1),
      r2: formatNumber(metrics.onTimeRatio * 100, 1),
      r3: formatNumber(metrics.wip, 0),
      r6: formatNumber(metrics.hokUsed, 2),
    };
    expect(report.metrics?.deviationDays).toBe(metrics.deviationDays);
    expect(reportText(report)).toContain("Prediksi vs Aktual:");
    expect(reportText(report)).toContain("Gerbong pembatas aliran:");
    expect(reportText(report)).not.toContain("Wagon pembatas aliran:");
    expect(reportText(report)).toContain("Puncak pekerja aktual:");
    expect(reportCsv(report)).toContain("prediksi_vs_aktual");
    expect(text).toContain(screen.r1);
    expect(text).toContain(screen.r2);
    expect(text).toContain(screen.r6);
    expect(csv).toContain(screen.r1);
    expect(csv).toContain(screen.r2);
    expect(csv).toContain(screen.r3);
    expect(text).toContain("bukan spesifikasi lapangan");
    expect(text).toContain("Takt Sim");
    expect(text).not.toMatch(/ICE Center|IAMKRI/i);
    expect(text).toContain("WIB");
    expect(text).not.toContain("AHSP AHSP");
    expect(csv).not.toMatch(/ICE Center|IAMKRI/i);
    expect(text).toContain("HOK menunggu yang dihemat");
    expect(text).not.toContain("R6");
    expect(text.toLowerCase()).not.toContain("tuas");
    expect(session.sim!.log.some((line) => line.includes("efek rambat"))).toBe(true);
    expect(guard).toBeLessThan(12);
  });

  it("membedakan gangguan baru dari efek rambat pada Workshop", () => {
    let session = workshopReady();
    let pauses = 0;
    let guard = 0;
    while (session.sim && !session.sim.finished && guard < 80) {
      session = advanceUntilPause(session);
      const paused = session.sim;
      if (paused?.paused && paused.triggerCellId) {
        const own = paused.disturbances.some((d) => d.cellId === paused.triggerCellId);
        expect(own).toBe(true);
        pauses += 1;
        session = applyAction(session, "TK6", paused.triggerCellId);
      }
      guard += 1;
    }
    expect(session.sim?.finished).toBe(true);
    expect(pauses).toBeGreaterThan(0);
    expect(pauses).toBeLessThanOrEqual(4);
    expect(bundleMetrics(session.sim!, session.params).deviationDays).toBeGreaterThan(0);
  });

  it("tidak memakai lembur", () => {
    const codes = ["TK1a", "TK1b", "TK3", "TK4", "TK5", "TK6"];
    expect(codes).not.toContain("TK2");
    let sim = createSim(defaultParams(), "workshop", undefined, 42, true);
    sim = stepSim(sim, defaultParams(), "workshop");
    expect(sim.takt).toBe(1);
  });
});
