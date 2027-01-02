import { AHSP, crewOf } from "../engine/ahsp";
import { ACTION_CODES, applyAction, bufferRemainingOf, buildControlFeedback, previewAction } from "../engine/control";
import { cellKey, computeQuantities } from "../engine/denah";
import { curingConflict } from "../engine/gates";
import { CONFIGS } from "../engine/labour";
import { evaluateMacro } from "../engine/macro";
import { liveDeviationDays } from "../engine/metrics";
import { buildReport, formatNumber, reportCsv, reportText } from "../engine/report";
import {
  PERSISTED_VIEW_SCHEMA_VERSION,
  advanceOne,
  createV2Session,
  makeAlternative,
  parsePersistedView,
  replayControlPoint,
  setAutoCascade,
  startExecution,
} from "../engine/session";
import type { PersistedView } from "../engine/session";
import { runReplication } from "../engine/simulate";
import { buildPlan, minTakt, zoneBalance } from "../engine/takt";
import type { ActionCode, Mode, ReplicationStats, Session, SimState, WagonConfigId } from "../engine/types";
import { CYCLES, ZONES } from "../engine/types";
import {
  ACTION_COPY,
  APP_NAME,
  APP_SUBTITLE,
  DEFAULT_SEQUENCE_NOTE,
  DISTURBANCE_TITLE,
  FLOOR_LABEL,
  FLOOR3_ZONE_NOTE,
  PATHWAYS,
  PHASES,
  WAGON_COLOR,
  WAGON_PRESETS,
  ZONE_LABEL,
  activityList,
  ahspUnitLabel,
  escapeHtml,
  floorZoneLabel,
  plainText,
  modeLabel,
  pathwayOf,
  scenarioOf,
  trainLegendItems,
  wagonActivities,
  wagonTitle,
  type Pathway,
  type Phase,
} from "./copy";
import { alignedHistogram, macroTimeline, rangeBar, trainLive, trainPlan, zoneMapBalance, zoneMapLive } from "./svg";
import { incrementSimulationCount, loadUsageStats, type UsageStats } from "./usageStats";

const STORE = "takt-sim-v2";

interface View {
  session: Session;
  phase: Phase;
  pathway: Pathway;
  focusWagon: string | null;
  selectedId: string | null;
  viewTakt: number | null;
  playing: boolean;
  infoOpen: boolean;
  experimentOpen: boolean;
  qtyOpen: boolean;
  advancedOpen: boolean;
  replication: ReplicationStats | null;
}

function reportForExport(session: Session) {
  const report = buildReport(session);
  if (session.sim && !session.sim.finished) {
    return {
      ...report,
      metrics: null,
      prediction: {
        ...report.prediction,
        actualBottleneckWagon: null,
        actualCascade: null,
      },
      incomplete: true,
    };
  }
  return report;
}

function download(name: string, text: string, type: string): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function phaseFromSession(session: Session, pathway: Pathway): Phase {
  if (session.sim?.finished) return 4;
  if (session.sim) return 3;
  if (pathway === "rancang") return 2;
  if (pathway === "gangguan") return 3;
  return 1;
}

function hydrateSim(session: Session): Session {
  const hydrated = {
    ...session,
    predictedBottleneckWagonId: session.predictedBottleneckWagonId ?? "",
    predictedCascade: session.predictedCascade ?? "",
    alternativeReasonTags: session.alternativeReasonTags ?? [],
    alternativeNote: session.alternativeNote ?? "",
    alternativeSaveNotice: session.alternativeSaveNotice ?? "",
    reflectionNote: session.reflectionNote ?? "",
    controlReplay: session.controlReplay ?? null,
    controlFeedback: session.controlFeedback ?? null,
    controlAttempts: session.controlAttempts ?? [],
  };
  if (!hydrated.sim || typeof hydrated.sim.bufferRemaining === "number") return hydrated;
  return {
    ...hydrated,
    sim: { ...hydrated.sim, bufferRemaining: bufferRemainingOf(hydrated.sim, hydrated.params) },
  };
}

export function loadView(): View {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      const parsed = parsePersistedView(raw);
      if (parsed) {
        const session = hydrateSim(parsed.session);
        return {
          session,
          phase: parsed.phase,
          pathway: parsed.pathway,
          focusWagon: null,
          selectedId: null,
          viewTakt: session.sim?.takt ?? null,
          playing: false,
          infoOpen: false,
          experimentOpen: session.mode === "lanjutan",
          qtyOpen: false,
          advancedOpen: false,
          replication: null,
        };
      }
      localStorage.removeItem(STORE);
    }
  } catch {
    /* mulai sesi baru */
  }
  const session = createV2Session("workshop", "P0");
  return {
    session,
    phase: 1,
    pathway: "penuh",
    focusWagon: null,
    selectedId: null,
    viewTakt: null,
    playing: false,
    infoOpen: false,
    experimentOpen: false,
    qtyOpen: false,
    advancedOpen: false,
    replication: null,
  };
}

function saveView(view: View): void {
  const payload: PersistedView = {
    schemaVersion: PERSISTED_VIEW_SCHEMA_VERSION,
    session: view.session,
    phase: view.phase,
    pathway: view.pathway,
  };
  localStorage.setItem(STORE, JSON.stringify(payload));
}

function allBalance(session: Session) {
  return CYCLES.flatMap((cycle) => zoneBalance(session.params, cycle));
}

function crowding(session: Session): { maxPeople: number; peak: number; ratio: number; tone: string; label: string } {
  const plan = buildPlan(session.params, session.commitments);
  const area = session.params.geometry.bay_x * (session.params.geometry.span_AB + session.params.geometry.span_BC);
  const maxPeople = Math.max(1, Math.floor(area / session.params.s_min));
  const peak = plan.cells.reduce((best, cell) => (cell.technical ? best : Math.max(best, cell.n * cell.heads)), 0);
  const ratio = peak / maxPeople;
  const tone = ratio < 0.7 ? "lega" : ratio < 0.95 ? "sedang" : "padat";
  const label = tone === "lega" ? "Lega" : tone === "sedang" ? "Cukup" : "Padat";
  return { maxPeople, peak, ratio, tone, label };
}

function nextSteps(view: View): string[] {
  const { session, phase } = view;
  const steps: string[] = [];
  const plan = buildPlan(session.params, session.commitments);
  const macro = evaluateMacro(session.params, true);
  if (phase === 1) {
    if (!macro.handoverOk) steps.push("Geser awal penyelesaian agar tidak mendahului serah terima struktur.");
    if (!macro.deadlineOk) steps.push("Perpanjang tenggat pemilik atau percepat salah satu sistem agar durasi bangunan muat.");
  }

  if (phase === 2) {
    if (!plan.feasible) steps.push("Perpanjang durasi takt atau longgarkan ruang kerja minimum agar setiap gerbong muat.");
    if (curingConflict(session) && session.sequenceNote.trim().length < 8) {
      steps.push("Baca peringatan pengerasan 7 hari, lalu centang penerimaan urutan latihan sebelum mengunci rencana.");
    }
  }
  if (phase === 3 && !session.sim) steps.push("Kunci rencana di Fase 2, lalu mulai simulasi.");
  if (phase === 3 && session.sim?.paused) steps.push("Simulasi dijeda karena ada hambatan. Pilih satu kartu pemulihan di bawah kendali putar.");
  if (phase === 4 && !session.sim) steps.push("Jalankan simulasi lebih dahulu agar laporan punya angka aktual.");
  return steps;
}

function workshopNotice(session: Session): string {
  if (session.mode !== "workshop") return "";
  return `<div class="banner workshop-note"><strong>Mode latihan kelas (Workshop).</strong> Gangguan bersifat tetap; sel terdampak dibatasi selesai paling lama 2 takt agar demo kelas tetap ringkas.</div>`;
}

function predictionPanel(session: Session): string {
  const wagons = CONFIGS[session.params.wagonConfig].wagons;
  return `<fieldset class="learning-checkpoint">
    <legend>Prediksi cepat sebelum simulasi <span>(opsional)</span></legend>
    <div class="prediction-grid">
      <label>Gerbong yang diperkirakan membatasi aliran
        <select data-prediction="bottleneck">
          <option value="">Belum memilih</option>
          ${wagons.map((wagon) => `<option value="${escapeHtml(wagon.id)}" ${session.predictedBottleneckWagonId === wagon.id ? "selected" : ""}>${escapeHtml(wagon.name)}</option>`).join("")}
        </select>
      </label>
      <label>Apakah keterlambatan akan merambat?
        <select data-prediction="cascade">
          <option value="" ${!session.predictedCascade ? "selected" : ""}>Belum memilih</option>
          <option value="ya" ${session.predictedCascade === "ya" ? "selected" : ""}>Ya</option>
          <option value="tidak" ${session.predictedCascade === "tidak" ? "selected" : ""}>Tidak</option>
        </select>
      </label>
    </div>
  </fieldset>`;
}

function alternativeRationale(session: Session): string {
  if (!session.selectedAlternativeId) return "";
  const tags = ["Durasi", "Puncak Pekerja", "Keseimbangan Aliran", "Buffer"];
  return `<fieldset class="learning-checkpoint">
    <legend>Alasan memilih rencana final <span>(opsional)</span></legend>
    <div class="reason-tags">${tags.map((tag) => `<label class="check"><input type="checkbox" data-reason-tag="${escapeHtml(tag)}" ${session.alternativeReasonTags.includes(tag) ? "checked" : ""} /> ${tag}</label>`).join("")}</div>
    <label>Catatan singkat
      <input type="text" data-alternative-note maxlength="160" value="${escapeHtml(session.alternativeNote)}" placeholder="Apa pertimbangan utama Anda?" />
    </label>
  </fieldset>`;
}

function controlFeedback(session: Session): string {
  const feedback = session.controlFeedback;
  if (!feedback) return "";
  return `<section class="causal-feedback" aria-live="polite">
    <h3>Umpan balik sebab-akibat · ${escapeHtml(ACTION_COPY[feedback.action].title)}</h3>
    <p><strong>Gangguan:</strong> ${escapeHtml(feedback.disturbance ? `${DISTURBANCE_TITLE[feedback.disturbance]} pada ${feedback.cellLabel}` : feedback.cellLabel)}. ${escapeHtml(feedback.reason)}</p>
    <p><strong>Sel terdampak:</strong> ${escapeHtml(feedback.cellEffect)}</p>
    <p><strong>Aliran hilir:</strong> ${escapeHtml(feedback.flowEffect)}</p>
    <p><strong>Sumber daya / pekerja:</strong> ${escapeHtml(feedback.resourceEffect)}</p>
  </section>`;
}

function priorControlAttempts(session: Session): string {
  if (session.controlAttempts.length === 0) return "";
  return `<details class="attempt-history">
    <summary>Percobaan kendali tersimpan (${session.controlAttempts.length})</summary>
    <ol>${session.controlAttempts.map((attempt) => `<li>${escapeHtml(ACTION_COPY[attempt.action].title)} · ${escapeHtml(attempt.cellLabel)} · ${formatNumber(attempt.costHok, 1)} HOK; ${escapeHtml(attempt.flowEffect)}</li>`).join("")}</ol>
  </details>`;
}

function phaseDone(view: View, phase: Phase): boolean {
  if (phase === 1) return view.session.caseLoaded && view.session.systemsDefined;
  if (phase === 2) return Boolean(view.session.baselineLocked || view.session.sim);
  if (phase === 3) return Boolean(view.session.sim?.finished);
  return Boolean(view.session.sim?.finished);
}

function sessionDirty(view: View): boolean {
  const fresh = createV2Session(view.session.mode, scenarioOf(view.pathway));
  if (view.session.sim && view.pathway !== "gangguan") return true;
  if (view.session.alternatives.length > 0) return true;
  if (view.session.sequenceNote.trim().length >= 8 && view.pathway === "penuh") return true;
  const keys: (keyof Session["params"])[] = ["T", "s_min", "buffer_takt", "wagonConfig", "handover", "g", "d_total", "s2_W", "s2_Z", "s2_T"];
  return keys.some((key) => view.session.params[key] !== fresh.params[key]);
}

function header(view: View): string {
  return `
    <header class="top">
      <div class="brand">
        <div class="brand-title">
          <img class="brand-logo" src="./favicon.svg" alt="" width="32" height="32" />
          <h1>${APP_NAME}</h1>
        </div>
        <p class="lede">${APP_SUBTITLE}</p>
      </div>
      <div class="top-actions">
        <button class="ghost" data-act="info" id="info-model">Info Model</button>
        <label class="mode-switch">Mode
          <select id="mode">
            <option value="workshop" ${view.session.mode === "workshop" ? "selected" : ""}>Mode Kelas (Workshop)</option>
            <option value="lanjutan" ${view.session.mode === "lanjutan" ? "selected" : ""}>Mode Eksperimen (Lanjutan)</option>
          </select>
        </label>
        <button class="ghost" data-act="reset" id="reset">Mulai ulang</button>
      </div>
    </header>
    <section class="pathways" aria-label="Jalur latihan">
      ${PATHWAYS.map(
        (p) => `<button class="path ${view.pathway === p.id ? "on" : ""}" data-path="${p.id}">
          <strong>${p.title}</strong><span>${p.blurb}</span>
        </button>`,
      ).join("")}
    </section>
    <nav class="stepper" aria-label="Empat fase">
      ${PHASES.map((p) => {
        const done = phaseDone(view, p.id);
        return `<button data-phase="${p.id}" aria-current="${view.phase === p.id ? "true" : "false"}">
          <span class="step-no">${done ? "✓" : p.id}</span>
          <span>${p.title}</span>
        </button>`;
      }).join("")}
    </nav>`;
}

function infoModal(): string {
  const ahsp = Object.values(AHSP)
    .map((item) => {
      const key = (Object.keys(AHSP) as (keyof typeof AHSP)[]).find((k) => AHSP[k].kode === item.kode)!;
      const crew = crewOf(key);
      const unit = item.satuan === "m2" ? "m²" : item.satuan === "m3" ? "m³" : item.satuan;
      return `<tr><td>${escapeHtml(item.nama)}</td><td>${escapeHtml(unit)}</td><td>${formatNumber(crew.heads, 2)}</td><td>${formatNumber(crew.output, 2)} ${unit}/regu/hari</td></tr>`;
    })
    .join("");
  return `<div class="modal" role="dialog" aria-labelledby="info-title">
    <div class="modal-card">
      <div class="modal-head">
        <h2 id="info-title">Info Model</h2>
        <button class="ghost" data-act="info">Tutup</button>
      </div>
      <p>Takt Sim adalah model ajar takt planning dan takt control. Angka yang dihasilkan membantu memahami aliran kerja, bukan spesifikasi lapangan.</p>
      <p>Zona adalah stasiun kerja. Wagon atau paket kerja adalah gerbong regu yang berpindah dari zona ke zona. Takt adalah ketukan waktu yang sama agar semua gerbong maju bersama.</p>
      <p>Kuantitas dihitung dari denah contoh rusun tiga lantai. Koefisien tenaga kerja mengikuti AHSP 2026 SE DJBK 47/SE/Dk/2026 Lampiran VI. Satu HOK memakai 7 jam efektif.</p>
      <p>Ruang kerja minimum 2,0 m² per orang, pengerasan beton 7 hari, dan batas pemanfaatan adalah asumsi latihan yang dapat diubah. Pengecoran tetap menjadi gerbong sendiri, diikuti pengerasan tanpa regu.</p>
      <p>Mode Kelas memakai empat gangguan tetap agar sesi tidak macet. Sel terdampak paling lama diselesaikan pada takt kedua. Mode Eksperimen membuka peluang gangguan, dadu kapasitas, dan replikasi.</p>
      <p>Pengungkit kendali tidak memakai lembur. Bila lantai berikutnya mulai sebelum pengerasan lantai di bawahnya selesai, di lapangan diperlukan reshoring atau persetujuan perencana struktur.</p>
      <div class="table-wrap"><table><thead><tr><th>Kegiatan AHSP</th><th>Satuan</th><th>Orang per regu</th><th>Keluaran per regu</th></tr></thead><tbody>${ahsp}</tbody></table></div>
    </div>
  </div>`;
}

function phase1(view: View): string {
  const { session } = view;
  const macro = evaluateMacro(session.params, true);
  const q = computeQuantities(session.params.geometry);
  const rows = CYCLES.flatMap((cyc) =>
    ZONES.map((z) => {
      const cell = q[cellKey(cyc, z)]!;
      const bal = zoneBalance(session.params, cyc).find((r) => r.zone === z)!;
      return `<tr><td>${FLOOR_LABEL[cyc]}</td><td>${ZONE_LABEL[z]}</td><td>${formatNumber(cell.luas_zona, 1)}</td><td>${formatNumber(cell.kolom_m3 + cell.balok_m3 + cell.pelat_m3 + cell.tangga_m3, 3)}</td><td>${formatNumber(bal.wd, 1)}</td></tr>`;
    }),
  ).join("");
  return `
    <section class="panel">
      <p class="intro">Rusun 3 Lantai (5 zona per lantai = 15 zona struktur)</p>
      <div class="chips">
        <span>Zona = Stasiun</span>
        <span>Wagon = Gerbong Regu</span>
        <span>Takt = Ketukan Maju Bersama</span>
      </div>
      <div class="split">
        <div>
          <h2>Garis waktu makro</h2>
          <p class="hint">Struktur dikerjakan sebagai kereta takt. Penyelesaian dan MEP hanya ditampilkan sebagai angka pembanding.</p>
          ${macroTimeline(macro, session.params)}
          <div class="form-grid">
            <label>Serah terima
              <select data-param="handover">
                <option value="parsial" ${session.params.handover === "parsial" ? "selected" : ""}>Parsial per zona</option>
                <option value="penuh" ${session.params.handover === "penuh" ? "selected" : ""}>Penuh setelah struktur selesai</option>
              </select>
            </label>
            <label>Jeda serah terima, hari
              <input data-param="g" type="number" min="0" step="1" value="${session.params.g}" />
            </label>
            <label>Tenggat pemilik, hari kerja
              <input data-param="d_total" type="number" min="1" step="1" value="${session.params.d_total ?? ""}" placeholder="Kosongkan bila tidak ada" />
            </label>
            <label>Awal penyelesaian, hari
              <input data-param="s2_start" type="number" min="0" value="${session.params.s2_start}" />
            </label>
          </div>
          <p>Durasi bangunan ${macro.building} hari. Awal minimum penyelesaian hari ${formatNumber(macro.handoverMinStart, 1)}.</p>
          <button class="secondary" data-act="use-handover">Pakai awal minimum serah terima</button>
          <details class="advanced" ${view.advancedOpen ? "open" : ""}>
            <summary data-act="toggle-advanced">Pengaturan lanjutan penyelesaian &amp; MEP</summary>
            <div class="form-grid">
              <label>Jumlah paket penyelesaian
                <input data-param="s2_W" type="number" min="1" value="${session.params.s2_W}" />
              </label>
              <label>Jumlah zona penyelesaian
                <input data-param="s2_Z" type="number" min="1" value="${session.params.s2_Z}" />
              </label>
              <label>Durasi takt penyelesaian, hari
                <input data-param="s2_T" type="number" min="1" value="${session.params.s2_T}" />
              </label>
            </div>
          </details>
        </div>
        <div>
          <h2>Peta zona tiga lantai</h2>
          <p class="hint">Hijau berarti beban kerja seimbang. Kuning atau merah berarti zona lebih ringan atau lebih berat dari rata-rata lantai.</p>
          <p class="hint">${FLOOR3_ZONE_NOTE}</p>
          ${zoneMapBalance(allBalance(session))}
          <details ${view.qtyOpen ? "open" : ""}>
            <summary data-act="toggle-qty">Tabel kuantitas dan HOK per zona</summary>
            <div class="table-wrap"><table><thead><tr><th>Lantai</th><th>Zona</th><th>Luas m²</th><th>Beton m³</th><th>HOK</th></tr></thead><tbody>${rows}</tbody></table></div>
          </details>
        </div>
      </div>
      <div class="cta-row"><button data-act="goto-2">Lanjut merancang kereta takt</button></div>
    </section>`;
}

function wagonImpact(id: WagonConfigId): string {
  if (id === "K4") return "4 gerbong · aliran lebih terbagi";
  if (id === "K3") return "3 gerbong · bekisting digabung";
  return "2 gerbong · paket paling gemuk";
}

function wagonPills(session: Session): string {
  const plan = buildPlan(session.params, session.commitments);
  return WAGON_PRESETS.map((preset) => {
    const wagons = CONFIGS[preset.id].wagons;
    const on = session.params.wagonConfig === preset.id;
    if (!on) {
      return `<button class="preset compact" data-config="${preset.id}">
        <strong>${preset.title}</strong>
        <span>${wagonImpact(preset.id)}</span>
      </button>`;
    }
    return `<button class="preset on" data-config="${preset.id}">
      <strong>${preset.title}</strong>
      ${wagons
        .map((w) => {
          const crews = plan.crews[w.id] ?? 1;
          return `<span class="pill" style="background:${WAGON_COLOR[w.id]}">${escapeHtml(w.name)} · ${crews} regu<br><small>${escapeHtml(activityList(w.items))}</small></span>`;
        })
        .join("")}
    </button>`;
  }).join("");
}

function inspector(view: View): string {
  if (!view.selectedId) return "";
  const plan = buildPlan(view.session.params, view.session.commitments);
  const planCell = plan.cells.find((c) => c.id === view.selectedId);
  const simCell = view.session.sim?.cells.find((c) => c.id === view.selectedId);
  const cell = planCell ?? simCell;
  if (!cell) return "";
  const area = view.session.params.geometry.bay_x * (view.session.params.geometry.span_AB + view.session.params.geometry.span_BC);
  const people = (simCell?.n ?? planCell?.n ?? 0) * (simCell?.heads ?? planCell?.heads ?? 0);
  const space = people > 0 ? area / people : area;
  const start = simCell?.actualStart ?? planCell?.taktStart ?? simCell?.plannedStart ?? 0;
  return `<aside class="inspector">
    <h3>Detail sel</h3>
    <p><strong>${escapeHtml(cell.wagonName)}</strong></p>
    <p>${floorZoneLabel(cell.cycle, cell.zone)}</p>
    <p>Takt mulai ${start + 1}${simCell && simCell.actualStart !== null && simCell.actualStart !== simCell.plannedStart ? ` · rencana ${simCell.plannedStart + 1}` : ""}</p>
    <p>Regu ${simCell?.n ?? planCell?.n ?? 0} · orang ${formatNumber(people, 1)}</p>
    <p>Pemanfaatan ${planCell ? formatNumber(planCell.utilization * 100, 1) : "–"} persen</p>
    <p>Ruang per orang ${formatNumber(space, 1)} m²</p>
    <p>${cell.technical ? "Pengerasan 7 hari tanpa regu. Zona belum boleh dibebani penuh sebelum beton mengeras." : escapeHtml(wagonActivities(view.session.params.wagonConfig, cell.wagonId))}</p>
  </aside>`;
}

function phase2(view: View): string {
  const { session } = view;
  const plan = buildPlan(session.params, session.commitments);
  const hasSelectedCell = Boolean(view.selectedId && plan.cells.some((cell) => cell.id === view.selectedId));
  const crowd = crowding(session);
  const shortest = minTakt(session.params);
  const curing = curingConflict(session);
  const legend = trainLegendItems(session.params.wagonConfig)
    .map(
      (w) =>
        `<button class="legend ${view.focusWagon === w.id ? "on" : ""}" data-focus="${w.id}" style="--c:${WAGON_COLOR[w.id]}"><i></i>${escapeHtml(w.name)}</button>`,
    )
    .join("");
  const factors = CONFIGS[session.params.wagonConfig].wagons
    .map((w) => {
      const c = session.commitments[w.id];
      const crew = crewOf(w.items[0]?.startsWith("cor") ? "cor" : w.items[0]?.startsWith("besi") ? "besi_kolbal" : "bekisting");
      return `<label>${escapeHtml(w.name)}
        <input data-commit="${w.id}" type="number" min="0.4" max="1.8" step="0.05" value="${c?.outputFactor ?? 1}" />
        <small>AHSP ${formatNumber(crew.output, 2)} ${ahspUnitLabel(w.items)}</small>
      </label>`;
    })
    .join("");
  const alts = session.alternatives
    .map((a) => {
      const maxD = Math.max(...session.alternatives.map((x) => x.summary.D), 1);
      return `<article class="alt ${a.id === session.selectedAlternativeId ? "on" : ""}">
        <h3>${escapeHtml(a.name)}</h3>
        <p>${a.T} hari · ${wagonTitle(a.wagonConfig)}</p>
        <div class="bar"><i style="width:${(a.summary.D / maxD) * 100}%"></i></div>
        <p>Durasi ${a.summary.D} hari</p>
        <p>Puncak pekerja ${formatNumber(a.summary.peak, 1)}</p>
        <p>Total ${formatNumber(a.summary.hokTotal, 1)} HOK</p>
        <p>Pemanfaatan ${formatNumber(a.summary.utilization * 100, 1)} persen</p>
        <button class="secondary" data-pick="${a.id}">Pilih Rencana Ini</button>
      </article>`;
    })
    .join("");
  return `
    <section class="panel">
      ${workshopNotice(session)}
      <div class="controls">
        <div>
          <h2>Paket kerja</h2>
          <div class="presets">${wagonPills(session)}</div>
        </div>
        <div class="form-grid tight">
          <label>Durasi Takt
            <div class="takt-picks">${[1, 2, 3, 4, 5, 6, 7, 8]
              .map((t) => `<button class="${session.params.T === t ? "on" : ""}" data-takt="${t}">${t} hari</button>`)
              .join("")}</div>
          </label>
          <label>Ruang Kerja Minimum, m²/orang
            <input data-param="s_min" type="number" min="0.8" step="0.1" value="${session.params.s_min}" />
            <div class="gauge ${crowd.tone}"><i style="width:${Math.min(100, crowd.ratio * 100)}%"></i></div>
            <small>${crowd.label}: puncak ${formatNumber(crowd.peak, 1)} orang, batas zona ${crowd.maxPeople} orang.</small>
          </label>
          <label>Faktor Produktivitas Tim
            <small>1,0 = standar AHSP · &gt;1 lebih cepat · &lt;1 lebih lambat</small>
            ${factors}
          </label>
          <label>Buffer Waktu, takt
            <input data-param="buffer_takt" type="number" min="0" step="1" value="${session.params.buffer_takt}" />
          </label>
        </div>
      </div>
      <p class="hint">Takt layak terkecil pada pengaturan ini: ${shortest === null ? "tidak ada sampai 40 hari" : `${shortest} hari`}. ${plan.feasible ? "Rencana saat ini muat di dalam takt." : "Perpanjang takt atau longgarkan ruang kerja agar rencana muat."}</p>
      ${
        curing
          ? `<div class="banner warn">
              <strong>Peringatan pengerasan 7 hari.</strong>
              Lantai berikutnya mulai sebelum beton lantai di bawahnya selesai mengeras. Di lapangan, langkah ini mensyaratkan reshoring atau persetujuan perencana struktur.
              <label class="check"><input type="checkbox" data-act="accept-curing" ${session.sequenceNote.trim().length >= 8 ? "checked" : ""} /> Saya menerima urutan latihan ini dan mencatat syarat teknisnya.</label>
            </div>`
          : `<div class="banner ok">Pengerasan 7 hari selesai sebelum lantai berikutnya mulai.</div>`
      }
      <div class="legend-row">${legend}</div>
      <div class="workbench ${hasSelectedCell ? "has-inspector" : ""}">
        <div class="train-wrap">
          ${trainPlan(plan, view.focusWagon, view.selectedId)}
          <h2 class="hist-title">Pekerja per takt</h2>
          ${alignedHistogram(plan.profile, plan.peak)}
        </div>
        ${inspector(view)}
      </div>
      <div class="cta-row">
        <button data-act="save-alt">Simpan Alternatif</button>
        <button data-act="lock-start">Kunci Rencana &amp; Mulai Simulasi</button>
      </div>
      ${session.alternativeSaveNotice ? `<p class="save-notice" role="status">${escapeHtml(session.alternativeSaveNotice)}</p>` : ""}
      <div class="alts">${alts || `<p class="hint">Belum ada alternatif. Simpan rancangan saat ini untuk dibandingkan.</p>`}</div>
      ${alternativeRationale(session)}
      ${predictionPanel(session)}
    </section>`;
}

function liveOnTime(session: Session): { ratio: number; finished: number; total: number } {
  const cells = session.sim?.cells.filter((c) => !c.technical) ?? [];
  const finished = cells.filter((c) => c.actualFinish !== null);
  if (finished.length === 0) return { ratio: 0, finished: 0, total: cells.length };
  const ok = finished.filter((c) => c.actualStart === c.plannedStart && c.actualFinish === c.plannedStart + c.plannedSpan).length;
  return { ratio: ok / finished.length, finished: finished.length, total: cells.length };
}

function kpiStrip(session: Session): string {
  const report = buildReport(session);
  const m = report.metrics;
  if (!m) return "";
  const deviation = session.sim ? liveDeviationDays(session.sim, session.params) : 0;
  const onTime = liveOnTime(session);
  const cards = [
    ["Deviasi Jadwal", `${formatNumber(deviation, 1)} hari`, "Terhadap rencana awal · 0 hari = sesuai jadwal"],
    ["Takt Tepat Waktu", `${formatNumber(onTime.ratio * 100, 1)}%`, `Dari ${onTime.finished} sel ber-regu yang sudah selesai`],
    ["Zona Aktif", formatNumber(m.wip, 0), "Zona yang sedang dikerjakan"],
    ["Total HOK", formatNumber(m.hokUsed, 1), "Hari orang kerja terpakai"],
    ["HOK Tunggu Dihemat", formatNumber(m.hokWaitingSaved, 1), "Dari menahan gerbong hilir"],
  ];
  return `<div class="kpis">${cards
    .map(([k, v, hint]) => `<article title="${hint}"><span>${k}</span><strong>${v}</strong><small>${hint}</small></article>`)
    .join("")}</div>`;
}

function actionCards(session: Session): string {
  const sim = session.sim;
  const cell = sim?.cells.find((c) => c.id === sim.triggerCellId);
  if (!sim || !cell) return "";
  const dist = sim.disturbances.find((d) => d.cellId === cell.id);
  const remaining = bufferRemainingOf(sim, session.params);
  const cards = ACTION_CODES.map((code) => {
    const copy = ACTION_COPY[code];
    const preview = previewAction(session, code, cell.id);
    return `<button class="action-card ${preview.disabled ? "blocked" : ""}" data-action="${code}" ${preview.disabled ? "disabled" : ""}>
      <strong>${copy.title}</strong>
      <span>${copy.summary}</span>
      <small>Jeda ${preview.delayTakt} takt · perkiraan ${formatNumber(preview.costHok, 1)} HOK</small>
      <small class="badge">${escapeHtml(preview.badge)}</small>
      ${preview.note && preview.note !== copy.summary ? `<small>${escapeHtml(preview.note)}</small>` : ""}
    </button>`;
  }).join("");
  return `<section class="roadblock" id="roadblock">
    <h2>Hambatan lapangan</h2>
    <p class="pause-why">Simulasi dijeda. Pilih satu kartu pemulihan agar kereta dapat maju lagi.</p>
    <p>${escapeHtml(cell.wagonName)} di ${floorZoneLabel(cell.cycle, cell.zone)} terlambat satu takt.</p>
    <p>${dist ? escapeHtml(plainText(dist.detail)) : "Keterlambatan ini merambat dari sel sebelumnya."}</p>
    <div class="action-grid">${cards}</div>
  </section>`;
}

function experimentControls(view: View, compact = false): string {
  const { session } = view;
  if (session.mode !== "lanjutan") {
    return compact ? "" : `<p class="hint">${modeLabel(session.mode)} memakai gangguan tetap agar kelas mudah diikuti.</p>`;
  }
  return `<details class="experiment" ${view.experimentOpen ? "open" : ""}>
    <summary data-act="toggle-exp">Mode Eksperimen · peluang gangguan dan ulangan</summary>
    <div class="drawer">
      <p class="hint">Atur parameter ini sebelum memutar simulasi. Perubahan berlaku pada mulai atau ulangi berikutnya.</p>
      <label>Peluang regu absen <input data-param="p_g1" type="number" min="0" max="1" step="0.05" value="${session.params.p_g1}" /></label>
      <label>Peluang material terlambat <input data-param="p_g2" type="number" min="0" max="1" step="0.05" value="${session.params.p_g2}" /></label>
      <label>Peluang perubahan desain <input data-param="p_g3" type="number" min="0" max="1" step="0.05" value="${session.params.p_g3}" /></label>
      <label>Peluang pekerjaan ulang <input data-param="p_g4" type="number" min="0" max="1" step="0.05" value="${session.params.p_g4}" /></label>
      <label>Dadu kapasitas <select data-param="use_dice"><option value="1" ${session.params.use_dice ? "selected" : ""}>Aktif</option><option value="0" ${session.params.use_dice ? "selected" : ""}>Tidak aktif</option></select></label>
      <label>Zona independen <select data-param="zones_independent"><option value="0" ${session.params.zones_independent ? "" : "selected"}>Tidak</option><option value="1" ${session.params.zones_independent ? "selected" : ""}>Ya</option></select></label>
      <label>Benih undian <input data-param="seed" type="number" step="1" value="${session.params.seed}" /></label>
    </div>
  </details>`;
}

function liveSim(view: View): SimState | null {
  return view.session.sim;
}

function phase3(view: View): string {
  const sim = liveSim(view);
  if (!sim) {
    return `<section class="panel">
      ${workshopNotice(view.session)}
      ${experimentControls(view)}
      ${predictionPanel(view.session)}
      <p>Kunci rencana di Fase 2 untuk membuka papan kendali.</p>
      <button data-act="goto-2">Kembali merancang kereta</button>
    </section>`;
  }
  const takt = view.viewTakt ?? sim.takt;
  const crowd = crowding(view.session);
  const remaining = bufferRemainingOf(sim, view.session.params);
  return `
    <section class="panel">
      ${workshopNotice(view.session)}
      ${kpiStrip(view.session)}
      ${experimentControls(view, true)}
      ${sim.takt === 0 ? predictionPanel(view.session) : ""}
      <p class="buffer-quota">Sisa buffer: ${remaining} dari ${view.session.params.buffer_takt} takt</p>
      <div class="playbar">
        <button data-act="step" ${sim.paused || sim.finished ? "disabled" : ""}>+1 Takt</button>
        <button data-act="play" ${sim.paused ? "disabled" : ""}>${view.playing ? "Jeda" : "Putar"}</button>
        <button class="secondary" data-act="replay">Ulangi</button>
        <label class="scrub">Linimasa
          <input data-act="scrub" type="range" min="0" max="${sim.takt}" value="${takt}" />
          <span>Takt ${takt} dari ${sim.takt}</span>
        </label>
        <button class="ghost" data-act="auto-cascade">${view.session.autoCascade ? "Hentikan lanjut otomatis efek rambat" : "Lanjutkan efek rambat otomatis"}</button>
        ${view.session.controlReplay ? `<button class="secondary" data-act="replay-disturbance">Ulang dari kondisi gangguan untuk coba tindakan lain</button>` : ""}
      </div>
      ${sim.paused ? actionCards(view.session) : ""}
      ${controlFeedback(view.session)}
      ${priorControlAttempts(view.session)}
      <div class="twin">
        <div>
          <h2>Peta zona hidup</h2>
          ${zoneMapLive(sim, takt, crowd.tone === "padat")}
        </div>
        <div>
          <h2>Kereta takt 15 zona</h2>
          <div class="legend-row">${trainLegendItems(view.session.params.wagonConfig)
            .map((w) => `<button class="legend ${view.focusWagon === w.id ? "on" : ""}" data-focus="${w.id}" style="--c:${WAGON_COLOR[w.id]}"><i></i>${escapeHtml(w.name)}</button>`)
            .join("")}</div>
          <div class="train-wrap">${trainLive(sim, takt, view.focusWagon, view.selectedId)}</div>
        </div>
      </div>
      ${inspector(view)}
      ${sim.finished ? `<div class="cta-row"><button data-act="goto-4">Lihat evaluasi dan laporan</button></div>` : ""}
    </section>`;
}

function reflectionTakeaways(session: Session): string[] {
  const sim = session.sim;
  if (!sim?.finished) return [];
  const used = sim.actions.filter((a) => a.code === "TK3").length;
  const saved = sim.hokWaitingSaved;
  const plan = buildPlan(session.params, session.commitments);
  const alt =
    session.alternatives.find((candidate) => candidate.id === session.selectedAlternativeId) ??
    session.alternatives[0];
  const bufferLine =
    session.params.buffer_takt <= 0
      ? "Rencana tidak menyediakan buffer waktu, sehingga keterlambatan harus diserap pengungkit lain atau diterima."
      : used > 0
        ? `Buffer waktu terpakai ${used} kali dari kuota ${session.params.buffer_takt} takt. Cadangan itu menahan rambatan ke gerbong hilir.`
        : `Buffer waktu ${session.params.buffer_takt} takt disiapkan, tetapi tidak terpakai pada sesi ini.`;
  const holdLine =
    saved > 0
      ? `Menahan gerbong hilir menghemat ${formatNumber(saved, 1)} HOK menunggu.`
      : "Tidak ada HOK menunggu yang dihemat karena gerbong hilir tidak ditahan.";
  const altLine = alt
    ? `Dibanding alternatif tersimpan (${alt.summary.D} hari, puncak ${formatNumber(alt.summary.peak, 1)}), rencana terkunci berdurasi ${plan.D} hari dengan puncak ${formatNumber(plan.peak, 1)}.`
    : `Belum ada alternatif Fase 2 yang disimpan. Rencana terkunci berdurasi ${plan.D} hari dengan puncak ${formatNumber(plan.peak, 1)} pekerja.`;
  return [bufferLine, holdLine, altLine];
}

function deltaLabel(actual: number, planned: number, digits = 1): string {
  const d = actual - planned;
  const sign = d > 0 ? "+" : "";
  return `${sign}${formatNumber(d, digits)}`;
}

function finishedMetrics(session: Session) {
  if (!session.sim?.finished) return null;
  return buildReport(session).metrics;
}

function phase4(view: View): string {
  const { session } = view;
  const plan = buildPlan(session.params, session.commitments);
  const report = reportForExport(session);
  const m = finishedMetrics(session);
  const finished = Boolean(session.sim?.finished);
  const log = session.sim?.log ?? [];
  const crewed = session.sim?.cells.filter((c) => !c.technical) ?? [];
  const onTimeHint = `Penyebut Takt Tepat Waktu adalah seluruh ${crewed.length || plan.cells.filter((c) => !c.technical).length} sel ber-regu pada rencana, termasuk yang belum selesai.`;
  const prediction = report.prediction;
  return `
    <section class="panel">
      ${workshopNotice(session)}
      ${
        session.sim && !finished
          ? `<div class="banner warn"><strong>Simulasi belum selesai (berhenti di Takt ${session.sim.takt}).</strong> Hari selesai dan deviasi akhir ditahan sampai kereta selesai, agar angka tidak menyesatkan.</div>`
          : ""
      }
      ${
        !session.sim
          ? `<div class="banner warn">Jalankan simulasi lebih dahulu agar laporan punya angka aktual.</div>`
          : ""
      }
      <div class="table-wrap">
        <table class="compare">
          <thead><tr><th>Ukuran</th><th>Rencana</th><th>Aktual</th><th>Selisih</th></tr></thead>
          <tbody>
            <tr><td>Durasi / hari selesai</td><td>${plan.D} hari</td><td>${finished && m ? `${formatNumber(m.finishDay, 0)} hari` : "–"}</td><td>${finished && m ? `${deltaLabel(m.finishDay, plan.D, 0)} hari` : "–"}</td></tr>
            <tr><td>Deviasi akhir</td><td>0 hari</td><td>${finished && m ? `${formatNumber(m.deviationDays, 1)} hari` : "–"}</td><td>${finished && m ? `${deltaLabel(m.deviationDays, 0, 1)} hari` : "–"}</td></tr>
            <tr><td>Puncak pekerja</td><td>${formatNumber(plan.peak, 1)}</td><td>${finished && m?.peakWorkers !== null && m?.peakWorkers !== undefined ? formatNumber(m.peakWorkers, 1) : "–"}</td><td>${finished && m?.peakWorkers !== null && m?.peakWorkers !== undefined ? deltaLabel(m.peakWorkers, plan.peak, 1) : "–"}</td></tr>
            <tr><td>Total HOK</td><td>${formatNumber(plan.hokTotal, 1)}</td><td>${finished && m ? formatNumber(m.hokUsed, 1) : "–"}</td><td>${finished && m ? deltaLabel(m.hokUsed, plan.hokTotal, 1) : "–"}</td></tr>
            <tr><td>HOK menunggu dihemat</td><td>0,0</td><td>${finished && m ? formatNumber(m.hokWaitingSaved, 1) : "–"}</td><td>${finished && m ? `+${formatNumber(m.hokWaitingSaved, 1)}` : "–"}</td></tr>
            <tr><td>Takt tepat waktu</td><td>100%</td><td>${finished && m ? `${formatNumber(m.onTimeRatio * 100, 1)}%` : "–"}</td><td>${finished && m ? `${deltaLabel(m.onTimeRatio * 100, 100, 1)} poin` : "–"}</td></tr>
            <tr><td>Penyebut tepat waktu</td><td colspan="3">${onTimeHint}</td></tr>
            <tr><td>Pemanfaatan rencana</td><td>${formatNumber(plan.utilization * 100, 1)}%</td><td colspan="2">Pemanfaatan dihitung dari durasi gerbong terhadap takt.</td></tr>
          </tbody>
        </table>
      </div>
      <section class="learning-debrief">
        <h2>Prediksi vs Aktual</h2>
        <div class="table-wrap"><table class="compare">
          <thead><tr><th>Hal yang diprediksi</th><th>Prediksi</th><th>Aktual</th></tr></thead>
          <tbody>
            <tr><td>Gerbong pembatas aliran</td><td>${escapeHtml(prediction.bottleneckWagon ?? "Belum diisi")}</td><td>${escapeHtml(finished ? prediction.actualBottleneckWagon ?? "Tidak ada keterlambatan" : "Belum tersedia")}</td></tr>
            <tr><td>Gangguan merambat</td><td>${escapeHtml(prediction.cascade || "Belum diisi")}</td><td>${finished ? prediction.actualCascade ? "Ya" : "Tidak" : "Belum tersedia"}</td></tr>
          </tbody>
        </table></div>
        <p><strong>Alasan alternatif:</strong> ${escapeHtml(report.alternative.reasons.join(", ") || "Tidak dicatat")}${report.alternative.note ? ` · ${escapeHtml(report.alternative.note)}` : ""}</p>
      </section>
      ${
        report.controlAttempts.length
          ? `<section class="learning-debrief">
              <h2>Dampak tindakan kendali</h2>
              <div class="table-wrap"><table class="compare">
                <thead><tr><th>Tindakan / sel</th><th>Efek aliran</th><th>Sumber daya / pekerja</th></tr></thead>
                <tbody>${report.controlAttempts.map((attempt) => `<tr><td>${escapeHtml(ACTION_COPY[attempt.action].title)} · ${escapeHtml(attempt.cellLabel)}</td><td>${escapeHtml(attempt.flowEffect)}</td><td>${escapeHtml(attempt.resourceEffect)}</td></tr>`).join("")}</tbody>
              </table></div>
            </section>`
          : ""
      }
      ${
        finished
          ? `<h2>Catatan refleksi</h2><ol class="takeaways">${reflectionTakeaways(session).map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ol>`
          : ""
      }
      <label class="reflection-field">Catatan refleksi (opsional)
        <textarea data-reflection-note rows="2" maxlength="300" placeholder="Apa yang akan Anda pertahankan atau ubah pada rencana/kendali berikutnya?">${escapeHtml(session.reflectionNote)}</textarea>
      </label>
      <h2>Catatan kejadian</h2>
      <ol class="log">${log.slice(-24).map((line) => `<li>${escapeHtml(plainText(line))}</li>`).join("") || "<li>Belum ada kejadian.</li>"}</ol>
      <h2>Ekspor</h2>
      <div class="cta-row">
        <button data-act="copy-text">Salin Teks</button>
        <button class="secondary" data-act="download-text">Unduh Teks</button>
        <button class="secondary" data-act="download-csv">Unduh CSV</button>
      </div>
      <pre id="export-text">${escapeHtml(reportText(report))}</pre>
      ${
        session.mode === "lanjutan"
          ? `<h2>Ringkasan replikasi Monte Carlo</h2>
            <label>Jumlah ulangan <input data-param="replications" type="number" min="1" value="${session.params.replications}" /></label>
            <button data-act="replicate">Jalankan replikasi</button>
            ${
              view.replication
                ? `${rangeBar(view.replication.min, view.replication.mean, view.replication.max)}<p>Rata-rata ${formatNumber(view.replication.mean, 1)} hari. Simpangan ${formatNumber(view.replication.stdev, 2)}.</p>`
                : `<p class="hint">Jalankan ulangan untuk melihat rentang hari selesai.</p>`
            }`
          : `<p class="hint">${modeLabel(session.mode)} memakai gangguan tetap agar kelas mudah diikuti.</p>`
      }
    </section>`;
}

function usageStatsLabel(stats: UsageStats): string {
  const formatCount = (count: number | null) => count === null ? "—" : count.toLocaleString("id-ID");
  return `Pengunjung: ${formatCount(stats.visits)} · Simulasi dijalankan: ${formatCount(stats.simulations)}`;
}

function render(root: HTMLElement, view: View, stats: UsageStats): void {
  const body = view.phase === 1 ? phase1(view) : view.phase === 2 ? phase2(view) : view.phase === 3 ? phase3(view) : phase4(view);
  const steps = nextSteps(view);
  root.innerHTML = `
    ${header(view)}
    <main>
      ${steps.map((s) => `<p class="need">${escapeHtml(s)}</p>`).join("")}
      ${body}
    </main>
    <footer>
      <p>${APP_NAME} · ${APP_SUBTITLE}.</p>
      <p class="usage-stats" data-usage-stats aria-live="polite">${usageStatsLabel(stats)}</p>
    </footer>
    ${view.infoOpen ? infoModal() : ""}`;
}

function readNumber(input: HTMLInputElement): number | null {
  if (input.value.trim() === "") return null;
  const n = Number(input.value);
  return Number.isFinite(n) ? n : null;
}

function resetPlan(session: Session): Session {
  return {
    ...session,
    sim: null,
    baselineLocked: false,
    alternativeSaveNotice: "",
    predictedBottleneckWagonId: "",
    predictedCascade: "",
    controlReplay: null,
    controlFeedback: null,
    controlAttempts: [],
  };
}

const EXPERIMENT_KEYS = new Set(["p_g1", "p_g2", "p_g3", "p_g4", "use_dice", "zones_independent", "seed", "replications"]);

export function mountApp(root: HTMLElement | null): void {
  if (!root) return;
  let view = loadView();
  let usageStats: UsageStats = { visits: null, simulations: null };
  let simulationHitRevision = 0;
  let hasSimulationHitValue = false;
  let timer: number | null = null;
  const snapshots: SimState[] = view.session.sim ? [view.session.sim] : [];

  const stopPlay = () => {
    if (timer !== null) {
      window.clearInterval(timer);
      timer = null;
    }
    view.playing = false;
  };

  const paint = () => {
    saveView(view);
    render(root, view, usageStats);
    if (view.phase === 3 && view.session.sim?.paused) {
      document.getElementById("roadblock")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  const remember = () => {
    if (view.session.sim) snapshots.push(structuredClone(view.session.sim));
  };

  const recordSimulationStart = () => {
    const hitRevision = ++simulationHitRevision;
    void incrementSimulationCount().then((count) => {
      if (count === null || hitRevision !== simulationHitRevision) return;
      hasSimulationHitValue = true;
      usageStats = { ...usageStats, simulations: count };
      const statsLine = root.querySelector<HTMLElement>("[data-usage-stats]");
      if (statsLine) statsLine.textContent = usageStatsLabel(usageStats);
    });
  };

  const switchPathway = (pathway: Pathway) => {
    stopPlay();
    view.pathway = pathway;
    view.session = createV2Session(view.session.mode, scenarioOf(view.pathway));
    view.phase = phaseFromSession(view.session, view.pathway);
    view.viewTakt = view.session.sim?.takt ?? null;
    view.replication = null;
    snapshots.length = 0;
    if (view.session.sim) snapshots.push(view.session.sim);
    if (pathway === "gangguan" && view.session.sim) recordSimulationStart();
    paint();
  };

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const phaseBtn = target.closest<HTMLButtonElement>("[data-phase]");
    if (phaseBtn) {
      view.phase = Number(phaseBtn.dataset.phase) as Phase;
      paint();
      return;
    }
    const pathBtn = target.closest<HTMLButtonElement>("[data-path]");
    if (pathBtn?.dataset.path) {
      const next = pathBtn.dataset.path as Pathway;
      if (next === view.pathway) return;
      if (sessionDirty(view)) {
        const ok = window.confirm("Mengganti jalur latihan akan mengatur ulang parameter dan simulasi sesi ini. Lanjutkan?");
        if (!ok) return;
      }
      switchPathway(next);
      return;
    }
    const inspect = target.closest<HTMLButtonElement>("[data-inspect]");
    if (inspect?.dataset.inspect) {
      view.selectedId = inspect.dataset.inspect;
      paint();
      return;
    }
    const focus = target.closest<HTMLButtonElement>("[data-focus]");
    if (focus?.dataset.focus) {
      view.focusWagon = view.focusWagon === focus.dataset.focus ? null : focus.dataset.focus;
      paint();
      return;
    }
    const config = target.closest<HTMLButtonElement>("[data-config]");
    if (config?.dataset.config) {
      const wagonConfig = config.dataset.config as WagonConfigId;
      const commitments: Session["commitments"] = {};
      for (const wagon of CONFIGS[wagonConfig].wagons) {
        commitments[wagon.id] = { wagonId: wagon.id, heads: 0, outputFactor: 1, source: "AHSP", acceptedAhsp: true };
      }
      view.session = resetPlan({
        ...view.session,
        params: { ...view.session.params, wagonConfig },
        commitments,
        predictedBottleneckWagonId: "",
      });
      paint();
      return;
    }
    const taktBtn = target.closest<HTMLButtonElement>("[data-takt]");
    if (taktBtn?.dataset.takt) {
      view.session = resetPlan({ ...view.session, params: { ...view.session.params, T: Number(taktBtn.dataset.takt) } });
      paint();
      return;
    }
    const pick = target.closest<HTMLButtonElement>("[data-pick]");
    if (pick?.dataset.pick) {
      const alt = view.session.alternatives.find((a) => a.id === pick.dataset.pick);
      if (alt) {
        const commitments = Object.fromEntries(
          CONFIGS[alt.wagonConfig].wagons.map((wagon) => {
            const current = view.session.commitments[wagon.id];
            return [
              wagon.id,
              {
                wagonId: wagon.id,
                heads: current?.heads ?? 0,
                outputFactor: alt.outputFactors?.[wagon.id] ?? current?.outputFactor ?? 1,
                source: current?.source ?? "AHSP",
                acceptedAhsp: current?.acceptedAhsp ?? true,
              },
            ];
          }),
        );
        view.session = resetPlan({
          ...view.session,
          selectedAlternativeId: alt.id,
          alternativeReasonTags: [],
          alternativeNote: "",
          commitments,
          params: { ...view.session.params, T: alt.T, wagonConfig: alt.wagonConfig, s_min: alt.s_min, buffer_takt: alt.buffer_takt },
        });
      }
      paint();
      return;
    }
    const action = target.closest<HTMLButtonElement>("[data-action]");
    if (action?.dataset.action && view.session.sim?.triggerCellId) {
      if (action.disabled) return;
      const triggerCellId = view.session.sim.triggerCellId;
      const before = structuredClone(view.session.sim);
      const applied = applyAction(view.session, action.dataset.action as ActionCode, triggerCellId);
      const feedback = buildControlFeedback(before, applied.sim!, view.session.params);
      view.session = feedback
        ? {
            ...applied,
            controlReplay: before,
            controlFeedback: feedback,
            controlAttempts: [...view.session.controlAttempts, feedback],
          }
        : applied;
      remember();
      view.viewTakt = view.session.sim?.takt ?? null;
      paint();
      return;
    }
    const act = target.closest<HTMLElement>("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "accept-curing" || act === "scrub") return;
    if (act === "info") view.infoOpen = !view.infoOpen;
    if (act === "reset") {
      stopPlay();
      view.session = createV2Session(view.session.mode, scenarioOf(view.pathway));
      view.phase = phaseFromSession(view.session, view.pathway);
      view.replication = null;
    }
    if (act === "use-handover") {
      const macro = evaluateMacro(view.session.params, true);
      view.session = { ...view.session, params: { ...view.session.params, s2_start: Math.ceil(macro.handoverMinStart) } };
    }
    if (act === "goto-2") view.phase = 2;
    if (act === "goto-4") view.phase = 4;
    if (act === "toggle-qty") view.qtyOpen = !view.qtyOpen;
    if (act === "toggle-advanced") view.advancedOpen = !view.advancedOpen;
    if (act === "toggle-exp") view.experimentOpen = !view.experimentOpen;
    if (act === "save-alt") view.session = makeAlternative(view.session, `Alternatif ${view.session.alternatives.length + 1}`);
    if (act === "lock-start") {
      const steps = nextSteps({ ...view, phase: 2 });
      if (!buildPlan(view.session.params, view.session.commitments).feasible) {
        view.session = { ...view.session, jumpWarnings: steps };
      } else if (curingConflict(view.session) && view.session.sequenceNote.trim().length < 8) {
        view.session = { ...view.session, jumpWarnings: steps };
      } else {
        view.session = startExecution({ ...view.session, baselineLocked: true, bufferRecorded: true });
        if (view.session.sim) recordSimulationStart();
        snapshots.length = 0;
        if (view.session.sim) snapshots.push(view.session.sim);
        view.phase = 3;
        view.viewTakt = 0;
      }
    }
    if (act === "step" && view.session.sim && !view.session.sim.paused) {
      view.session = advanceOne(view.session);
      remember();
      view.viewTakt = view.session.sim?.takt ?? null;
      if (view.session.sim?.finished) view.phase = 3;
    }
    if (act === "play") {
      if (view.playing) stopPlay();
      else if (view.session.sim && !view.session.sim.paused && !view.session.sim.finished) {
        view.playing = true;
        timer = window.setInterval(() => {
          if (!view.session.sim || view.session.sim.paused || view.session.sim.finished) {
            stopPlay();
            paint();
            return;
          }
          view.session = advanceOne(view.session);
          remember();
          view.viewTakt = view.session.sim?.takt ?? null;
          paint();
        }, 600);
      }
    }
    if (act === "replay") {
      stopPlay();
      view.session = startExecution({ ...view.session, baselineLocked: true, bufferRecorded: true });
      snapshots.length = 0;
      if (view.session.sim) snapshots.push(view.session.sim);
      view.viewTakt = 0;
    }
    if (act === "replay-disturbance" && view.session.controlReplay) {
      stopPlay();
      view.session = replayControlPoint(view.session);
      snapshots.length = 0;
      if (view.session.sim) snapshots.push(view.session.sim);
      view.viewTakt = view.session.sim?.takt ?? null;
    }
    if (act === "auto-cascade") view.session = setAutoCascade(view.session, !view.session.autoCascade);
    if (act === "copy-text") navigator.clipboard?.writeText(reportText(reportForExport(view.session))).catch(() => undefined);
    if (act === "download-text") download("takt-sim-hasil.txt", reportText(reportForExport(view.session)), "text/plain");
    if (act === "download-csv") download("takt-sim-hasil.csv", reportCsv(reportForExport(view.session)), "text/csv");
    if (act === "replicate") {
      view.replication = runReplication(view.session.params, "lanjutan", view.session.commitments, Math.max(1, view.session.params.replications));
    }
    paint();
  });

  root.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
    if (target.hasAttribute("data-alternative-note")) {
      view.session = { ...view.session, alternativeNote: target.value };
      saveView(view);
    } else if (target.hasAttribute("data-reflection-note")) {
      view.session = { ...view.session, reflectionNote: target.value };
      saveView(view);
      const exportPreview = root.querySelector<HTMLElement>("#export-text");
      if (exportPreview) exportPreview.textContent = reportText(reportForExport(view.session));
    }
  });

  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === "mode") {
      stopPlay();
      view.session = createV2Session(target.value as Mode, scenarioOf(view.pathway));
      view.phase = phaseFromSession(view.session, view.pathway);
      view.experimentOpen = view.session.mode === "lanjutan";
      paint();
      return;
    }
    if (target.dataset.act === "accept-curing") {
      view.session = {
        ...view.session,
        sequenceNote: (target as HTMLInputElement).checked ? DEFAULT_SEQUENCE_NOTE : "",
      };
      paint();
      return;
    }
    if (target.dataset.act === "scrub") {
      view.viewTakt = Number((target as HTMLInputElement).value);
      paint();
      return;
    }
    if (target.dataset.prediction === "bottleneck") {
      view.session = { ...view.session, predictedBottleneckWagonId: target.value };
      paint();
      return;
    }
    if (target.dataset.prediction === "cascade") {
      const value = target.value;
      view.session = {
        ...view.session,
        predictedCascade: value === "ya" || value === "tidak" ? value : "",
      };
      paint();
      return;
    }
    if (target.dataset.reasonTag) {
      const tag = target.dataset.reasonTag;
      const checked = (target as HTMLInputElement).checked;
      const tags = new Set(view.session.alternativeReasonTags);
      if (checked) tags.add(tag);
      else tags.delete(tag);
      view.session = { ...view.session, alternativeReasonTags: [...tags] };
      paint();
      return;
    }
    if (target.hasAttribute("data-alternative-note")) {
      view.session = { ...view.session, alternativeNote: target.value };
      saveView(view);
      return;
    }
    if (target.hasAttribute("data-reflection-note")) {
      view.session = { ...view.session, reflectionNote: target.value };
      saveView(view);
      const exportPreview = root.querySelector<HTMLElement>("#export-text");
      if (exportPreview) exportPreview.textContent = reportText(reportForExport(view.session));
      return;
    }
    if (target.dataset.commit) {
      const id = target.dataset.commit;
      const factor = Number((target as HTMLInputElement).value);
      view.session = resetPlan({
        ...view.session,
        commitments: {
          ...view.session.commitments,
          [id]: { wagonId: id, heads: 0, outputFactor: factor, source: "pernyataan", acceptedAhsp: false },
        },
      });
      paint();
      return;
    }
    const key = target.dataset.param;
    if (!key) return;
    const params = { ...view.session.params };
    if (key === "handover") params.handover = target.value === "penuh" ? "penuh" : "parsial";
    else if (key === "use_dice") params.use_dice = target.value === "1";
    else if (key === "zones_independent") params.zones_independent = target.value === "1";
    else if (key === "d_total") params.d_total = readNumber(target as HTMLInputElement);
    else {
      const n = readNumber(target as HTMLInputElement);
      if (n !== null) (params as unknown as Record<string, number>)[key] = n;
    }
    if (EXPERIMENT_KEYS.has(key) && view.session.sim) {
      view.session = { ...view.session, params };
    } else {
      view.session = resetPlan({ ...view.session, params, bufferRecorded: true });
    }
    paint();
  });

  paint();
  void loadUsageStats().then((stats) => {
    usageStats = {
      visits: stats.visits,
      simulations: hasSimulationHitValue ? usageStats.simulations : stats.simulations,
    };
    const statsLine = root.querySelector<HTMLElement>("[data-usage-stats]");
    if (statsLine) statsLine.textContent = usageStatsLabel(usageStats);
  });
}
