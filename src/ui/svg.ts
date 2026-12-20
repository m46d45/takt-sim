import { formatNumber } from "../engine/report";
import type { MacroResult, Params, PlanSummary, SimCell, SimState, ZoneBalanceRow } from "../engine/types";
import { CYCLES, ZONES } from "../engine/types";
import { FLOOR_LABEL, WAGON_COLOR, ZONE_LABEL, ZONE_SHORT, escapeHtml, shortWagonName, trainBarLabel } from "./copy";

const TRAIN_LABEL_PX = 132;
const TRAIN_COL_MIN = 44;

export function trainGridColumns(taktCount: number): string {
  return `${TRAIN_LABEL_PX}px repeat(${taktCount}, minmax(${TRAIN_COL_MIN}px, 1fr))`;
}

export function macroTimeline(macro: MacroResult, params: Params): string {
  const end = Math.max(macro.building, params.d_total ?? 0, 1);
  const leftPad = 118;
  const rightPad = 36;
  const plot = 720 - leftPad - rightPad;
  const x = (day: number) => leftPad + (day / end) * plot;
  const bar = (y: number, start: number, finish: number, fill: string, label: string) => {
    const left = x(start);
    const width = Math.max(4, x(finish) - left);
    return `<rect x="${left}" y="${y}" width="${width}" height="28" rx="6" fill="${fill}"></rect>
      <text x="${left + 8}" y="${y + 18}" fill="#fff" font-size="12" font-weight="700">${escapeHtml(label)}</text>`;
  };
  const deadlineX = params.d_total === null ? 0 : x(params.d_total);
  const deadlineAnchor = deadlineX > 620 ? "end" : "start";
  const deadlineTx = deadlineAnchor === "end" ? deadlineX - 4 : deadlineX + 4;
  const deadline =
    params.d_total === null
      ? ""
      : `<line x1="${deadlineX}" y1="18" x2="${deadlineX}" y2="118" stroke="#9b2c2c" stroke-width="2"></line>
         <text x="${deadlineTx}" y="16" fill="#9b2c2c" font-size="11" text-anchor="${deadlineAnchor}">Tenggat pemilik</text>`;
  const handoverX = x(macro.handoverMinStart);
  const handoverAnchor = handoverX > 560 ? "end" : "start";
  const handoverTx = handoverAnchor === "end" ? handoverX - 4 : handoverX + 4;
  return `<svg class="chart" viewBox="0 0 720 140" role="img" aria-label="Garis waktu makro struktur dan penyelesaian">
    <text x="8" y="48" font-size="12" fill="#334155">Struktur</text>
    <text x="8" y="92" font-size="12" fill="#334155">Selesai &amp; MEP</text>
    ${bar(32, macro.s1.start, macro.s1.finish, "#1f4d3a", `Struktur ${macro.s1.D} hari`)}
    ${bar(76, macro.s2.start, macro.s2.finish, "#2b6cb0", `Penyelesaian ${macro.s2.D} hari`)}
    <line x1="${handoverX}" y1="24" x2="${handoverX}" y2="118" stroke="#c05621" stroke-dasharray="4 3" stroke-width="2"></line>
    <text x="${handoverTx}" y="132" fill="#c05621" font-size="11" text-anchor="${handoverAnchor}">Serah terima ${params.handover === "penuh" ? "penuh" : "parsial"}</text>
    ${deadline}
  </svg>`;
}

function balanceFill(flag: ZoneBalanceRow["flag"]): string {
  if (flag === "lebih") return "#f6c7c7";
  if (flag === "kurang") return "#f6e3b0";
  return "#c7e6d2";
}

export function zoneMapBalance(rows: ZoneBalanceRow[]): string {
  const floors = [...CYCLES].reverse();
  const blocks = floors
    .map((cycle, fi) => {
      const y = 28 + fi * 92;
      const zones = rows.filter((r) => r.cycle === cycle);
      const cells = ZONES.map((zone, zi) => {
        const row = zones.find((z) => z.zone === zone)!;
        const x = 88 + zi * 112;
        return `<g>
          <rect x="${x}" y="${y}" width="104" height="72" rx="8" fill="${balanceFill(row.flag)}" stroke="#1f2933" stroke-width="1.2"></rect>
          <text x="${x + 10}" y="${y + 22}" font-size="12" font-weight="700" fill="#1a2332">${escapeHtml(ZONE_LABEL[zone])}</text>
          <text x="${x + 10}" y="${y + 44}" font-size="13" fill="#1a2332">${formatNumber(row.wd, 1)} HOK</text>
          <text x="${x + 10}" y="${y + 62}" font-size="11" fill="#334155">${row.flag === "seimbang" ? "Seimbang" : row.flag === "lebih" ? "Lebih berat" : "Lebih ringan"}</text>
        </g>`;
      }).join("");
      return `<text x="8" y="${y + 40}" font-size="13" font-weight="700" fill="#1a2332">${FLOOR_LABEL[cycle]}</text>${cells}`;
    })
    .join("");
  return `<svg class="chart zone-map" viewBox="0 0 660 310" role="img" aria-label="Peta zona tiga lantai dengan beban kerja">${blocks}</svg>`;
}

function activeCell(cells: SimCell[], zoneIndex: number, takt: number): SimCell | undefined {
  const mine = cells.filter((c) => c.zoneIndex === zoneIndex);
  const running = mine.find((c) => c.actualStart !== null && (c.actualFinish === null || c.actualFinish > takt) && c.actualStart <= takt);
  if (running) return running;
  return mine.find((c) => c.status === "berjalan");
}

function zoneDisrupted(sim: SimState, zoneIndex: number, takt: number): boolean {
  if (sim.triggerCellId) {
    const trigger = sim.cells.find((c) => c.id === sim.triggerCellId);
    if (trigger?.zoneIndex === zoneIndex) return true;
  }
  return sim.cells.some((c) => {
    if (c.zoneIndex !== zoneIndex || c.technical) return false;
    if (c.actualStart !== null && c.actualStart > c.plannedStart) return true;
    if (c.actualFinish !== null && c.actualFinish > c.plannedStart + c.plannedSpan) return true;
    if (c.actualFinish === null && takt >= c.plannedStart + c.plannedSpan && c.status !== "selesai") return true;
    return false;
  });
}

export function zoneMapLive(sim: SimState, takt: number, crowded: boolean): string {
  const floors = [...CYCLES].reverse();
  const blocks = floors
    .map((cycle, fi) => {
      const y = 28 + fi * 92;
      const cells = ZONES.map((zone, zi) => {
        const zoneIndex = CYCLES.indexOf(cycle) * ZONES.length + zi;
        const cell = activeCell(sim.cells, zoneIndex, takt);
        const x = 88 + zi * 112;
        const fill = cell ? (WAGON_COLOR[cell.wagonId] ?? "#cbd5e0") : "#edf2f7";
        const badge = !cell ? "Tunggu" : cell.technical ? "Rawat" : shortWagonName(cell.wagonName);
        const pulse = sim.triggerCellId && cell?.id === sim.triggerCellId;
        const late = zoneDisrupted(sim, zoneIndex, takt);
        const stripe = crowded && cell && !cell.technical;
        return `<g class="${pulse ? "pulse" : ""}">
          <rect x="${x}" y="${y}" width="104" height="72" rx="8" fill="${fill}" fill-opacity="${cell ? 0.88 : 1}" stroke="${late ? "#9b2c2c" : "#1f2933"}" stroke-width="${late ? 2.4 : 1}"></rect>
          ${stripe ? `<path d="M${x} ${y + 72} L${x + 104} ${y}" stroke="#1a2332" stroke-opacity="0.25" stroke-width="8"></path>` : ""}
          <text x="${x + 10}" y="${y + 20}" font-size="12" font-weight="700" fill="${cell ? "#fff" : "#1a2332"}">${escapeHtml(ZONE_SHORT[zone])}</text>
          ${late ? `<rect x="${x + 48}" y="${y + 6}" width="50" height="16" rx="8" fill="#fff"></rect><text x="${x + 73}" y="${y + 18}" font-size="9" font-weight="800" fill="#9b2c2c" text-anchor="middle">Terlambat</text>` : ""}
          <rect x="${x + 8}" y="${y + 40}" width="88" height="22" rx="11" fill="#fff"></rect>
          <text x="${x + 14}" y="${y + 55}" font-size="10" font-weight="700" fill="#1a2332">${escapeHtml(badge)}</text>
        </g>`;
      }).join("");
      return `<text x="8" y="${y + 40}" font-size="13" font-weight="700">${FLOOR_LABEL[cycle]}</text>${cells}`;
    })
    .join("");
  return `<svg class="chart zone-map live-map" viewBox="0 0 660 310" role="img" aria-label="Peta zona hidup dengan gerbong aktif">${blocks}</svg>`;
}

export function histogram(profile: number[], peak: number): string {
  const n = Math.max(profile.length, 1);
  const w = Math.max(18, Math.min(28, 640 / n));
  const max = Math.max(peak, 1);
  const avg = profile.reduce((a, v) => a + v, 0) / n;
  const bars = profile
    .map((v, i) => {
      const h = (v / max) * 110;
      const x = 40 + i * w;
      return `<rect x="${x}" y="${140 - h}" width="${w - 4}" height="${h}" rx="3" fill="#2b6cb0"></rect>`;
    })
    .join("");
  const peakY = 140 - (peak / max) * 110;
  const avgY = 140 - (avg / max) * 110;
  return `<svg class="chart" viewBox="0 0 ${40 + n * w + 20} 168" role="img" aria-label="Histogram pekerja per takt">
    <line x1="36" y1="${peakY}" x2="${40 + n * w}" y2="${peakY}" stroke="#9b2c2c" stroke-dasharray="4 3"></line>
    <text x="40" y="${peakY - 4}" font-size="11" fill="#9b2c2c">Puncak ${formatNumber(peak, 1)}</text>
    <line x1="36" y1="${avgY}" x2="${40 + n * w}" y2="${avgY}" stroke="#2f855a" stroke-dasharray="3 3"></line>
    <text x="${40 + n * w - 90}" y="${avgY - 4}" font-size="11" fill="#2f855a">Rata-rata ${formatNumber(avg, 1)}</text>
    ${bars}
  </svg>`;
}

export function alignedHistogram(profile: number[], peak: number): string {
  const n = Math.max(profile.length, 1);
  const max = Math.max(peak, 1);
  const avg = profile.reduce((a, v) => a + v, 0) / n;
  const ticks = [max, max / 2, 0];
  const bars = profile
    .map((v, i) => {
      const h = (v / max) * 110;
      return `<div class="hbar" title="${formatNumber(v, 1)}" style="grid-row:1; grid-column:${i + 2}">
        <span class="hbar-val">${formatNumber(v, 1)}</span>
        <i style="height:${h}px"></i>
      </div>`;
    })
    .join("");
  const peakPx = (peak / max) * 110;
  const avgPx = (avg / max) * 110;
  return `<div class="hist-align" style="grid-template-columns: ${trainGridColumns(n)}">
    <div class="train-label hist-axis" style="grid-row:1; grid-column:1">
      <span>Pekerja</span>
      <span class="hist-ticks">${ticks.map((t) => `<em>${formatNumber(t, 1)}</em>`).join("")}</span>
    </div>
    <div class="hist-plot" style="grid-row:1; grid-column:2 / -1">
      <i class="href peak" style="bottom:${peakPx}px"></i>
      <i class="href avg" style="bottom:${avgPx}px"></i>
    </div>
    ${bars}
    <div class="hist-meta" style="grid-row:2; grid-column:2 / -1">Puncak ${formatNumber(peak, 1)} · Rata-rata ${formatNumber(avg, 1)}</div>
  </div>`;
}

export function rangeBar(min: number, mean: number, max: number): string {
  const hi = Math.max(max, 1);
  const x = (v: number) => 20 + (v / hi) * 280;
  return `<div class="range-block">
    <svg class="chart" viewBox="0 0 320 40" role="img" aria-label="Rentang hasil replikasi">
      <line x1="${x(min)}" y1="20" x2="${x(max)}" y2="20" stroke="#2b6cb0" stroke-width="8" stroke-linecap="round"></line>
      <circle cx="${x(mean)}" cy="20" r="7" fill="#c05621"></circle>
    </svg>
    <p class="range-summary">Min ${formatNumber(min, 0)} · Rata ${formatNumber(mean, 1)} · Maks ${formatNumber(max, 0)}</p>
  </div>`;
}

function dimmed(focusWagon: string | null, wagonId: string, technical: boolean): boolean {
  return Boolean(focusWagon && wagonId !== focusWagon && !(focusWagon === "cure" && technical));
}

export function trainPlan(
  plan: PlanSummary,
  focusWagon: string | null,
  selectedId: string | null,
): string {
  const taktCount = Math.max(...plan.cells.map((c) => c.taktStart + c.taktSpan), 1);
  let row = 2;
  const rows = CYCLES.flatMap((cycle) =>
    ZONES.map((zone) => {
      const cells = plan.cells.filter((c) => c.cycle === cycle && c.zone === zone);
      const currentRow = row;
      row += 1;
      const bars = cells
        .map((cell) => {
          const color = WAGON_COLOR[cell.wagonId] ?? "#718096";
          const dim = dimmed(focusWagon, cell.wagonId, cell.technical);
          const selected = selectedId === cell.id;
          return `<button class="train-cell ${cell.technical ? "hatch" : ""} ${dim ? "dim" : ""} ${selected ? "selected" : ""}"
            style="grid-row:${currentRow}; grid-column:${cell.taktStart + 2} / span ${cell.taktSpan}; background:${color}"
            data-inspect="${cell.id}" title="${escapeHtml(cell.wagonName)}">${escapeHtml(trainBarLabel(cell.technical, cell.wagonName))}</button>`;
        })
        .join("");
      return `<div class="train-label" style="grid-row:${currentRow}; grid-column:1">${FLOOR_LABEL[cycle]} · ${ZONE_SHORT[zone]}</div>${bars}`;
    }),
  ).join("");
  const heads = Array.from({ length: taktCount }, (_, i) => `<div class="train-head" style="grid-row:1; grid-column:${i + 2}">${i + 1}</div>`).join("");
  return `<div class="train" style="grid-template-columns: ${trainGridColumns(taktCount)}; grid-template-rows: auto repeat(15, auto)">
    <div class="train-label" style="grid-row:1; grid-column:1">Zona \\ Takt</div>${heads}${rows}
  </div>`;
}

function livePlacement(cell: SimCell, takt: number): { start: number; span: number; shifted: boolean } {
  const plannedEnd = cell.plannedStart + cell.plannedSpan;
  if (cell.actualStart === null) {
    return { start: cell.plannedStart, span: cell.plannedSpan, shifted: false };
  }
  const end = cell.actualFinish ?? Math.max(takt, cell.actualStart + 1);
  const span = Math.max(1, end - cell.actualStart);
  const shifted = cell.actualStart !== cell.plannedStart || (cell.actualFinish !== null && cell.actualFinish !== plannedEnd);
  return { start: cell.actualStart, span, shifted };
}

export function trainLive(
  sim: SimState,
  takt: number,
  focusWagon: string | null,
  selectedId: string | null,
): string {
  const taktCount = Math.max(
    sim.takt,
    ...sim.cells.map((c) => Math.max(c.plannedStart + c.plannedSpan, c.actualFinish ?? 0, (c.actualStart ?? 0) + c.plannedSpan)),
    1,
  ) + 2;
  let row = 2;
  const rows = CYCLES.flatMap((cycle) =>
    ZONES.map((zone) => {
      const cells = sim.cells.filter((c) => c.cycle === cycle && c.zone === zone);
      const currentRow = row;
      row += 1;
      const ordered = [...cells].sort((a, b) => a.wagonIndex - b.wagonIndex);
      let occupiedUntil = 0;
      const bars = ordered
        .map((cell) => {
          const color = WAGON_COLOR[cell.wagonId] ?? "#718096";
          const late = sim.triggerCellId === cell.id;
          const cascade =
            !late &&
            cell.status !== "selesai" &&
            takt >= cell.plannedStart + cell.plannedSpan &&
            cell.actualFinish === null;
          const done = cell.actualFinish !== null && cell.actualFinish <= takt;
          const active = cell.actualStart !== null && cell.actualStart <= takt && !done;
          const dim = dimmed(focusWagon, cell.wagonId, cell.technical);
          const place = livePlacement(cell, takt);
          const start = Math.max(place.start, occupiedUntil);
          occupiedUntil = start + place.span;
          const shifted = place.shifted || start !== cell.plannedStart;
          const ghost = shifted
            ? `<div class="train-ghost" style="grid-row:${currentRow}; grid-column:${cell.plannedStart + 2} / span ${cell.plannedSpan}" title="Slot rencana"></div>`
            : "";
          return `${ghost}<button class="train-cell ${cell.technical ? "hatch" : ""} ${done ? "done" : ""} ${active ? "active" : ""} ${late ? "late" : ""} ${cascade ? "cascade" : ""} ${dim ? "dim" : ""} ${selectedId === cell.id ? "selected" : ""}"
            style="grid-row:${currentRow}; grid-column:${start + 2} / span ${place.span}; background:${color}; z-index:${2 + cell.wagonIndex}"
            data-inspect="${cell.id}">${done ? "✓" : escapeHtml(trainBarLabel(cell.technical, cell.wagonName))}</button>`;
        })
        .join("");
      return `<div class="train-label" style="grid-row:${currentRow}; grid-column:1">${FLOOR_LABEL[cycle]} · ${ZONE_SHORT[zone]}</div>${bars}`;
    }),
  ).join("");
  const heads = Array.from({ length: taktCount }, (_, i) => `<div class="train-head ${i + 1 === takt ? "now" : ""}" style="grid-row:1; grid-column:${i + 2}">${i + 1}</div>`).join("");
  return `<div class="train live" style="grid-template-columns: ${trainGridColumns(taktCount)}; grid-template-rows: auto repeat(15, auto)">
    <div class="train-label" style="grid-row:1; grid-column:1">Zona \\ Takt</div>${heads}${rows}
    <div class="now-line" style="grid-column:${Math.max(takt, 1) + 1}; grid-row:1 / span 16"></div>
  </div>`;
}
