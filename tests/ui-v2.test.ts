import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liveDeviationDays } from "../src/engine/metrics";
import { advanceOne, createV2Session, DEFAULT_SEQUENCE_NOTE, startExecution } from "../src/engine/session";
import { buildPlan } from "../src/engine/takt";
import { CONFIGS } from "../src/engine/labour";
import { ACTION_COPY, PATHWAYS, PHASES, WAGON_PRESETS, ZONE_LABEL, FLOOR_LABEL, shortWagonName } from "../src/ui/copy";
import { trainLive, trainPlan, zoneMapBalance } from "../src/ui/svg";
import { zoneBalance } from "../src/engine/takt";
import { CYCLES } from "../src/engine/types";

const uiFiles = [
  "src/ui/app.ts",
  "src/ui/copy.ts",
  "src/ui/svg.ts",
  "src/styles.css",
  "index.html",
].map((path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

const leaked = [
  /\bP0\b/,
  /\bP1\b/,
  /\bP2\b/,
  /\bK4\b/,
  /\bK3\b/,
  /\bK0\b/,
  /\bTK1a\b/,
  /\bG1\b/,
  /\bR1\b/,
  /ASUMSI/,
  /KEPUTUSAN/,
  /BERBASIS STANDAR/,
  /Jam efektif 7 jam per OH adalah keputusan/,
  /Seed tidak dipakai pada Workshop/,
  /Parameter yang berubah: 0/,
  /bukan gambar izin bangunan/,
  /tanpa akun, tanpa basis data/,
];

describe("Takt Sim v2", () => {
  it("membuka kasus rusun dan komitmen AHSP tanpa tombol upacara", () => {
    const session = createV2Session("workshop", "P0");
    expect(session.caseLoaded).toBe(true);
    expect(session.systemsDefined).toBe(true);
    expect(Object.keys(session.commitments).length).toBe(4);
    expect(session.zoneNote.length).toBeGreaterThan(8);
    const plan = buildPlan(session.params, session.commitments);
    expect(plan.Z).toBe(15);
    expect(new Set(plan.cells.map((c) => c.zoneIndex)).size).toBe(15);
  });

  it("menampilkan 15 zona pada kereta dan peta", () => {
    const session = createV2Session("workshop", "P0");
    const plan = buildPlan(session.params, session.commitments);
    const train = trainPlan(plan, null, null);
    expect(train).toContain("Lantai 1 · Z1");
    expect(train).toContain("Lantai 3 · Z5");
    expect(train).toContain('grid-column:1');
    expect(train).toContain('grid-row:2');
    expect(train).toContain('grid-row:16');
    expect(train).toContain("Rawat");
    expect(train).not.toContain("Keras");
    expect(shortWagonName("Pengerasan")).toBe("Rawat");
    const rows = CYCLES.flatMap((cycle) => zoneBalance(session.params, cycle));
    const map = zoneMapBalance(rows);
    expect(map).toContain("HOK");
    expect((map.match(/HOK/g) ?? []).length).toBe(15);
  });

  it("memakai istilah Indonesia pada jalur, fase, dan paket kerja", () => {
    expect(PATHWAYS.map((p) => p.title)).toEqual([
      "Latihan Penuh (Dari Awal)",
      "Langsung Rancang Takt",
      "Langsung Uji Gangguan Lapangan",
    ]);
    expect(PHASES).toHaveLength(4);
    expect(WAGON_PRESETS.map((p) => p.title)).toEqual(["4 Paket Kerja", "3 Paket Kerja", "2 Paket Kerja"]);
    expect(CONFIGS.K4.wagons.every((w) => w.items.length > 0)).toBe(true);
    expect(ACTION_COPY.TK1a.title).toBe("Tambah regu siaga");
    expect(FLOOR_LABEL["Lantai 2"]).toBe("Lantai 1");
    expect(ZONE_LABEL.Tangga).toContain("Tangga");
  });

  it("tidak membocorkan kode internal pada teks yang dilihat pengguna", () => {
    const visible = [
      ...PATHWAYS.flatMap((p) => [p.title, p.blurb]),
      ...PHASES.flatMap((p) => [p.title, p.hint]),
      ...WAGON_PRESETS.map((p) => p.title),
      ...Object.values(ACTION_COPY).flatMap((a) => [a.title, a.summary]),
      trainPlan(buildPlan(createV2Session("workshop", "P0").params, createV2Session("workshop", "P0").commitments), null, null),
      zoneMapBalance(CYCLES.flatMap((cycle) => zoneBalance(createV2Session("workshop", "P0").params, cycle))),
    ].join("\n");
    for (const pattern of leaked) {
      expect(visible, String(pattern)).not.toMatch(pattern);
    }
    expect(visible).toContain("HOK");
    expect(visible).not.toMatch(/\bOH\b/);
  });

  it("menghitung deviasi jadwal hidup tanpa angka negatif di awal simulasi", () => {
    let session = createV2Session("workshop", "P0");
    session = startExecution({
      ...session,
      sequenceNote: DEFAULT_SEQUENCE_NOTE,
      baselineLocked: true,
      bufferRecorded: true,
    });
    expect(session.sim).not.toBeNull();
    expect(liveDeviationDays(session.sim!, session.params)).toBe(0);
    session = advanceOne(session);
    session = advanceOne(session);
    const deviation = liveDeviationDays(session.sim!, session.params);
    expect(deviation).toBeGreaterThanOrEqual(0);
    expect(deviation).not.toBe(-72);
    if (session.sim?.paused) expect(deviation).toBeGreaterThan(0);
  });

  it("menjelaskan batang perawatan beton pada legend kereta Fase 2 dan Fase 3", () => {
    const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
    expect(app).toContain("Perawatan beton (curing)");
    expect(app).toContain("Pengerasan 7 hari");
    expect(app).toContain('WAGON_COLOR[w.id]');
    expect(app).toContain('id: "cure", name: "Perawatan beton (curing)"');
    let session = createV2Session("workshop", "P0");
    session = startExecution({
      ...session,
      sequenceNote: DEFAULT_SEQUENCE_NOTE,
      baselineLocked: true,
      bufferRecorded: true,
    });
    const live = trainLive(session.sim!, 0, null, null);
    expect(live).toContain("Rawat");
    expect(live).not.toContain("Keras");
  });
});
