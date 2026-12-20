import { AHSP, crewOf } from "../engine/ahsp";
import { ACTION_CODES, actionCost, actionDelay, applyAction } from "../engine/control";
import { cellKey, computeQuantities } from "../engine/denah";
import { curingConflict } from "../engine/gates";
import { CONFIGS } from "../engine/labour";
import { evaluateMacro } from "../engine/macro";
import { liveDeviationDays } from "../engine/metrics";
import { buildReport, formatNumber, reportCsv, reportText } from "../engine/report";
import {
  advanceOne,
  createV2Session,
  makeAlternative,
  setAutoCascade,
  startExecution,
} from "../engine/session";
import { runReplication } from "../engine/simulate";
import { buildPlan, minTakt, zoneBalance } from "../engine/takt";
import type { ActionCode, Mode, ReplicationStats, Session, SimState, WagonConfigId } from "../engine/types";
import { CYCLES, ZONES } from "../engine/types";
import {
  ACTION_COPY,
  AFFILIATION,
  APP_NAME,
  DEFAULT_SEQUENCE_NOTE,
  FLOOR_LABEL,
  PATHWAYS,
  PHASES,
  WAGON_COLOR,
  WAGON_PRESETS,
  ZONE_LABEL,
  activityList,
  escapeHtml,
  floorZoneLabel,
  plainText,
  modeLabel,
  pathwayOf,
  scenarioOf,
  wagonActivities,
  wagonTitle,
  type Pathway,
  type Phase,
} from "./copy";
import { alignedHistogram, macroTimeline, rangeBar, trainLive, trainPlan, zoneMapBalance, zoneMapLive } from "./svg";

const STORE = "takt-sim-v2";

interface Persist {
  session: Session;
  phase: Phase;
  pathway: Pathway;
}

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
  replication: ReplicationStats | null;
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

function loadView(): View {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) {
      const parsed = JSON.parse(raw) as Persist;
      if (parsed?.session?.params && parsed.session.mode) {
        return {
          session: parsed.session,
          phase: parsed.phase ?? 1,
          pathway: parsed.pathway ?? pathwayOf(parsed.session.scenario),
          focusWagon: null,
          selectedId: null,
          viewTakt: parsed.session.sim?.takt ?? null,
          playing: false,
          infoOpen: false,
          experimentOpen: false,
          qtyOpen: false,
          replication: null,
        };
      }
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
    replication: null,
  };
}

function saveView(view: View): void {
  const payload: Persist = { session: view.session, phase: view.phase, pathway: view.pathway };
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
  if (phase === 3 && session.sim?.paused) steps.push("Pilih satu kartu pemulihan. Setiap kartu menampilkan jeda dan dampak HOK sebelum diklik.");
  if (phase === 4 && !session.sim) steps.push("Jalankan simulasi lebih dahulu agar laporan punya angka aktual.");
  return steps;
}

function phaseDone(view: View, phase: Phase): boolean {
  if (phase === 1) return view.session.caseLoaded && view.session.systemsDefined;
  if (phase === 2) return Boolean(view.session.baselineLocked || view.session.sim);
  if (phase === 3) return Boolean(view.session.sim?.finished);
  return Boolean(view.session.sim?.finished);
}

function header(view: View): string {
  return `
    <header class="top">
      <div class="brand">
        <p class="kicker">${AFFILIATION}</p>
        <h1>${APP_NAME}</h1>
        <p class="lede">Rancang kereta kerja, lihat zona menyala, lalu kendalikan hambatan lapangan.</p>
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
      return `<tr><td>${escapeHtml(item.nama)}</td><td>${escapeHtml(item.satuan)}</td><td>${formatNumber(crew.heads, 2)}</td><td>${formatNumber(crew.output, 2)}</td></tr>`;
    })
    .join("");
  return `<div class="modal" role="dialog" aria-labelledby="info-title">
    <div class="modal-card">
      <div class="modal-head">
        <h2 id="info-title">Info Model</h2>
        <button class="ghost" data-act="info">Tutup</button>
      </div>
      <p>Takt Sim adalah model ajar takt planning dan takt control untuk latihan ICE Center ITB dan IAMKRI. Angka yang dihasilkan membantu memahami aliran kerja, bukan spesifikasi lapangan.</p>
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
            <label>Jumlah paket penyelesaian
              <input data-param="s2_W" type="number" min="1" value="${session.params.s2_W}" />
            </label>
            <label>Jumlah zona penyelesaian
              <input data-param="s2_Z" type="number" min="1" value="${session.params.s2_Z}" />
            </label>
            <label>Durasi takt penyelesaian, hari
              <input data-param="s2_T" type="number" min="1" value="${session.params.s2_T}" />
            </label>
            <label>Awal penyelesaian, hari
              <input data-param="s2_start" type="number" min="0" value="${session.params.s2_start}" />
            </label>
          </div>
          <p>Durasi bangunan ${macro.building} hari. Awal minimum penyelesaian hari ${formatNumber(macro.handoverMinStart, 1)}.</p>
          <button class="secondary" data-act="use-handover">Pakai awal minimum serah terima</button>
        </div>
        <div>
          <h2>Peta zona tiga lantai</h2>
          <p class="hint">Hijau berarti beban kerja seimbang. Kuning atau merah berarti zona lebih ringan atau lebih berat dari rata-rata lantai.</p>
          ${zoneMapBalance(allBalance(session))}
        </div>
      </div>
      <details ${view.qtyOpen ? "open" : ""}>
        <summary data-act="toggle-qty">Tabel kuantitas dan HOK per zona</summary>
        <div class="table-wrap"><table><thead><tr><th>Lantai</th><th>Zona</th><th>Luas m²</th><th>Beton m³</th><th>HOK</th></tr></thead><tbody>${rows}</tbody></table></div>
      </details>
      <div class="cta-row"><button data-act="goto-2">Lanjut merancang kereta takt</button></div>
    </section>`;
}

function wagonPills(session: Session): string {
  const plan = buildPlan(session.params, session.commitments);
  return WAGON_PRESETS.map((preset) => {
    const wagons = CONFIGS[preset.id].wagons;
    const on = session.params.wagonConfig === preset.id;
    return `<button class="preset ${on ? "on" : ""}" data-config="${preset.id}">
      <strong>${preset.title}</strong>
      ${wagons
        .map((w) => {
          const crews = on ? plan.crews[w.id] ?? 1 : "–";
          return `<span class="pill" style="background:${WAGON_COLOR[w.id]}">${escapeHtml(w.name)} · ${crews} regu<br><small>${escapeHtml(activityList(w.items))}</small></span>`;
        })
        .join("")}
    </button>`;
  }).join("");
}

function inspector(view: View): string {
  if (!view.selectedId) return `<aside class="inspector"><p>Klik satu sel pada kereta untuk melihat detail gerbong, zona, regu, dan pemanfaatan.</p></aside>`;
  const plan = buildPlan(view.session.params, view.session.commitments);
  const planCell = plan.cells.find((c) => c.id === view.selectedId);
  const simCell = view.session.sim?.cells.find((c) => c.id === view.selectedId);
  const cell = planCell ?? simCell;
  if (!cell) return "";
  const area = view.session.params.geometry.bay_x * (view.session.params.geometry.span_AB + view.session.params.geometry.span_BC);
  const people = (simCell?.n ?? planCell?.n ?? 0) * (simCell?.heads ?? planCell?.heads ?? 0);
  const space = people > 0 ? area / people : area;
  return `<aside class="inspector">
    <h3>Detail sel</h3>
    <p><strong>${escapeHtml(cell.wagonName)}</strong></p>
    <p>${floorZoneLabel(cell.cycle, cell.zone)}</p>
    <p>Takt mulai ${("taktStart" in cell ? cell.taktStart : cell.plannedStart) + 1}</p>
    <p>Regu ${simCell?.n ?? planCell?.n ?? 0} · orang ${formatNumber(people, 1)}</p>
    <p>Pemanfaatan ${planCell ? formatNumber(planCell.utilization * 100, 1) : "–"} persen</p>
    <p>Ruang per orang ${formatNumber(space, 1)} m²</p>
    <p>${cell.technical ? "Pengerasan 7 hari tanpa regu. Zona belum boleh dibebani penuh sebelum beton mengeras." : escapeHtml(wagonActivities(view.session.params.wagonConfig, cell.wagonId))}</p>
  </aside>`;
}

function trainLegend(config: WagonConfigId, focusWagon: string | null, includePengerasan: boolean): string {
  const items = [
    ...CONFIGS[config].wagons.map((w) => ({ id: w.id, name: w.name })),
    ...(includePengerasan ? [{ id: "cure", name: "Pengerasan 7 hari" }] : []),
    { id: "cure", name: "Perawatan beton (curing)" },
  ];
  return items
    .map(
      (w) =>
        `<button class="legend ${focusWagon === w.id ? "on" : ""}" data-focus="${w.id}" style="--c:${WAGON_COLOR[w.id]}"><i></i>${escapeHtml(w.name)}</button>`,
    )
    .join("");
}

function phase2(view: View): string {
  const { session } = view;
  const plan = buildPlan(session.params, session.commitments);
  const crowd = crowding(session);
  const shortest = minTakt(session.params);
  const curing = curingConflict(session);
  const legend = trainLegend(session.params.wagonConfig, view.focusWagon, true);
  const factors = CONFIGS[session.params.wagonConfig].wagons
    .map((w) => {
      const c = session.commitments[w.id];
      const crew = crewOf(w.items[0]?.startsWith("cor") ? "cor" : w.items[0]?.startsWith("besi") ? "besi_kolbal" : "bekisting");
      return `<label>${escapeHtml(w.name)}
        <input data-commit="${w.id}" type="number" min="0.4" max="1.8" step="0.05" value="${c?.outputFactor ?? 1}" />
        <small>AHSP ${formatNumber(crew.output, 2)} satuan per regu per hari</small>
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
      <div class="workbench">
        <div class="train-wrap">${trainPlan(plan, view.focusWagon, view.selectedId)}</div>
        ${inspector(view)}
      </div>
      <h2>Pekerja per takt</h2>
      <div class="train-wrap">${alignedHistogram(plan.profile, plan.peak)}</div>
      <div class="cta-row">
        <button data-act="save-alt">Simpan Alternatif</button>
        <button data-act="lock-start">Kunci Rencana &amp; Mulai Simulasi</button>
      </div>
      <div class="alts">${alts || `<p class="hint">Belum ada alternatif. Simpan rancangan saat ini untuk dibandingkan.</p>`}</div>
    </section>`;
}

function liveOnTime(session: Session): number {
  const cells = session.sim?.cells.filter((c) => !c.technical && c.actualFinish !== null) ?? [];
  if (cells.length === 0) return 0;
  const ok = cells.filter((c) => c.actualStart === c.plannedStart && c.actualFinish === c.plannedStart + c.plannedSpan).length;
  return ok / cells.length;
}

function kpiStrip(session: Session): string {
  const report = buildReport(session);
  const m = report.metrics;
  if (!m) return "";
  const deviation = session.sim ? liveDeviationDays(session.sim, session.params) : 0;
  const cards = [
    ["Deviasi Jadwal", `${formatNumber(deviation, 1)} hari`, "Terhadap rencana awal · 0 hari = sesuai jadwal"],
    ["Takt Tepat Waktu", `${formatNumber(liveOnTime(session) * 100, 1)}%`, "Selesai sesuai takt rencana"],
    ["Zona Aktif", formatNumber(m.wip, 0), "Zona yang sedang dikerjakan"],
    ["Total HOK", formatNumber(m.hokUsed, 1), "Hari orang kerja terpakai"],
    ["HOK Tunggu Dihemat", formatNumber(m.hokWaitingSaved, 1), "Dari menahan wagon hilir"],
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
  const cards = ACTION_CODES.map((code) => {
    const copy = ACTION_COPY[code];
    const delay = actionDelay(code, session.params);
    const cost = actionCost(code, session.params, cell.heads, 1);
    const preview = previewNote(session, code, cell.id);
    return `<button class="action-card" data-action="${code}">
      <strong>${copy.title}</strong>
      <span>${copy.summary}</span>
      <small>Jeda ${delay} takt · perkiraan ${formatNumber(cost, 1)} HOK</small>
      <small>${escapeHtml(preview)}</small>
    </button>`;
  }).join("");
  return `<section class="roadblock">
    <h2>Hambatan lapangan</h2>
    <p>${escapeHtml(cell.wagonName)} di ${floorZoneLabel(cell.cycle, cell.zone)} terlambat satu takt.</p>
    <p>${dist ? escapeHtml(plainText(dist.detail)) : "Keterlambatan ini merambat dari sel sebelumnya."}</p>
    <div class="action-grid">${cards}</div>
  </section>`;
}

function previewNote(session: Session, code: ActionCode, cellId: string): string {
  const copy = applyAction(session, code, cellId);
  return copy.sim?.actions.at(-1)?.note ?? ACTION_COPY[code].summary;
}

function liveSim(view: View): SimState | null {
  return view.session.sim;
}

function phase3(view: View): string {
  const sim = liveSim(view);
  if (!sim) {
    return `<section class="panel"><p>Kunci rencana di Fase 2 untuk membuka papan kendali.</p><button data-act="goto-2">Kembali merancang kereta</button></section>`;
  }
  const takt = view.viewTakt ?? sim.takt;
  const crowd = crowding(view.session);
  return `
    <section class="panel">
      ${kpiStrip(view.session)}
      <div class="playbar">
        <button data-act="step" ${sim.paused || sim.finished ? "disabled" : ""}>+1 Takt</button>
        <button data-act="play">${view.playing ? "Jeda" : "Putar"}</button>
        <button class="secondary" data-act="replay">Ulangi</button>
        <label class="scrub">Linimasa
          <input data-act="scrub" type="range" min="0" max="${sim.takt}" value="${takt}" />
          <span>Takt ${takt} dari ${sim.takt}</span>
        </label>
        <button class="ghost" data-act="auto-cascade">${view.session.autoCascade ? "Hentikan lanjut otomatis efek rambat" : "Lanjutkan efek rambat otomatis"}</button>
      </div>
      <div class="twin">
        <div>
          <h2>Peta zona hidup</h2>
          ${zoneMapLive(sim, takt, crowd.tone === "padat")}
        </div>
        <div>
          <h2>Kereta takt 15 zona</h2>
          <div class="legend-row">${trainLegend(view.session.params.wagonConfig, view.focusWagon, false)}</div>
          <div class="train-wrap">${trainLive(sim, takt, view.focusWagon, view.selectedId)}</div>
        </div>
      </div>
      ${inspector(view)}
      ${sim.paused ? actionCards(view.session) : ""}
      ${sim.finished ? `<div class="cta-row"><button data-act="goto-4">Lihat evaluasi dan laporan</button></div>` : ""}
    </section>`;
}

function phase4(view: View): string {
  const { session } = view;
  const plan = buildPlan(session.params, session.commitments);
  const report = buildReport(session);
  const m = report.metrics;
  const log = session.sim?.log ?? [];
  return `
    <section class="panel">
      <div class="score">
        <article>
          <h2>Rencana</h2>
          <p>Durasi ${plan.D} hari</p>
          <p>Puncak pekerja ${formatNumber(plan.peak, 1)}</p>
          <p>Total ${formatNumber(plan.hokTotal, 1)} HOK</p>
          <p>Pemanfaatan ${formatNumber(plan.utilization * 100, 1)} persen</p>
        </article>
        <article>
          <h2>Aktual</h2>
          <p>Selesai ${m ? formatNumber(m.finishDay, 0) : "–"} hari</p>
          <p>Deviasi ${m ? formatNumber(m.deviationDays, 1) : "–"} hari</p>
          <p>Tepat waktu ${m ? formatNumber(m.onTimeRatio * 100, 1) : "–"} persen</p>
          <p>Total ${m ? formatNumber(m.hokUsed, 1) : "–"} HOK</p>
        </article>
      </div>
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
          ? `<button data-act="toggle-exp">Pengaturan Eksperimen</button>
            ${
              view.experimentOpen
                ? `<div class="drawer">
                    <label>Peluang regu absen <input data-param="p_g1" type="number" min="0" max="1" step="0.05" value="${session.params.p_g1}" /></label>
                    <label>Peluang material terlambat <input data-param="p_g2" type="number" min="0" max="1" step="0.05" value="${session.params.p_g2}" /></label>
                    <label>Peluang perubahan desain <input data-param="p_g3" type="number" min="0" max="1" step="0.05" value="${session.params.p_g3}" /></label>
                    <label>Peluang pekerjaan ulang <input data-param="p_g4" type="number" min="0" max="1" step="0.05" value="${session.params.p_g4}" /></label>
                    <label>Dadu kapasitas <select data-param="use_dice"><option value="1" ${session.params.use_dice ? "selected" : ""}>Aktif</option><option value="0" ${session.params.use_dice ? "selected" : ""}>Tidak aktif</option></select></label>
                    <label>Zona independen <select data-param="zones_independent"><option value="0" ${session.params.zones_independent ? "" : "selected"}>Tidak</option><option value="1" ${session.params.zones_independent ? "selected" : ""}>Ya</option></select></label>
                    <label>Benih undian <input data-param="seed" type="number" step="1" value="${session.params.seed}" /></label>
                    <label>Jumlah ulangan <input data-param="replications" type="number" min="1" value="${session.params.replications}" /></label>
                    <button data-act="replicate">Jalankan replikasi</button>
                    ${
                      view.replication
                        ? `${rangeBar(view.replication.min, view.replication.mean, view.replication.max)}<p>Rata-rata ${formatNumber(view.replication.mean, 1)} hari. Simpangan ${formatNumber(view.replication.stdev, 2)}.</p>`
                        : ""
                    }
                  </div>`
                : ""
            }`
          : `<p class="hint">${modeLabel(session.mode)} memakai gangguan tetap agar kelas mudah diikuti.</p>`
      }
    </section>`;
}

function render(root: HTMLElement, view: View): void {
  const body = view.phase === 1 ? phase1(view) : view.phase === 2 ? phase2(view) : view.phase === 3 ? phase3(view) : phase4(view);
  const steps = nextSteps(view);
  root.innerHTML = `
    ${header(view)}
    <main>
      ${steps.map((s) => `<p class="need">${escapeHtml(s)}</p>`).join("")}
      ${body}
    </main>
    <footer><p>${APP_NAME} · model ajar takt planning dan takt control.</p></footer>
    ${view.infoOpen ? infoModal() : ""}`;
}

function readNumber(input: HTMLInputElement): number | null {
  if (input.value.trim() === "") return null;
  const n = Number(input.value);
  return Number.isFinite(n) ? n : null;
}

function resetPlan(session: Session): Session {
  return { ...session, sim: null, baselineLocked: false };
}

export function mountApp(root: HTMLElement | null): void {
  if (!root) return;
  let view = loadView();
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
    render(root, view);
  };

  const remember = () => {
    if (view.session.sim) snapshots.push(structuredClone(view.session.sim));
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
      stopPlay();
      view.pathway = pathBtn.dataset.path as Pathway;
      view.session = createV2Session(view.session.mode, scenarioOf(view.pathway));
      view.phase = phaseFromSession(view.session, view.pathway);
      view.viewTakt = view.session.sim?.takt ?? null;
      snapshots.length = 0;
      if (view.session.sim) snapshots.push(view.session.sim);
      paint();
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
      view.session = resetPlan({ ...view.session, params: { ...view.session.params, wagonConfig }, commitments });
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
        view.session = resetPlan({
          ...view.session,
          selectedAlternativeId: alt.id,
          params: { ...view.session.params, T: alt.T, wagonConfig: alt.wagonConfig, s_min: alt.s_min, buffer_takt: alt.buffer_takt },
        });
      }
      paint();
      return;
    }
    const action = target.closest<HTMLButtonElement>("[data-action]");
    if (action?.dataset.action && view.session.sim?.triggerCellId) {
      view.session = applyAction(view.session, action.dataset.action as ActionCode, view.session.sim.triggerCellId);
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
    if (act === "auto-cascade") view.session = setAutoCascade(view.session, !view.session.autoCascade);
    if (act === "copy-text") navigator.clipboard?.writeText(reportText(buildReport(view.session))).catch(() => undefined);
    if (act === "download-text") download("takt-sim-hasil.txt", reportText(buildReport(view.session)), "text/plain");
    if (act === "download-csv") download("takt-sim-hasil.csv", reportCsv(buildReport(view.session)), "text/csv");
    if (act === "replicate") {
      view.replication = runReplication(view.session.params, "lanjutan", view.session.commitments, Math.max(1, view.session.params.replications));
    }
    paint();
  });

  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === "mode") {
      stopPlay();
      view.session = createV2Session(target.value as Mode, scenarioOf(view.pathway));
      view.phase = phaseFromSession(view.session, view.pathway);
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
    view.session = resetPlan({ ...view.session, params, bufferRecorded: true });
    paint();
  });

  paint();
}
