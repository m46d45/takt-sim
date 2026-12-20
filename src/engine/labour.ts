import { ahspKeyFor, crewOf, hokOf } from "./ahsp";
import type { ActivityId, CellQuantity, WagonConfigId, WagonDef } from "./types";

export const ACTIVITIES: ActivityId[] = [
  "bekisting_kolom",
  "bekisting_balok",
  "bekisting_pelat",
  "bekisting_tangga",
  "besi_kolom",
  "besi_balok",
  "besi_pelat",
  "besi_tangga",
  "cor_kolom",
  "cor_balok",
  "cor_pelat",
  "cor_tangga",
  "bongkar_kolom",
  "bongkar_balok",
  "bongkar_pelat",
  "bongkar_tangga",
];

export function activityQuantity(q: CellQuantity, item: ActivityId): number {
  if (item === "bekisting_kolom" || item === "bongkar_kolom") return q.kolom_form;
  if (item === "bekisting_balok" || item === "bongkar_balok") return q.balok_form;
  if (item === "bekisting_pelat" || item === "bongkar_pelat") return q.pelat_form;
  if (item === "bekisting_tangga" || item === "bongkar_tangga") return q.tangga_form;
  if (item === "besi_kolom") return q.kolom_kg;
  if (item === "besi_balok") return q.balok_kg;
  if (item === "besi_pelat") return q.pelat_kg;
  if (item === "besi_tangga") return q.tangga_kg;
  if (item === "cor_kolom") return q.kolom_m3;
  if (item === "cor_balok") return q.balok_m3;
  if (item === "cor_pelat") return q.pelat_m3;
  return q.tangga_m3;
}

/** D1: HOK satu kegiatan. Pembesian kolom/balok dapat memakai porsi semi mekanis. */
export function labourOf(q: CellQuantity, semiFrac: number): Record<ActivityId, number> {
  const sf = semiFrac;
  const besiKolbal = (kg: number): number =>
    hokOf("besi_kolbal", kg * (1 - sf)) + hokOf("besi_semi", kg * sf);
  return {
    bekisting_kolom: hokOf("bekisting", q.kolom_form),
    bekisting_balok: hokOf("bekisting", q.balok_form),
    bekisting_pelat: hokOf("bekisting", q.pelat_form),
    bekisting_tangga: hokOf("bekisting", q.tangga_form),
    besi_kolom: besiKolbal(q.kolom_kg),
    besi_balok: besiKolbal(q.balok_kg),
    besi_pelat: hokOf("besi_pelat", q.pelat_kg),
    besi_tangga: hokOf("besi_pelat", q.tangga_kg),
    cor_kolom: hokOf("cor", q.kolom_m3),
    cor_balok: hokOf("cor", q.balok_m3),
    cor_pelat: hokOf("cor", q.pelat_m3),
    cor_tangga: hokOf("cor", q.tangga_m3),
    bongkar_kolom: hokOf("bongkar", q.kolom_form),
    bongkar_balok: hokOf("bongkar", q.balok_form),
    bongkar_pelat: hokOf("bongkar", q.pelat_form),
    bongkar_tangga: hokOf("bongkar", q.tangga_form),
  };
}

/** Hari bila satu regu utuh. Keluaran regu dari AHSP, atau dikali faktor komitmen. */
export function daysOneCrew(q: CellQuantity, semiFrac: number, outputFactor = 1): Record<ActivityId, number> {
  const sf = semiFrac;
  const oBek = crewOf("bekisting").output * outputFactor;
  const oBg = crewOf("bongkar").output * outputFactor;
  const oPl = crewOf("besi_pelat").output * outputFactor;
  const oKb = crewOf("besi_kolbal").output * outputFactor;
  const oSm = crewOf("besi_semi").output * outputFactor;
  const oCor = crewOf("cor").output * outputFactor;
  const kb = (kg: number): number => (kg * (1 - sf)) / oKb + (kg * sf) / oSm;
  const d = {} as Record<ActivityId, number>;
  d.bekisting_kolom = q.kolom_form / oBek;
  d.bekisting_balok = q.balok_form / oBek;
  d.bekisting_pelat = q.pelat_form / oBek;
  d.bekisting_tangga = q.tangga_form / oBek;
  d.besi_kolom = kb(q.kolom_kg);
  d.besi_balok = kb(q.balok_kg);
  d.besi_pelat = q.pelat_kg / oPl;
  d.besi_tangga = q.tangga_kg / oPl;
  for (const k of ["kolom", "balok", "pelat", "tangga"] as const) {
    d[`cor_${k}`] = q[`${k}_m3`] / oCor;
    d[`bongkar_${k}`] = q[`${k}_form`] / oBg;
  }
  return d;
}

export function sumItems(values: Record<ActivityId, number>, items: ActivityId[]): number {
  return items.reduce((a, item) => a + values[item], 0);
}

/** Orang per regu pada kegiatan berdurasi terbesar dalam wagon. */
export function dominantHeads(items: ActivityId[], days: Record<ActivityId, number>): number {
  let best = items[0]!;
  for (const item of items) {
    if (days[item] > days[best]) best = item;
  }
  return crewOf(ahspKeyFor(best)).heads;
}

export const CONFIGS: Record<WagonConfigId, { label: string; wagons: WagonDef[] }> = {
  K0: {
    label: "K0 dua wagon",
    wagons: [
      {
        id: "kb",
        name: "Kolom & balok",
        technical: false,
        items: ["bekisting_kolom", "bekisting_balok", "besi_kolom", "besi_balok", "cor_kolom", "cor_balok", "bongkar_kolom", "bongkar_balok"],
      },
      {
        id: "pt",
        name: "Pelat & tangga",
        technical: false,
        items: ["bekisting_pelat", "bekisting_tangga", "besi_pelat", "besi_tangga", "cor_pelat", "cor_tangga", "bongkar_pelat", "bongkar_tangga"],
      },
    ],
  },
  K3: {
    label: "K3 tiga wagon",
    wagons: [
      {
        id: "bek",
        name: "Bekisting",
        technical: false,
        items: ["bekisting_kolom", "bekisting_balok", "bekisting_pelat", "bekisting_tangga", "bongkar_kolom", "bongkar_balok", "bongkar_pelat", "bongkar_tangga"],
      },
      { id: "besi", name: "Pembesian", technical: false, items: ["besi_kolom", "besi_balok", "besi_pelat", "besi_tangga"] },
      { id: "cor", name: "Pengecoran", technical: false, items: ["cor_kolom", "cor_balok", "cor_pelat", "cor_tangga"] },
    ],
  },
  K4: {
    label: "K4 empat wagon",
    wagons: [
      {
        id: "bkb",
        name: "Bekisting kolom & balok",
        technical: false,
        items: ["bekisting_kolom", "bekisting_balok", "bongkar_kolom", "bongkar_balok"],
      },
      {
        id: "bpt",
        name: "Bekisting pelat & tangga",
        technical: false,
        items: ["bekisting_pelat", "bekisting_tangga", "bongkar_pelat", "bongkar_tangga"],
      },
      { id: "besi", name: "Pembesian", technical: false, items: ["besi_kolom", "besi_balok", "besi_pelat", "besi_tangga"] },
      { id: "cor", name: "Pengecoran", technical: false, items: ["cor_kolom", "cor_balok", "cor_pelat", "cor_tangga"] },
    ],
  },
};

export function curingSlots(curingDays: number, T: number): number {
  return Math.ceil(curingDays / T);
}

export function trainWagonCount(config: WagonConfigId, curingDays: number, T: number): number {
  return CONFIGS[config].wagons.length + curingSlots(curingDays, T);
}

export function totalOh(labour: Record<ActivityId, number>): number {
  return ACTIVITIES.reduce((a, id) => a + labour[id], 0);
}
