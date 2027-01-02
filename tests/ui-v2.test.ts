import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { liveDeviationDays } from "../src/engine/metrics";
import {
  advanceOne,
  createV2Session,
  DEFAULT_SEQUENCE_NOTE,
  PERSISTED_VIEW_SCHEMA_VERSION,
  startExecution,
} from "../src/engine/session";
import { loadView } from "../src/ui/app";
import { buildPlan } from "../src/engine/takt";
import { CONFIGS } from "../src/engine/labour";
import {
  ACTION_COPY,
  CURING_BAR_LABEL,
  CURING_LEGEND_LABEL,
  PATHWAYS,
  PHASES,
  WAGON_COLOR,
  WAGON_PRESETS,
  ZONE_LABEL,
  FLOOR_LABEL,
  shortWagonName,
  trainBarLabel,
  trainLegendItems,
} from "../src/ui/copy";
import { trainLive, trainPlan, zoneMapBalance, zoneMapLive } from "../src/ui/svg";
import { createSim } from "../src/engine/simulate";
import { zoneBalance } from "../src/engine/takt";
import { CYCLES } from "../src/engine/types";

const uiFiles = [
  "src/ui/app.ts",
  "src/ui/copy.ts",
  "src/ui/svg.ts",
  "src/styles.css",
  "index.html",
].map((path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const faviconSvg = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");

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

function contrastRatio(first: string, second: string): number {
  const luminance = (color: string) => {
    const channels = color.match(/[0-9a-f]{2}/gi)!.map((channel) => parseInt(channel, 16) / 255);
    const linear = channels.map((channel) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
  };
  const light = Math.max(luminance(first), luminance(second));
  const dark = Math.min(luminance(first), luminance(second));
  return (light + 0.05) / (dark + 0.05);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Takt Sim v2", () => {
  it("memasang logo SVG yang sama di header dan favicon", () => {
    expect(uiFiles[4]).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />');
    expect(uiFiles[0]).toContain('<img class="brand-logo" src="./favicon.svg" alt="" width="32" height="32" />');
    expect(faviconSvg).toContain('viewBox="0 0 48 48"');
    expect(faviconSvg).toContain('fill="#c85a23"');
    expect(faviconSvg).toContain('fill="#b78016"');
    expect(faviconSvg).toContain('fill="#2563a8"');
    expect(faviconSvg).toContain('fill="#2d8a5b"');
  });

  it("menggambarkan pola takt dengan blok seragam bertangga diagonal dan urutan warna konsisten", () => {
    const blocks = [...faviconSvg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" fill="(#[\da-f]+)"\/>/gi)]
      .map(([, x, y, width, height, fill]) => ({
        x: Number(x),
        y: Number(y),
        width: Number(width),
        height: Number(height),
        fill: fill!.toLowerCase(),
      }));
    const rowYs = [...new Set(blocks.map((block) => block.y))].sort((a, b) => a - b);
    const rows = rowYs.map((y) =>
      blocks.filter((block) => block.y === y).sort((a, b) => a.x - b.x),
    );

    expect(blocks).toHaveLength(12);
    expect(new Set(blocks.map((block) => `${block.width}x${block.height}`))).toEqual(new Set(["5x5"]));
    expect(rows.map((row) => row.map((block) => block.x))).toEqual([
      [4, 11, 18, 25],
      [11, 18, 25, 32],
      [18, 25, 32, 39],
    ]);
    for (const row of rows) {
      expect(row.map((block) => block.fill)).toEqual(["#c85a23", "#b78016", "#2563a8", "#2d8a5b"]);
    }
  });

  it("menampilkan statistik penggunaan yang dapat gagal secara halus", () => {
    expect(uiFiles[0]).toContain("Pengunjung:");
    expect(uiFiles[0]).toContain("Simulasi dijalankan:");
    expect(uiFiles[0]).toContain('data-usage-stats aria-live="polite"');
    expect(uiFiles[0]).toContain('if (pathway === "gangguan" && view.session.sim) recordSimulationStart()');
  });

  it("membuang sesi rusak, parsial, atau dengan versi skema yang tidak dikenal", () => {
    const session = createV2Session("workshop", "P0");
    const invalidPayloads = [
      "{",
      JSON.stringify({
        schemaVersion: PERSISTED_VIEW_SCHEMA_VERSION,
        session: { mode: "workshop", params: {} },
        phase: 1,
        pathway: "penuh",
      }),
      JSON.stringify({
        schemaVersion: PERSISTED_VIEW_SCHEMA_VERSION + 1,
        session,
        phase: 1,
        pathway: "penuh",
      }),
    ];

    for (const raw of invalidPayloads) {
      let removedKey: string | null = null;
      vi.stubGlobal("localStorage", {
        getItem: () => raw,
        removeItem: (key: string) => {
          removedKey = key;
        },
      });
      const restored = loadView();
      expect(restored.session.scenario).toBe("P0");
      expect(restored.phase).toBe(1);
      expect(restored.pathway).toBe("penuh");
      expect(removedKey).toBe("takt-sim-v2");
      vi.unstubAllGlobals();
    }

    const validRaw = JSON.stringify({
      schemaVersion: PERSISTED_VIEW_SCHEMA_VERSION,
      session,
      phase: 2,
      pathway: "rancang",
    });
    vi.stubGlobal("localStorage", { getItem: () => validRaw });
    const restored = loadView();
    expect(restored.session).toEqual(session);
    expect(restored.phase).toBe(2);
    expect(restored.pathway).toBe("rancang");
  });

  it("membuka kasus rusun dan komitmen AHSP tanpa tombol upacara", () => {
    const session = createV2Session("workshop", "P0");
    expect(session.caseLoaded).toBe(true);
    expect(session.systemsDefined).toBe(true);
    expect(Object.keys(session.commitments).length).toBe(4);
    expect(session.zoneNote.length).toBeGreaterThan(8);
    expect(session.predictedBottleneckWagonId).toBe("");
    expect(session.predictedCascade).toBe("");
    expect(session.controlAttempts).toEqual([]);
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

  it("menyediakan checkpoint dan debrief opsional tanpa mengunci navigasi atau mengganti Rawat", () => {
    const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
    expect(app).toContain("Prediksi cepat sebelum simulasi");
    expect(app).toContain("Alasan memilih rencana final");
    expect(app).toContain("Ulang dari kondisi gangguan");
    expect(app).toContain("Prediksi vs Aktual");
    expect(app).toContain("Gerbong yang diperkirakan membatasi aliran");
    expect(app).toContain('if (!session.selectedAlternativeId) return ""');
    expect(app).not.toContain('pathway !== "penuh" || !session.selectedAlternativeId');
    expect(app).toContain("Catatan refleksi (opsional)");
    expect(app).toContain("paling lama 2 takt");
    expect(app).toContain('view.phase = Number(phaseBtn.dataset.phase) as Phase');
    expect(app).toContain("workbench ${hasSelectedCell ? \"has-inspector\" : \"\"}");
    expect(app).toContain("outputFactor: alt.outputFactors?.[wagon.id]");
    expect(app).toContain('root.addEventListener("input"');
    const inputHandler = app.split('root.addEventListener("input"')[1]?.split('root.addEventListener("change"')[0] ?? "";
    expect(inputHandler).toContain("saveView(view)");
    expect(inputHandler).not.toContain("paint()");
    const noteChangeBlock = app
      .split('if (target.hasAttribute("data-alternative-note"))')[2]
      ?.split("if (target.dataset.commit)")[0] ?? "";
    expect(noteChangeBlock).toContain("saveView(view)");
    expect(noteChangeBlock).not.toContain("paint()");
    expect(app).not.toMatch(/wagon hilir/i);
    const control = readFileSync(new URL("../src/engine/control.ts", import.meta.url), "utf8");
    expect(control).not.toMatch(/wagon hilir|wagon\/zona/i);
    expect(CURING_BAR_LABEL).toBe("Rawat");
    expect(CURING_LEGEND_LABEL).toBe("Rawat beton");
    expect(uiFiles.find((_, index) => index === 3)).toContain(".workbench:not(.has-inspector)");
  });

  it("menandai batang perawatan beton sebagai Rawat dan menjelaskan warnanya di legenda", () => {
    expect(CURING_BAR_LABEL).toBe("Rawat");
    expect(shortWagonName("Pengerasan")).toBe("Rawat");
    expect(trainBarLabel(true, "Pengerasan")).toBe("Rawat");
    expect(CURING_LEGEND_LABEL).toBe("Rawat beton");
    expect(WAGON_COLOR.cure).toBe("#5b6675");
    const legend = trainLegendItems("K4");
    expect(legend.at(-1)).toEqual({ id: "cure", name: "Rawat beton" });
    expect(legend.map((item) => item.name)).toContain("Rawat beton");

    const session = createV2Session("workshop", "P0");
    const plan = buildPlan(session.params, session.commitments);
    const train = trainPlan(plan, null, null);
    expect(train).toContain(">Rawat<");
    expect(train).not.toContain("Keras");

    const sim = createSim(session.params, session.mode, session.commitments);
    const live = trainLive(sim, 0, null, null);
    expect(live).toContain(">Rawat<");
    expect(live).not.toContain("Keras");

    const app = readFileSync(new URL("../src/ui/app.ts", import.meta.url), "utf8");
    expect(app).toContain("trainLegendItems");
    expect(app).toContain("Pengerasan 7 hari tanpa regu");
    expect(app).not.toContain("Keras");
    expect(app).toContain("APP_SUBTITLE");
    expect(app).not.toMatch(/ICE Center|IAMKRI/i);
    const copy = readFileSync(new URL("../src/ui/copy.ts", import.meta.url), "utf8");
    expect(copy).toContain("Simulator Perencanaan dan Pengendalian Takt");
  });

  it("memastikan warna gerbong dengan teks putih memenuhi kontras WCAG AA", () => {
    const textBackgrounds = new Set([...Object.values(WAGON_COLOR), "#9c4a00", "#c53030"]);
    for (const background of textBackgrounds) {
      expect(contrastRatio(background, "#ffffff"), background).toBeGreaterThanOrEqual(4.5);
    }
    const live = zoneMapLive(createSim(createV2Session("workshop", "P0").params, "workshop"), 0, false);
    expect(live).not.toContain("fill-opacity");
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
});
