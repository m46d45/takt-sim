import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyAction, previewAction } from "../src/engine/control";
import { defaultParams } from "../src/engine/defaults";
import { bundleMetrics } from "../src/engine/metrics";
import { buildReport, formatStampWib, reportCsv, reportText } from "../src/engine/report";
import { advanceUntilPause, createV2Session, DEFAULT_SEQUENCE_NOTE, startExecution } from "../src/engine/session";
import { createSim } from "../src/engine/simulate";
import { zoneMapLive, trainLive, alignedHistogram, rangeBar, macroTimeline } from "../src/ui/svg";
import { evaluateMacro } from "../src/engine/macro";
import { buildPlan } from "../src/engine/takt";

function workshopReady() {
  let session = createV2Session("workshop", "P0");
  session = {
    ...session,
    sequenceNote: DEFAULT_SEQUENCE_NOTE,
    bufferRecorded: true,
    baselineLocked: true,
  };
  return startExecution(session);
}

function pauseOnG1(session: ReturnType<typeof workshopReady>) {
  let current = session;
  let guard = 0;
  const g1 = current.sim!.disturbances.find((d) => d.code === "G1")!;
  while (guard < 80) {
    current = advanceUntilPause(current);
    if (current.sim?.finished) break;
    if (current.sim?.triggerCellId === g1.cellId) return current;
    if (current.sim?.paused && current.sim.triggerCellId) {
      current = applyAction(current, "TK6", current.sim.triggerCellId);
    }
    guard += 1;
  }
  return current;
}

describe("poles sembilan item", () => {
  it("menghapus merek lembaga dari UI, HTML, dan ekspor", () => {
    const files = ["src/ui/app.ts", "src/ui/copy.ts", "src/ui/svg.ts", "src/styles.css", "index.html", "src/engine/report.ts", "README.md", "package.json"].map(
      (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"),
    );
    for (const text of files) {
      expect(text).not.toMatch(/ICE Center|IAMKRI/i);
    }
    const session = workshopReady();
    const report = buildReport(session, "2026-12-20T00:00:00.000Z");
    expect(reportText(report)).not.toMatch(/ICE Center|IAMKRI/i);
    expect(reportCsv(report)).not.toMatch(/ICE Center|IAMKRI/i);
    expect(reportText(report)).not.toContain("AHSP AHSP");
    expect(formatStampWib("2026-12-20T00:00:00.000Z")).toBe("20 Des 2026 07:00 WIB");
    expect(report.stampedAt).toBe("20 Des 2026 07:00 WIB");
  });

  it("menyelaraskan perkiraan HOK kartu dengan applyAction dan memulihkan kapasitas G1", () => {
    const paused = pauseOnG1(workshopReady());
    const cellId = paused.sim!.triggerCellId!;
    const preview = previewAction(paused, "TK1a", cellId);
    expect(preview.disabled).toBe(false);
    expect(preview.canReduceDuration).toBe(true);
    expect(preview.badge).toMatch(/Memulihkan kapasitas/);
    const after = applyAction(paused, "TK1a", cellId);
    expect(after.sim!.actions.at(-1)?.costHok).toBe(preview.costHok);
    const cell = after.sim!.cells.find((c) => c.id === cellId)!;
    expect(cell.absent).toBe(0);

    const g2 = paused.sim!.disturbances.find((d) => d.code === "G2")!;
    let g2session = workshopReady();
    let guard = 0;
    while (guard < 80) {
      g2session = advanceUntilPause(g2session);
      if (g2session.sim?.triggerCellId === g2.cellId) break;
      if (g2session.sim?.paused && g2session.sim.triggerCellId) {
        g2session = applyAction(g2session, "TK6", g2session.sim.triggerCellId);
      }
      guard += 1;
    }
    const g2preview = previewAction(g2session, "TK1a", g2.cellId);
    expect(g2preview.disabled).toBe(true);
    expect(g2preview.canReduceDuration).toBe(false);
    const g2after = applyAction(g2session, "TK1a", g2.cellId);
    expect(g2after.sim!.actions.at(-1)?.costHok).toBe(g2preview.costHok);
  });

  it("mengikat kuota buffer Fase 2 ke pemakaian Fase 3", () => {
    const started = workshopReady();
    expect(started.sim?.bufferRemaining).toBe(1);
    const paused = pauseOnG1(started);
    const cellId = paused.sim!.triggerCellId!;
    expect(previewAction(paused, "TK3", cellId).disabled).toBe(false);
    const after = applyAction(paused, "TK3", cellId);
    expect(after.sim!.bufferRemaining).toBe(0);
    expect(after.sim!.cells.find((c) => c.id === cellId)!.usedBuffer).toBe(true);

    const zero = {
      ...paused,
      params: { ...paused.params, buffer_takt: 0 },
      sim: { ...paused.sim!, bufferRemaining: 0 },
    };
    expect(previewAction(zero, "TK3", cellId).disabled).toBe(true);
    const refused = applyAction(zero, "TK3", cellId);
    expect(refused.sim!.paused).toBe(true);
    expect(refused.sim!.cells.find((c) => c.id === cellId)!.usedBuffer).toBe(false);
  });

  it("menahan angka akhir Fase 4 sebelum simulasi selesai", () => {
    let session = workshopReady();
    session = advanceUntilPause(session);
    expect(session.sim?.finished).toBe(false);
    const metrics = bundleMetrics(session.sim!, session.params);
    expect(metrics.deviationDays).toBeLessThan(0);
    const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
    expect(app).toContain("Simulasi belum selesai (berhenti di Takt");
    expect(app).toContain("Hari selesai dan deviasi akhir ditahan");
    expect(app).toContain("Penyebut Takt Tepat Waktu");
    const report = { ...buildReport(session, "2026-12-20T00:00:00.000Z"), metrics: null, incomplete: true };
    expect(report.prediction.actualBottleneckWagon).toBeNull();
    expect(report.prediction.actualCascade).toBeNull();
    expect(reportText(report)).toContain("simulasi belum selesai");
    expect(reportText(report)).toContain("aktual belum tersedia");
    expect(reportText(report)).not.toContain("Deviasi jadwal:");
    expect(reportCsv(report)).toContain("simulasi belum selesai");
    expect(reportCsv(report)).toContain("prediksi_vs_aktual,gerbong_pembatas_aktual,belum tersedia");
    expect(reportCsv(report)).toContain("prediksi_vs_aktual,rambatan_aktual,belum tersedia");
  });

  it("menggeser batang garis waktu, memakai Rawat, dan menandai keterlambatan", () => {
    const session = workshopReady();
    const macro = evaluateMacro(session.params, true);
    const timeline = macroTimeline(macro, { ...session.params, d_total: 90 });
    expect(timeline).toContain('x="118"');
    expect(timeline).toContain("Tenggat pemilik");
    expect(timeline).toMatch(/text-anchor="(start|end)"/);

    const paused = pauseOnG1(session);
    const live = zoneMapLive(paused.sim!, paused.sim!.takt, false);
    expect(live).not.toContain("BUFFER");
    expect(live).toContain("Terlambat");
    const curingSim = structuredClone(paused.sim!);
    const cure = curingSim.cells.find((c) => c.technical && c.zoneIndex === 0)!;
    cure.actualStart = curingSim.takt;
    cure.status = "berjalan";
    const curingMap = zoneMapLive(curingSim, curingSim.takt, false);
    expect(curingMap).toContain("Rawat");
    expect(curingMap).not.toContain("BUFFER");

    const delayed = structuredClone(paused.sim!);
    const cell = delayed.cells.find((c) => c.id === delayed.triggerCellId)!;
    cell.actualStart = cell.plannedStart + 1;
    const train = trainLive(delayed, delayed.takt, "cure", null);
    expect(train).toContain("train-ghost");
    expect(train).toMatch(/train-cell hatch[^"]*"[\s\S]*?>Rawat</);
    expect(train).not.toMatch(/train-cell hatch[^"]*dim/);
    const plan = buildPlan(session.params, session.commitments);
    const hist = alignedHistogram(plan.profile, plan.peak);
    expect(hist).toContain("hbar-val");
    expect(hist).toContain("href peak");
    expect(hist).toContain("href avg");
    const range = rangeBar(80, 80, 80);
    expect(range).toContain("Min 80 · Rata 80,0 · Maks 80");
    expect(createSim(defaultParams(), "workshop").bufferRemaining).toBe(1);
  });
});
