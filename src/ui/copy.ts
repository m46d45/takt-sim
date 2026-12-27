import { ACTIVITY_LABEL } from "../engine/ahsp";
import { CONFIGS } from "../engine/labour";
import type {
  ActionCode,
  CycleName,
  DisturbanceCode,
  Mode,
  ScenarioId,
  WagonConfigId,
  ZoneCode,
} from "../engine/types";

export type Pathway = "penuh" | "rancang" | "gangguan";
export type Phase = 1 | 2 | 3 | 4;

export const APP_NAME = "Takt Sim";
export const APP_SUBTITLE = "Simulator Perencanaan dan Pengendalian Takt";

export const FLOOR_LABEL: Record<CycleName, string> = {
  "Lantai 2": "Lantai 1",
  "Lantai 3": "Lantai 2",
  Atap: "Lantai 3",
};

export const ZONE_LABEL: Record<ZoneCode, string> = {
  U1: "Z1",
  U2: "Z2",
  Tangga: "Z3 Tangga",
  U3: "Z4",
  U4: "Z5",
};

export const ZONE_SHORT: Record<ZoneCode, string> = {
  U1: "Z1",
  U2: "Z2",
  Tangga: "Z3",
  U3: "Z4",
  U4: "Z5",
};

export const PATHWAYS: { id: Pathway; scenario: ScenarioId; title: string; blurb: string }[] = [
  {
    id: "penuh",
    scenario: "P0",
    title: "Latihan Penuh (Dari Awal)",
    blurb: "Kenali proyek dan zona, rancang kereta, lalu uji gangguan.",
  },
  {
    id: "rancang",
    scenario: "P1",
    title: "Langsung Rancang Takt",
    blurb: "Lewati pengenalan zona dan langsung susun kereta kerja.",
  },
  {
    id: "gangguan",
    scenario: "P2",
    title: "Langsung Uji Gangguan Lapangan",
    blurb: "Pakai rencana siap pakai dan latih kendali saat ada hambatan.",
  },
];

export const PHASES: { id: Phase; title: string; hint: string }[] = [
  { id: 1, title: "Fase 1 · Proyek & Zona", hint: "Lihat denah, beban kerja, dan garis waktu makro." },
  { id: 2, title: "Fase 2 · Rancang Kereta Takt", hint: "Susun gerbong, durasi takt, dan bandingkan alternatif." },
  { id: 3, title: "Fase 3 · Simulasi & Kendali", hint: "Jalankan kereta dan pulihkan hambatan lapangan." },
  { id: 4, title: "Fase 4 · Evaluasi & Laporan", hint: "Bandingkan rencana dengan aktual, lalu unduh laporan." },
];

export const WAGON_PRESETS: { id: WagonConfigId; title: string }[] = [
  { id: "K4", title: "4 Paket Kerja" },
  { id: "K3", title: "3 Paket Kerja" },
  { id: "K0", title: "2 Paket Kerja" },
];

export const WAGON_COLOR: Record<string, string> = {
  bkb: "#c05621",
  bpt: "#b7791f",
  bek: "#c05621",
  besi: "#2b6cb0",
  cor: "#2f855a",
  kb: "#c05621",
  pt: "#b7791f",
  cure: "#718096",
  buffer: "#a0aec0",
};

/** Label pendek batang perawatan beton di papan kereta takt. */
export const CURING_BAR_LABEL = "Rawat";
/** Keterangan legenda warna abu-abu untuk perawatan beton. */
export const CURING_LEGEND_LABEL = "Rawat beton";

export const ACTION_COPY: Record<
  ActionCode,
  { title: string; summary: string }
> = {
  TK1a: {
    title: "Tambah regu siaga",
    summary: "Regu cadangan masuk pada takt ini. Kapasitas naik segera bila kepadatan masih longgar.",
  },
  TK1b: {
    title: "Mobilisasi regu dari luar",
    summary: "Regu tambahan datang setelah jeda satu takt. Cocok bila cadangan di lokasi tidak ada.",
  },
  TK3: {
    title: "Pakai buffer waktu",
    summary: "Serap keterlambatan dengan cadangan waktu. Gerbong berikutnya tidak ikut tertahan oleh sel ini.",
  },
  TK4: {
    title: "Tahan gerbong berikutnya",
    summary: "Tunda gerbong berikutnya di zona yang sama agar pekerja tidak menunggu sia-sia.",
  },
  TK5: {
    title: "Susun ulang zona",
    summary: "Tukar urutan zona bila zona saling independen. Pada struktur rusun, urutan biasanya tetap.",
  },
  TK6: {
    title: "Terima dan laporkan",
    summary: "Catat keterlambatan tanpa menambah kapasitas. Durasi aktual boleh mundur.",
  },
};

export const DISTURBANCE_TITLE: Record<DisturbanceCode, string> = {
  G1: "Regu absen",
  G2: "Material terlambat",
  G3: "Perubahan desain",
  G4: "Pekerjaan ulang",
};

export function pathwayOf(scenario: ScenarioId): Pathway {
  if (scenario === "P1") return "rancang";
  if (scenario === "P2") return "gangguan";
  return "penuh";
}

export function scenarioOf(pathway: Pathway): ScenarioId {
  if (pathway === "rancang") return "P1";
  if (pathway === "gangguan") return "P2";
  return "P0";
}

export function modeLabel(mode: Mode): string {
  return mode === "lanjutan" ? "Mode Eksperimen (Lanjutan)" : "Mode Kelas (Workshop)";
}

export function wagonTitle(config: WagonConfigId): string {
  return WAGON_PRESETS.find((p) => p.id === config)?.title ?? "Paket Kerja";
}

export function activityList(items: readonly string[]): string {
  return items.map((item) => ACTIVITY_LABEL[item as keyof typeof ACTIVITY_LABEL] ?? item).join(" · ");
}

export function wagonActivities(config: WagonConfigId, wagonId: string): string {
  const wagon = CONFIGS[config].wagons.find((w) => w.id === wagonId);
  return wagon ? activityList(wagon.items) : "";
}

export function floorZoneLabel(cycle: CycleName, zone: ZoneCode): string {
  return `${FLOOR_LABEL[cycle]} · ${ZONE_LABEL[zone]}`;
}

export function shortWagonName(name: string): string {
  if (name.startsWith("Bekisting kolom")) return "Kolom";
  if (name.startsWith("Bekisting pelat")) return "Pelat";
  if (name.startsWith("Bekisting")) return "Bekisting";
  if (name.startsWith("Pembesian")) return "Besi";
  if (name.startsWith("Pengecoran")) return "Cor";
  if (name.startsWith("Kolom")) return "Kolom";
  if (name.startsWith("Pelat")) return "Pelat";
  if (name.startsWith("Pengerasan")) return CURING_BAR_LABEL;
  return name;
}

export function trainBarLabel(technical: boolean, wagonName: string): string {
  return technical ? CURING_BAR_LABEL : shortWagonName(wagonName);
}

export function trainLegendItems(wagonConfig: WagonConfigId): { id: string; name: string }[] {
  return [
    ...CONFIGS[wagonConfig].wagons.map((w) => ({ id: w.id, name: w.name })),
    { id: "cure", name: CURING_LEGEND_LABEL },
  ];
}

export function plainText(value: string): string {
  return value
    .replaceAll("Z3 Tangga", "⟦TANGGA⟧")
    .replaceAll("Lantai 2", "Lantai 1")
    .replaceAll("Lantai 3", "Lantai 2")
    .replaceAll("Atap", "Lantai 3")
    .replaceAll("U1", "Z1")
    .replaceAll("U2", "Z2")
    .replaceAll("Tangga", "Z3 Tangga")
    .replaceAll("⟦TANGGA⟧", "Z3 Tangga")
    .replaceAll("U3", "Z4")
    .replaceAll("U4", "Z5");
}

export function formatHok(value: number, digits = 1): string {
  return `${value.toFixed(digits).replace(".", ",")} HOK`;
}

export function ahspUnitLabel(items: readonly string[]): string {
  const first = items[0] ?? "";
  if (first.startsWith("cor")) return "m³/regu/hari";
  if (first.startsWith("besi")) return "kg/regu/hari";
  return "m²/regu/hari";
}

export const FLOOR3_ZONE_NOTE =
  "Z1 dan Z5 (92,7 HOK) tampak Seimbang di Lantai 1–2, tetapi Lebih berat di Lantai 3 karena lantai itu tidak memiliki tangga naik sehingga rata-rata beban lantai lebih rendah.";

export const DEFAULT_ZONE_NOTE =
  "Zona tangga lebih berat dan zona tengah lebih ringan. Penyimpangan diterima untuk latihan takt.";
export const DEFAULT_WAGON_NOTE =
  "Pengecoran selesai lebih cepat dari satu takt karena volume beton kecil. Pemanfaatan rendah diterima untuk latihan.";
export const DEFAULT_SEQUENCE_NOTE =
  "Urutan latihan diterima: lantai berikutnya boleh mulai sebelum pengerasan 7 hari selesai, dengan catatan teknis reshoring.";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
