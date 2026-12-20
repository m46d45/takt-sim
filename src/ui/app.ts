import { AHSP, crewOf } from "../engine/ahsp";
import { applyAction } from "../engine/control";
import { changedParams, defaultParams, PARAM_META } from "../engine/defaults";
import { cellKey, computeQuantities } from "../engine/denah";
import { canOpen, curingConflict, evaluateGates } from "../engine/gates";
import { CONFIGS, labourOf, totalOh } from "../engine/labour";
import { evaluateMacro } from "../engine/macro";
import { buildReport, formatNumber, reportCsv, reportText } from "../engine/report";
import {
  advanceOne,
  advanceUntilPause,
  createSession,
  makeAlternative,
  openStage,
  setAutoCascade,
  startExecution,
} from "../engine/session";
import { runReplication } from "../engine/simulate";
import { buildPlan, minTakt, zoneBalance } from "../engine/takt";
import type { Mode, ScenarioId, Session, WagonConfigId } from "../engine/types";
import { CYCLES, ZONES } from "../engine/types";

const STORE = "takt-sim-v1";
const STAGE_NAMES = [
  "Makro",
  "Data",
  "Definisi zona",
  "Definisi wagon",
  "Rencana awal",
  "Optimasi",
  "Siap laksana",
  "Monitor",
  "Kontrol",
];

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function loadSession(): Session {
  try {
    const raw = localStorage.getItem(STORE);
    if (!raw) return createSession("workshop", "P0");
    const parsed = JSON.parse(raw) as Session;
    if (!parsed || !parsed.params || !parsed.mode) return createSession("workshop", "P0");
    if (typeof parsed.autoCascade !== "boolean") parsed.autoCascade = parsed.mode === "workshop";
    return parsed;
  } catch {
    return createSession("workshop", "P0");
  }
}

function saveSession(session: Session): void {
  localStorage.setItem(STORE, JSON.stringify(session));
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

function tag(status: string): string {
  return `<span class="tag">${esc(status)}</span>`;
}

function stage0(session: Session): string {
  const macro = evaluateMacro(session.params, session.systemsDefined);
  return `
    <section class="card">
      <h2>Tahap 0. Makro</h2>
      <p>Tahap ini menetapkan dua sistem takt. Sistem struktur disimulasikan. Sistem penyelesaian dan MEP hanya ditampilkan sebagai angka.</p>
      <div class="actions">
        <button data-act="define-systems" id="define-systems">Definisikan dua sistem</button>
        <button class="secondary" data-act="use-handover" id="use-handover">Pakai awal minimum serah terima</button>
      </div>
      <p>${session.systemsDefined ? "Kedua sistem sudah didefinisikan." : "Kedua sistem belum didefinisikan."}</p>
      <label>Serah terima
        <select data-param="handover" id="handover">
          <option value="parsial" ${session.params.handover === "parsial" ? "selected" : ""}>Parsial per zona</option>
          <option value="penuh" ${session.params.handover === "penuh" ? "selected" : ""}>Penuh</option>
        </select>
      </label>
      <label>Jeda serah terima g, hari ${tag("ASUMSI")}
        <input data-param="g" id="g" type="number" min="0" step="1" value="${session.params.g}" />
      </label>
      <label>Tenggat pemilik, hari kerja. Kosongkan bila tidak ada.
        <input data-param="d_total" id="d-total" type="number" min="1" step="1" value="${session.params.d_total ?? ""}" />
      </label>
      <h3>S1 Struktur</h3>
      <p>W ${macro.s1.W}, Z ${macro.s1.Z}, T ${macro.s1.T} hari, durasi ${macro.s1.D} hari kerja. Nilai W memuat wagon pengerasan.</p>
      <h3>S2 Penyelesaian dan MEP</h3>
      <label>Jumlah wagon S2 <input data-param="s2_W" id="s2-w" type="number" min="1" value="${session.params.s2_W}" /></label>
      <label>Jumlah zona S2 <input data-param="s2_Z" id="s2-z" type="number" min="1" value="${session.params.s2_Z}" /></label>
      <label>Takt S2, hari <input data-param="s2_T" id="s2-t" type="number" min="1" value="${session.params.s2_T}" /></label>
      <label>Awal S2, hari <input data-param="s2_start" id="s2-start" type="number" min="0" value="${session.params.s2_start}" /></label>
      <p>Durasi S2 ${macro.s2.D} hari. Awal minimum ${formatNumber(macro.handoverMinStart, 1)} hari. Durasi bangunan ${macro.building} hari.</p>
      ${macro.warnings.map((w) => `<p class="warn">${esc(w)}</p>`).join("")}
    </section>`;
}

function stage1(session: Session): string {
  if (!session.caseLoaded) {
    return `<section class="card"><h2>Tahap 1. Data</h2><p>Kasus struktur belum dimuat.</p><button data-act="load-case" id="load-case">Muat kasus rusun</button></section>`;
  }
  const q = computeQuantities(session.params.geometry);
  const rows = CYCLES.flatMap((cyc) =>
    ZONES.map((z) => {
      const cell = q[cellKey(cyc, z)]!;
      const oh = totalOh(labourOf(cell, session.params.semi_frac));
      return `<tr><td>${cyc}</td><td>${z}</td><td>${formatNumber(cell.luas_zona, 1)}</td><td>${formatNumber(cell.kolom_m3 + cell.balok_m3 + cell.pelat_m3 + cell.tangga_m3, 3)}</td><td>${formatNumber(oh, 1)}</td></tr>`;
    }),
  ).join("");
  const ahsp = Object.values(AHSP)
    .filter((item) => item.kode !== "2.2.1.1.4" || session.params.semi_frac > 0)
    .map((item) => {
      const key = (Object.keys(AHSP) as (keyof typeof AHSP)[]).find((k) => AHSP[k].kode === item.kode)!;
      const crew = crewOf(key);
      return `<tr><td>${esc(item.nama)}</td><td>${esc(item.kode)}</td><td>${esc(item.satuan)}</td><td>${formatNumber(crew.heads, 3)}</td><td>${formatNumber(crew.output, 2)}</td><td>BERBASIS STANDAR</td></tr>`;
    })
    .join("");
  return `
    <section class="card">
      <h2>Tahap 1. Data</h2>
      <p>Kuantitas dihitung dari denah contoh. Jam efektif ${session.params.oh_hours} jam per OH adalah keputusan.</p>
      <p class="warn">Denah ini adalah model zona struktur untuk latihan takt, bukan gambar izin bangunan.</p>
      <img class="denah" src="./denah-rusun-3lantai.svg" alt="Denah model zona struktur rusun tiga lantai untuk latihan takt" />
      <div class="table-wrap"><table><thead><tr><th>Siklus</th><th>Zona</th><th>Luas m²</th><th>Beton m³</th><th>OH</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3>Koefisien AHSP</h3>
      <div class="table-wrap"><table><thead><tr><th>Kegiatan</th><th>Kode</th><th>Satuan</th><th>Orang per regu</th><th>Keluaran per regu</th><th>Dasar</th></tr></thead><tbody>${ahsp}</tbody></table></div>
    </section>`;
}

function stage2(session: Session): string {
  const blocks = CYCLES.map((cyc) => {
    const rows = zoneBalance(session.params, cyc)
      .map(
        (r) =>
          `<tr><td>${r.zone}</td><td>${formatNumber(r.wd, 1)}</td><td>${formatNumber(r.mean, 2)}</td><td>${formatNumber(r.deviation * 100, 1)} persen</td><td>${r.flag}</td></tr>`,
      )
      .join("");
    return `<h3>${cyc}</h3><div class="table-wrap"><table><thead><tr><th>Zona</th><th>OH</th><th>Rata-rata</th><th>Simpangan</th><th>Tanda</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  }).join("");
  return `
    <section class="card">
      <h2>Tahap 2. Definisi zona</h2>
      <p>Toleransi keseimbangan τ = ${formatNumber(session.params.tau * 100, 0)} persen ${tag("ASUMSI")}. Luas zona kasus bawaan 31,2 m².</p>
      <p class="warn">Denah ini adalah model zona struktur untuk latihan takt, bukan gambar izin bangunan.</p>
      <img class="denah" src="./denah-rusun-3lantai.svg" alt="Denah model zona struktur rusun tiga lantai untuk latihan takt" />
      ${blocks}
      <label>Penerimaan tertulis bila zona menyimpang
        <textarea data-note="zoneNote" id="zone-note">${esc(session.zoneNote)}</textarea>
      </label>
    </section>`;
}

function stage3(session: Session): string {
  const plan = buildPlan(session.params, session.commitments);
  const wagons = CONFIGS[session.params.wagonConfig].wagons
    .map((w) => {
      const c = session.commitments[w.id];
      return `<tr>
        <td>${esc(w.name)}</td>
        <td>AHSP</td>
        <td><input data-commit="${w.id}" id="commit-${w.id}" type="number" min="0.1" step="0.05" value="${c?.outputFactor ?? 1}" /></td>
        <td>${c ? esc(c.source) : "belum diisi"}</td>
        <td>${plan.crews[w.id] ?? ""}</td>
      </tr>`;
    })
    .join("");
  const compare = [1, 2, 3, 4, 5]
    .map((T) => {
      const feasible = buildPlan({ ...session.params, T }, session.commitments).feasible;
      return `<tr><td>${T}</td><td>${feasible ? "layak" : "tidak layak"}</td><td>${formatNumber(session.params.s_min, 1)}</td></tr>`;
    })
    .join("");
  const shortest = minTakt(session.params);
  return `
    <section class="card">
      <h2>Tahap 3. Definisi wagon</h2>
      <p>Satu kelompok mengisi komitmen satu wagon. AHSP adalah pembanding. Hasil layak selalu ditampilkan bersama s_min.</p>
      <label>Susunan wagon
        <select data-param="wagonConfig" id="wagon-config">
          <option value="K4" ${session.params.wagonConfig === "K4" ? "selected" : ""}>K4 empat wagon</option>
          <option value="K3" ${session.params.wagonConfig === "K3" ? "selected" : ""}>K3 tiga wagon</option>
          <option value="K0" ${session.params.wagonConfig === "K0" ? "selected" : ""}>K0 dua wagon</option>
        </select>
      </label>
      <label>Takt, hari kerja
        <input data-param="T" id="takt" type="number" min="1" max="40" step="1" value="${session.params.T}" />
      </label>
      <label>Ruang kerja minimum per orang, m² ${tag("ASUMSI")}
        <input data-param="s_min" id="s-min" type="number" min="0.5" step="0.1" value="${session.params.s_min}" />
      </label>
      <p>Takt layak terkecil pada parameter ini: ${shortest === null ? "tidak ada sampai 40 hari" : `${shortest} hari`}. s_min yang dipakai ${formatNumber(session.params.s_min, 1)} m² per orang.</p>
      <p class="${plan.feasible ? "ok" : "bad"}">${plan.feasible ? "Takt realistis." : "Takt tidak realistis."} Pengecoran tetap menjadi wagon sendiri, diikuti wagon teknis Pengerasan.</p>
      <div class="actions"><button data-act="accept-ahsp" id="accept-ahsp">Terima nilai AHSP untuk semua wagon</button></div>
      <div class="table-wrap"><table><thead><tr><th>Wagon</th><th>Pembanding</th><th>Faktor disanggupi tim</th><th>Sumber</th><th>Regu rencana</th></tr></thead><tbody>${wagons}</tbody></table></div>
      <h3>Pembanding takt 1 sampai 5 hari</h3>
      <div class="table-wrap"><table><thead><tr><th>Takt</th><th>Kelayakan</th><th>s_min</th></tr></thead><tbody>${compare}</tbody></table></div>
      <label>Penerimaan tertulis bila pemanfaatan wagon di bawah ambang ${tag("ASUMSI")}
        <textarea data-note="wagonNote" id="wagon-note">${esc(session.wagonNote)}</textarea>
      </label>
    </section>`;
}

function stage4(session: Session): string {
  const plan = buildPlan(session.params, session.commitments);
  const rows = plan.cells
    .filter((c) => c.zoneIndex < 5)
    .map(
      (c) =>
        `<tr><td>${esc(c.wagonName)}</td><td>${c.zone}</td><td>${c.taktStart + 1}</td><td>${c.taktSpan}</td><td>${formatNumber(c.utilization * 100, 1)} persen</td></tr>`,
    )
    .join("");
  return `
    <section class="card">
      <h2>Tahap 4. Rencana awal</h2>
      <p>P1 urutan sel mengikuti takt. P2 durasi D = ${plan.D} hari. P3 orang rencana ${formatNumber(plan.N, 1)}. P5 puncak ${formatNumber(plan.peak, 1)}. P6 HOK dibayar ${formatNumber(plan.hokTotal, 1)}. P7 utilisasi ${formatNumber(plan.utilization * 100, 1)} persen. P8 selisih tenggat ${plan.deadlineGap === null ? "tenggat tidak diisi" : formatNumber(plan.deadlineGap, 1)}.</p>
      <div class="table-wrap"><table><thead><tr><th>Wagon</th><th>Zona</th><th>Takt mulai</th><th>Lama takt</th><th>Pemanfaatan</th></tr></thead><tbody>${rows}</tbody></table></div>
      <h3>Profil orang per takt</h3>
      <p>${plan.profile.map((n) => formatNumber(n, 1)).join(" · ")}</p>
    </section>`;
}

function stage5(session: Session): string {
  const rows = session.alternatives
    .map(
      (a) =>
        `<tr><td>${esc(a.name)}</td><td>${a.T}</td><td>${a.wagonConfig}</td><td>${formatNumber(a.s_min, 1)}</td><td>${a.summary.D}</td><td>${formatNumber(a.summary.N, 1)}</td><td>${formatNumber(a.summary.peak, 1)}</td><td>${formatNumber(a.summary.hokTotal, 1)}</td><td>${a.id === session.selectedAlternativeId ? "dipilih" : ""}</td><td><button class="secondary" data-pick="${a.id}">Pilih sebagai rencana akhir</button></td></tr>`,
    )
    .join("");
  return `
    <section class="card">
      <h2>Tahap 5. Optimasi</h2>
      <p>Simpan alternatif dari parameter yang sedang aktif, lalu pilih satu rencana akhir.</p>
      <div class="actions"><button data-act="save-alt" id="save-alt">Simpan alternatif saat ini</button></div>
      <div class="table-wrap"><table><thead><tr><th>Nama</th><th>T</th><th>Wagon</th><th>s_min</th><th>D</th><th>N</th><th>Puncak</th><th>HOK</th><th>Status</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="10">Belum ada alternatif.</td></tr>`}</tbody></table></div>
    </section>`;
}

function stage6(session: Session): string {
  const gates = evaluateGates(session).filter((g) => g.stage === 6);
  return `
    <section class="card">
      <h2>Tahap 6. Siap laksana</h2>
      <ul>${gates.map((g) => `<li class="${g.pass ? "ok" : "bad"}">${esc(g.message)}</li>`).join("")}</ul>
      ${
        curingConflict(session)
          ? `<p class="warn" id="l2-warning">Peringatan fisik L2: pengerasan beton lantai di bawahnya berlangsung 7 hari. Memulai struktur lantai berikutnya sebelum pengerasan itu selesai, di lapangan, mensyaratkan reshoring atau persetujuan perencana struktur. Catatan penerimaan tidak menggantikan syarat teknis itu.</p>`
          : ""
      }
      <label>Penerimaan urutan disederhanakan bila pengerasan lantai sebelumnya belum selesai
        <textarea data-note="sequenceNote" id="sequence-note" placeholder="Contoh: lantai berikutnya menunggu pengerasan 7 hari, atau perencana struktur menyetujui reshoring.">${esc(session.sequenceNote)}</textarea>
      </label>
      <label>Buffer waktu, takt ${tag("ASUMSI")}
        <input data-param="buffer_takt" id="buffer-takt" type="number" min="0" step="1" value="${session.params.buffer_takt}" />
      </label>
      <div class="actions">
        <button data-act="record-buffer" id="record-buffer">Catat buffer</button>
        <button data-act="lock-baseline" id="lock-baseline">Kunci garis dasar</button>
        <button data-act="start" id="start-execution">Mulai pelaksanaan</button>
      </div>
    </section>`;
}

function stage7(session: Session): string {
  const sim = session.sim;
  if (!sim) {
    return `<section class="card"><h2>Tahap 7. Monitor</h2><p>Pelaksanaan belum dimulai.</p></section>`;
  }
  const report = buildReport(session);
  const cells = sim.cells
    .filter((c) => c.zoneIndex < 5)
    .map((c) => {
      const late = sim.triggerCellId === c.id;
      return `<div class="cell ${late ? "lambat" : c.status === "selesai" ? "selesai" : c.status === "berjalan" ? "jalan" : ""}">${esc(c.wagonName)} · ${c.zone} · ${c.status}</div>`;
    })
    .join("");
  const m = report.metrics;
  return `
    <section class="card">
      <h2>Tahap 7. Monitor</h2>
      <p>Takt berjalan ${sim.takt}. Seed ${sim.seed}. ${sim.finished ? "Pelaksanaan selesai." : sim.paused ? "Sebuah sel terlambat satu takt." : "Pelaksanaan berjalan."}</p>
      <div class="actions">
        <button data-act="step" id="step-takt">Maju satu takt</button>
        <button data-act="run" id="run-until">Jalankan sampai selesai</button>
        <button class="secondary" data-act="auto-cascade" id="auto-cascade">${session.autoCascade ? "Hentikan pelanjutan otomatis efek rambat" : "Lanjutkan efek rambat secara otomatis"}</button>
      </div>
      <p class="note">Mode Workshop membatasi penyelesaian sel terdampak paling lama 2 takt agar sesi kelas tidak macet. Aturan ini adalah batas model ajar, bukan spesifikasi lapangan.</p>
      <p class="note">${session.autoCascade ? "Efek rambat keterlambatan dilanjutkan secara otomatis. Gangguan baru G1 sampai G4 tetap membuka Tahap 8." : "Efek rambat keterlambatan juga membuka Tahap 8 sampai pelanjutan otomatis diaktifkan."}</p>
      <div class="board">${cells}</div>
      ${
        m
          ? `<h3>Metrik</h3>
        <p id="metric-r1">R1 deviasi hari: ${formatNumber(m.deviationDays, 1)}</p>
        <p id="metric-r2">R2 takt tepat waktu: ${formatNumber(m.onTimeRatio * 100, 1)} persen</p>
        <p id="metric-r3">R3 WIP zona: ${formatNumber(m.wip, 0)}</p>
        <p id="metric-r4">R4 cycle time zona: ${m.cycleTimeMean === null ? "belum ada" : formatNumber(m.cycleTimeMean, 2)}</p>
        <p id="metric-r5">R5 throughput: ${formatNumber(m.throughputLast, 0)}</p>
        <p id="metric-r6">R6 HOK terpakai: ${formatNumber(m.hokUsed, 2)}. HOK tindakan: ${formatNumber(m.hokAction, 2)}. HOK menunggu yang dihemat: ${formatNumber(m.hokWaitingSaved, 2)}.</p>`
          : ""
      }
      <h3>Produktivitas terukur</h3>
      <ul>${report.productivity.map((p) => `<li>${esc(p.wagon)}: AHSP ${esc(p.ahsp)}; disanggupi tim ${esc(p.tim)}; terukur ${esc(p.terukur)}</li>`).join("")}</ul>
      <h3>Catatan</h3>
      <pre>${esc(sim.log.slice(-12).join("\n"))}</pre>
    </section>`;
}

function stage8(session: Session): string {
  const sim = session.sim;
  const cell = sim?.cells.find((c) => c.id === sim.triggerCellId);
  if (!sim || !cell) {
    return `<section class="card"><h2>Tahap 8. Kontrol</h2><p>Tahap ini terbuka hanya bila sebuah sel terlambat satu takt.</p></section>`;
  }
  const dist = sim.disturbances.find((d) => d.cellId === cell.id);
  return `
    <section class="card">
      <h2>Tahap 8. Kontrol</h2>
      <p>Pilih pengungkit kendali untuk sel yang terlambat. Pengungkit kendali pada versi ini tidak memakai lembur.</p>
      <p>Sel ${esc(cell.wagonName)} ${esc(cell.cycle)} ${esc(cell.zone)} terlambat satu takt.</p>
      <p>${dist ? `Gangguan baru ${esc(dist.code)}. ${esc(dist.detail)}` : "Ini efek rambat keterlambatan. Sel ini tidak memiliki gangguan sendiri."}</p>
      ${
        dist
          ? ""
          : `<div class="actions"><button class="secondary" data-act="auto-cascade" id="auto-cascade-stage8">Lanjutkan efek rambat secara otomatis</button></div>`
      }
      <div class="actions">
        <button data-action="TK1a" id="tk1a">TK1a Tambah regu siaga</button>
        <button data-action="TK1b" id="tk1b">TK1b Mobilisasi regu dari luar</button>
        <button data-action="TK3" id="tk3">TK3 Pakai buffer</button>
        <button data-action="TK4" id="tk4">TK4 Tahan wagon hilir</button>
        <button data-action="TK5" id="tk5">TK5 Susun ulang zona</button>
        <button data-action="TK6" id="tk6">TK6 Terima dan laporkan</button>
      </div>
    </section>`;
}

function paramsPanel(session: Session): string {
  if (session.mode !== "lanjutan") {
    return `<section class="card"><h2>Parameter Workshop</h2><p>s_min ${formatNumber(session.params.s_min, 1)} m² per orang ${tag("ASUMSI")}. Nilai ini dapat diubah pada Tahap 3. Seed tidak dipakai pada Workshop karena gangguan bersifat tetap.</p></section>`;
  }
  const fields = PARAM_META.filter((m) => ["delta", "eta_min", "u_min", "tau", "seed", "replications", "p_g1", "p_g2", "p_g3", "p_g4"].includes(m.key) || m.key === "s_min")
    .map((m) => {
      const value = (session.params as unknown as Record<string, number>)[m.key];
      return `<label>${esc(m.label)} ${tag(m.status)}<input data-param="${m.key}" type="number" step="any" value="${value ?? ""}" /></label>`;
    })
    .join("");
  return `<section class="card"><h2>Parameter Lanjutan</h2>${fields}
    <label>Dadu kapasitas <select data-param="use_dice" id="use-dice"><option value="1" ${session.params.use_dice ? "selected" : ""}>Aktif</option><option value="0" ${session.params.use_dice ? "selected" : ""}>Tidak aktif</option></select></label>
    <label>Zona independen <select data-param="zones_independent" id="zones-independent"><option value="0" ${session.params.zones_independent ? "" : "selected"}>Tidak</option><option value="1" ${session.params.zones_independent ? "selected" : ""}>Ya</option></select></label>
    <button data-act="replicate" id="replicate">Jalankan replikasi</button>
    <pre id="replication-result"></pre>
  </section>`;
}

function exportPanel(session: Session): string {
  const report = buildReport(session);
  const text = reportText(report);
  const csv = reportCsv(report);
  return `
    <section class="card">
      <h2>Ekspor</h2>
      <p>Hasil dapat disalin atau diunduh. Tidak ada pengiriman otomatis.</p>
      <div class="actions">
        <button data-act="copy-text" id="copy-text">Salin teks</button>
        <button class="secondary" data-act="download-text" id="download-text">Unduh teks</button>
        <button class="secondary" data-act="download-csv" id="download-csv">Unduh CSV</button>
      </div>
      <pre id="export-text">${esc(text)}</pre>
      <pre id="export-csv" hidden>${esc(csv)}</pre>
    </section>`;
}

function manual(): string {
  return `
    <details class="card">
      <summary>Manual, istilah, dan batasan model</summary>
      <p>Takt Sim menuntun latihan takt planning dan takt control pada sistem struktur rusun contoh. Angka yang dihasilkan adalah keluaran model ajar, bukan spesifikasi lapangan.</p>
      <p>Takt adalah lama waktu yang sama bagi setiap wagon untuk menyelesaikan satu zona. Wagon adalah paket pekerjaan yang berpindah dari zona ke zona. Pengungkit kendali adalah tindakan yang dipilih bila sebuah sel terlambat satu takt. Versi ini tidak memakai lembur.</p>
      <p>Mode Workshop membatasi penyelesaian sel terdampak paling lama 2 takt agar sesi kelas tidak macet. Gangguan baru G1 sampai G4 membuka Tahap 8. Efek rambat keterlambatan dicatat pada R1 dan log, lalu dapat dilanjutkan secara otomatis.</p>
      <p>Parameter tanpa sumber bertanda ASUMSI dan dapat diubah. Koefisien AHSP mengikuti SE DJBK 47/SE/Dk/2026 Lampiran VI. Aplikasi berjalan di peramban, tanpa akun, tanpa basis data, dan tanpa penghitung kunjungan.</p>
    </details>`;
}

function render(root: HTMLElement, session: Session): void {
  const stageBody = [stage0, stage1, stage2, stage3, stage4, stage5, stage6, stage7, stage8][session.currentStage]?.(session) ?? "";
  const gates = evaluateGates(session).filter((g) => !g.pass && g.stage === session.currentStage);
  root.innerHTML = `
    <header>
      <h1>Takt Sim</h1>
      <p class="affiliation">ICE Center ITB</p>
      <div class="toolbar">
        <label>Mode
          <select id="mode">
            <option value="workshop" ${session.mode === "workshop" ? "selected" : ""}>Workshop</option>
            <option value="lanjutan" ${session.mode === "lanjutan" ? "selected" : ""}>Lanjutan</option>
          </select>
        </label>
        <label>Skenario
          <select id="scenario">
            <option value="P0" ${session.scenario === "P0" ? "selected" : ""}>P0 Dari nol</option>
            <option value="P1" ${session.scenario === "P1" ? "selected" : ""}>P1 Tahap 0 terisi</option>
            <option value="P2" ${session.scenario === "P2" ? "selected" : ""}>P2 Rencana awal terisi</option>
          </select>
        </label>
        <button class="secondary" data-act="reset" id="reset">Mulai ulang skenario</button>
      </div>
      <nav class="stages" aria-label="Tahap">
        ${STAGE_NAMES.map((name, i) => `<button data-stage="${i}" aria-current="${session.currentStage === i ? "true" : "false"}">${i}. ${name}</button>`).join("")}
      </nav>
    </header>
    <main>
      ${session.jumpWarnings.map((w) => `<p class="warn">${esc(w)}</p>`).join("")}
      ${gates.map((g) => `<p class="bad">${esc(g.message)}</p>`).join("")}
      ${stageBody}
      ${paramsPanel(session)}
      ${exportPanel(session)}
      ${manual()}
    </main>
    <footer>
      <p>Model ajar. Tidak ada akun, tidak ada pengiriman data, dan tidak ada penghitung kunjungan. Parameter yang berubah: ${changedParams(session.params).length}.</p>
    </footer>`;
}

function readNumber(input: HTMLInputElement): number | null {
  if (input.value.trim() === "") return null;
  const n = Number(input.value);
  return Number.isFinite(n) ? n : null;
}

export function mountApp(root: HTMLElement | null): void {
  if (!root) return;
  let session = loadSession();
  const paint = () => {
    saveSession(session);
    render(root, session);
  };

  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const stageBtn = target.closest<HTMLButtonElement>("[data-stage]");
    if (stageBtn) {
      session = openStage(session, Number(stageBtn.dataset.stage));
      paint();
      return;
    }
    const pick = target.closest<HTMLButtonElement>("[data-pick]");
    if (pick?.dataset.pick) {
      session = { ...session, selectedAlternativeId: pick.dataset.pick };
      paint();
      return;
    }
    const action = target.closest<HTMLButtonElement>("[data-action]");
    if (action?.dataset.action && session.sim?.triggerCellId) {
      session = applyAction(session, action.dataset.action as "TK1a", session.sim.triggerCellId);
      paint();
      return;
    }
    const act = target.closest<HTMLButtonElement>("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "reset") session = createSession(session.mode, session.scenario);
    if (act === "define-systems") session = { ...session, systemsDefined: true };
    if (act === "use-handover") {
      const macro = evaluateMacro(session.params, true);
      session = { ...session, params: { ...session.params, s2_start: Math.ceil(macro.handoverMinStart) } };
    }
    if (act === "load-case") session = { ...session, caseLoaded: true, params: { ...session.params, geometry: defaultParams().geometry } };
    if (act === "accept-ahsp") {
      const commitments = { ...session.commitments };
      for (const wagon of CONFIGS[session.params.wagonConfig].wagons) {
        commitments[wagon.id] = { wagonId: wagon.id, heads: 0, outputFactor: 1, source: "AHSP", acceptedAhsp: true };
      }
      session = { ...session, commitments };
    }
    if (act === "save-alt") session = makeAlternative(session, `Alternatif ${session.alternatives.length + 1}`);
    if (act === "record-buffer") session = { ...session, bufferRecorded: true };
    if (act === "lock-baseline") session = { ...session, baselineLocked: true };
    if (act === "start") {
      const gate = canOpen({ ...session, baselineLocked: true }, 7);
      if (session.mode === "workshop" && !gate.ok) session = { ...session, jumpWarnings: gate.warnings };
      else session = startExecution({ ...session, baselineLocked: true });
    }
    if (act === "step") session = advanceOne(session);
    if (act === "run") session = advanceUntilPause(session);
    if (act === "auto-cascade") session = setAutoCascade(session, !session.autoCascade);
    if (act === "copy-text") {
      const text = reportText(buildReport(session));
      navigator.clipboard?.writeText(text).catch(() => undefined);
    }
    if (act === "download-text") download("takt-sim-hasil.txt", reportText(buildReport(session)), "text/plain");
    if (act === "download-csv") download("takt-sim-hasil.csv", reportCsv(buildReport(session)), "text/csv");
    if (act === "replicate") {
      const stats = runReplication(session.params, "lanjutan", session.commitments, Math.max(1, session.params.replications));
      paint();
      const box = root.querySelector("#replication-result");
      if (box) {
        box.textContent = `Seed ${stats.seeds.join(", ")}. Rata-rata ${formatNumber(stats.mean, 1)} hari. Simpangan baku populasi ${formatNumber(stats.stdev, 2)}. Minimum ${stats.min}. Maksimum ${stats.max}.`;
      }
      return;
    }
    paint();
  });

  root.addEventListener("change", (event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (target.id === "mode") {
      session = createSession(target.value as Mode, session.scenario);
      paint();
      return;
    }
    if (target.id === "scenario") {
      session = createSession(session.mode, target.value as ScenarioId);
      paint();
      return;
    }
    if (target.dataset.note) {
      session = { ...session, [target.dataset.note]: target.value };
      paint();
      return;
    }
    if (target.dataset.commit) {
      const id = target.dataset.commit;
      const factor = Number((target as HTMLInputElement).value);
      session = {
        ...session,
        commitments: {
          ...session.commitments,
          [id]: { wagonId: id, heads: 0, outputFactor: factor, source: "pernyataan", acceptedAhsp: false },
        },
      };
      paint();
      return;
    }
    const key = target.dataset.param;
    if (!key) return;
    const params = { ...session.params };
    if (key === "handover") params.handover = target.value === "penuh" ? "penuh" : "parsial";
    else if (key === "wagonConfig") {
      params.wagonConfig = target.value as WagonConfigId;
      session = { ...session, params, commitments: {}, sim: null, baselineLocked: false };
      paint();
      return;
    } else if (key === "use_dice") params.use_dice = target.value === "1";
    else if (key === "zones_independent") params.zones_independent = target.value === "1";
    else if (key === "d_total") params.d_total = readNumber(target as HTMLInputElement);
    else {
      const n = readNumber(target as HTMLInputElement);
      if (n !== null) (params as unknown as Record<string, number>)[key] = n;
    }
    session = { ...session, params, sim: null, baselineLocked: false };
    paint();
  });

  paint();
}
