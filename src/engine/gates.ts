import { CONFIGS } from "./labour";
import { evaluateMacro } from "./macro";
import { buildPlan, crewLimit, overTakt, shortWagons, taktRealistic, zoneBalance } from "./takt";
import type { GateItem, Session } from "./types";
import { CYCLES } from "./types";

const NOTE_MIN = 8;

function noteOk(text: string): boolean {
  return text.trim().length >= NOTE_MIN;
}

export function commitmentsComplete(session: Session): boolean {
  const wagons = CONFIGS[session.params.wagonConfig].wagons;
  return wagons.every((w) => {
    const c = session.commitments[w.id];
    if (!c) return false;
    return c.acceptedAhsp || c.source === "tim" || c.source === "pernyataan" || c.source === "uji pertama";
  });
}

export function zonesAccepted(session: Session): boolean {
  const balanced = CYCLES.every((cyc) => zoneBalance(session.params, cyc).every((r) => r.flag === "seimbang"));
  return balanced || noteOk(session.zoneNote);
}

export function utilizationAccepted(session: Session): boolean {
  const plan = buildPlan(session.params, session.commitments);
  if (overTakt(plan).length > 0) return false;
  if (shortWagons(plan, session.params.u_min).length === 0) return true;
  return noteOk(session.wagonNote);
}

export function curingConflict(session: Session): boolean {
  const plan = buildPlan(session.params, session.commitments);
  for (const cell of plan.cells) {
    if (cell.technical || cell.wagonIndex !== 0 || cell.zoneIndex < 5) continue;
    const below = plan.cells.find((c) => c.zoneIndex === cell.zoneIndex - 5 && c.technical);
    if (!below) continue;
    const curingFinish = below.taktStart + below.taktSpan;
    if (cell.taktStart < curingFinish) return true;
  }
  return false;
}

export function densityOk(session: Session): boolean {
  const plan = buildPlan(session.params, session.commitments);
  const area = session.params.geometry.bay_x * (session.params.geometry.span_AB + session.params.geometry.span_BC);
  return plan.cells.every((c) => {
    if (c.technical) return true;
    return c.n <= crewLimit(area, session.params.s_min, c.heads);
  });
}

export function evaluateGates(session: Session): GateItem[] {
  const macro = evaluateMacro(session.params, session.systemsDefined);
  const plan = buildPlan(session.params, session.commitments);
  const items: GateItem[] = [];
  const add = (stage: number, code: string, pass: boolean, message: string) => {
    items.push({ stage, code, pass, message });
  };

  add(0, "sistem", session.systemsDefined, "Dua sistem takt sudah didefinisikan.");
  add(0, "serah-terima", macro.handoverOk, "Serah terima antarsistem memenuhi batas minimum.");
  add(0, "tenggat-makro", macro.deadlineOk, "Durasi bangunan tidak melampaui tenggat, atau tenggat tidak diisi.");

  add(1, "kasus", session.caseLoaded, "Kasus struktur sudah dimuat sehingga setiap kegiatan memiliki kuantitas.");
  add(1, "ahsp", session.caseLoaded, "Setiap kegiatan memiliki koefisien AHSP dan satuan.");

  add(2, "zona", zonesAccepted(session), "Zona berada dalam toleransi atau penyimpangan diterima tertulis.");

  add(3, "komitmen", commitmentsComplete(session), "Setiap wagon beregu memiliki komitmen tim atau nilai AHSP yang diterima.");
  add(3, "realistis", taktRealistic(session.params, session.commitments), "Takt realistis untuk semua wagon dan zona.");
  add(3, "pemanfaatan", utilizationAccepted(session), "Pemanfaatan wagon tidak melampaui takt, dan wagon pendek diterima tertulis bila ada.");

  const stage3 = commitmentsComplete(session) && taktRealistic(session.params, session.commitments) && utilizationAccepted(session);
  add(4, "sel", stage3 && overTakt(plan).length === 0, "Semua sel lolos pemeriksaan durasi.");
  add(
    4,
    "tenggat",
    session.params.d_total === null || plan.D <= session.params.d_total + 1e-9,
    "Durasi rencana sesuai tenggat, atau tenggat tidak diisi.",
  );

  const chosen = session.alternatives.find((a) => a.id === session.selectedAlternativeId);
  add(5, "pilih", Boolean(chosen), "Satu alternatif dipilih sebagai rencana akhir.");
  add(5, "lolos", Boolean(chosen && chosen.summary.feasible && overTakt(chosen.summary).length === 0), "Alternatif terpilih lolos Tahap 3 dan 4.");

  add(6, "kepadatan", densityOk(session), "Jumlah orang pada setiap zona tidak melampaui batas kepadatan.");
  add(
    6,
    "prasyarat",
    !curingConflict(session) || noteOk(session.sequenceNote),
    "Prasyarat pengerasan 7 hari lantai di bawahnya terpenuhi. Mendahului akhir pengerasan itu di lapangan mensyaratkan reshoring atau persetujuan perencana struktur, bukan hanya catatan teks.",
  );
  add(6, "buffer", session.bufferRecorded, "Letak dan ukuran buffer tercatat.");
  add(6, "makro", macro.handoverOk, "Antarmuka makro masih terpenuhi.");
  add(6, "kunci", session.baselineLocked, "Rencana dikunci sebagai garis dasar.");

  add(7, "jalan", Boolean(session.sim && (session.sim.finished || session.sim.paused)), "Pelaksanaan dijalankan sampai selesai atau sampai pemicu kendali.");
  add(8, "pemicu", Boolean(session.sim && session.sim.paused && session.sim.triggerCellId), "Tahap 8 terbuka hanya bila sebuah sel terlambat.");

  return items;
}

export function stagePassed(session: Session, stage: number): boolean {
  if (stage === 7) return Boolean(session.sim?.finished);
  if (stage === 8) return Boolean(session.sim && session.sim.actions.length > 0 && !session.sim.paused);
  return evaluateGates(session)
    .filter((g) => g.stage === stage)
    .every((g) => g.pass);
}

export function failedBefore(session: Session, stage: number): GateItem[] {
  return evaluateGates(session).filter((g) => g.stage < stage && g.stage <= 6 && !g.pass);
}

export function canOpen(session: Session, stage: number): { ok: boolean; warnings: string[] } {
  if (stage < 0 || stage > 8) return { ok: false, warnings: ["Tahap tidak dikenal."] };
  if (stage === 8) {
    const triggered = Boolean(session.sim?.paused && session.sim.triggerCellId);
    if (!triggered) return { ok: false, warnings: ["Tahap 8 terbuka hanya bila sebuah sel terlambat satu takt."] };
    return { ok: true, warnings: [] };
  }
  if (session.mode === "lanjutan") {
    const failed = failedBefore(session, stage);
    const warnings = failed.map((g) => `Tahap ${g.stage}: ${g.message}`);
    return { ok: true, warnings };
  }
  if (stage === 0) return { ok: true, warnings: [] };
  for (let s = 0; s < stage; s++) {
    if (s === 7) continue;
    if (!stagePassed(session, s)) {
      const failed = evaluateGates(session).filter((g) => g.stage === s && !g.pass);
      return {
        ok: false,
        warnings: failed.map((g) => `Tahap ${s} belum lolos: ${g.message}`),
      };
    }
  }
  if (stage === 7 && !session.baselineLocked) {
    return { ok: false, warnings: ["Pelaksanaan dimulai setelah garis dasar dikunci pada Tahap 6."] };
  }
  return { ok: true, warnings: [] };
}
