import { CONFIGS } from "./labour";
import { evaluateMacro } from "./macro";
import { canOpen } from "./gates";
import { createSim, runUntilPause, stepSim } from "./simulate";
import { buildPlan } from "./takt";
import { defaultParams } from "./defaults";
import type {
  ActionCode,
  Commitment,
  DisturbanceCode,
  Mode,
  Params,
  ScenarioId,
  Session,
  SimState,
  WagonConfigId,
} from "./types";

export const PERSISTED_VIEW_SCHEMA_VERSION = 1;
export const DEFAULT_ZONE_NOTE =
  "Zona tangga lebih berat dan zona tengah lebih ringan. Penyimpangan diterima untuk latihan takt.";
export const DEFAULT_WAGON_NOTE =
  "Pengecoran selesai lebih cepat dari satu takt karena volume beton kecil. Pemanfaatan rendah diterima untuk latihan.";
export const DEFAULT_SEQUENCE_NOTE =
  "Urutan latihan diterima: lantai berikutnya boleh mulai sebelum pengerasan 7 hari selesai, dengan catatan teknis reshoring.";

export type PersistedPathway = "penuh" | "rancang" | "gangguan";
export type PersistedPhase = 1 | 2 | 3 | 4;

export interface PersistedView {
  schemaVersion: number;
  session: Session;
  phase: PersistedPhase;
  pathway: PersistedPathway;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function matchesTemplate(value: unknown, template: unknown): boolean {
  if (typeof template === "number") return isFiniteNumber(value);
  if (typeof template === "string") return typeof value === "string";
  if (typeof template === "boolean") return typeof value === "boolean";
  if (template === null) return value === null || isFiniteNumber(value);
  if (Array.isArray(template)) {
    return Array.isArray(value) &&
      value.length === template.length &&
      template.every((item, index) => matchesTemplate(value[index], item));
  }
  if (!isRecord(template) || !isRecord(value)) return false;
  return Object.entries(template).every(
    ([key, expected]) => Object.hasOwn(value, key) && matchesTemplate(value[key], expected),
  );
}

function isParams(value: unknown): value is Params {
  if (!isRecord(value) || !matchesTemplate(value, defaultParams())) return false;
  if (
    value.wagonConfig !== "K4" &&
    value.wagonConfig !== "K3" &&
    value.wagonConfig !== "K0"
  ) {
    return false;
  }
  if (
    value.handover !== "penuh" &&
    value.handover !== "parsial"
  ) {
    return false;
  }
  const geometry = value.geometry;
  if (!isRecord(geometry) || !isFiniteNumber(geometry.n_riser)) return false;
  if (
    !isFiniteNumber(value.s_min) || value.s_min <= 0 ||
    !isFiniteNumber(value.eta_min) || value.eta_min <= 0 ||
    !isFiniteNumber(value.dice_c0) || value.dice_c0 <= 0 ||
    !isFiniteNumber(value.T) || value.T <= 0 ||
    !isFiniteNumber(value.s2_W) || value.s2_W <= 0 ||
    !isFiniteNumber(value.s2_Z) || value.s2_Z <= 0 ||
    !isFiniteNumber(value.s2_T) || value.s2_T <= 0 ||
    !isFiniteNumber(value.replications) || !Number.isInteger(value.replications) || value.replications < 1 ||
    !isFiniteNumber(value.seed) || !Number.isInteger(value.seed) ||
    !isFiniteNumber(value.dice_lo) || !isFiniteNumber(value.dice_hi) || value.dice_hi < value.dice_lo
  ) {
    return false;
  }
  return ["p_g1", "p_g2", "p_g3", "p_g4"].every(
    (key) => isFiniteNumber(value[key]) && value[key] >= 0 && value[key] <= 1,
  ) && geometry.n_riser > 0;
}

function isCycle(value: unknown): boolean {
  return value === "Lantai 2" || value === "Lantai 3" || value === "Atap";
}

function isZone(value: unknown): boolean {
  return value === "U1" || value === "U2" || value === "Tangga" || value === "U3" || value === "U4";
}

function isActionCode(value: unknown): value is ActionCode {
  return value === "TK1a" || value === "TK1b" || value === "TK3" ||
    value === "TK4" || value === "TK5" || value === "TK6";
}

function isDisturbanceCode(value: unknown): value is DisturbanceCode {
  return value === "G1" || value === "G2" || value === "G3" || value === "G4";
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function hasFiniteNumbers(value: Record<string, unknown>, keys: string[]): boolean {
  return keys.every((key) => isFiniteNumber(value[key]));
}

function isSimCell(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" &&
    typeof value.wagonId === "string" &&
    typeof value.wagonName === "string" &&
    typeof value.technical === "boolean" &&
    isCycle(value.cycle) &&
    isZone(value.zone) &&
    hasFiniteNumbers(value, [
      "zoneIndex", "wagonIndex", "plannedStart", "plannedSpan", "baseWorkDays",
      "quantityFactor", "n", "heads", "phi", "absent", "materialReadyTakt",
      "remaining", "workingTakts",
    ]) &&
    (value.actualStart === null || isFiniteNumber(value.actualStart)) &&
    (value.actualFinish === null || isFiniteNumber(value.actualFinish)) &&
    (value.status === "belum" || value.status === "berjalan" || value.status === "selesai") &&
    typeof value.usedBuffer === "boolean" &&
    typeof value.forcedWorkshopFinish === "boolean";
}

function isMetric(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return hasFiniteNumbers(value, [
    "takt", "day", "deviationDays", "onTimeRatio", "wip", "throughput",
    "hokUsed", "hokAction", "hokWaitingSaved",
  ]) &&
    (value.cycleTimeMean === null || isFiniteNumber(value.cycleTimeMean)) &&
    (value.workersActive === undefined || isFiniteNumber(value.workersActive));
}

function isSimState(value: unknown): value is SimState {
  if (!isRecord(value)) return false;
  const measured = value.measured;
  return isFiniteNumber(value.takt) &&
    Array.isArray(value.cells) && value.cells.every(isSimCell) &&
    typeof value.paused === "boolean" &&
    typeof value.finished === "boolean" &&
    (value.triggerCellId === null || typeof value.triggerCellId === "string") &&
    Array.isArray(value.history) && value.history.every(isMetric) &&
    hasFiniteNumbers(value, ["hokUsed", "hokAction", "hokWaitingSaved", "seed"]) &&
    isStringArray(value.log) &&
    Array.isArray(value.pending) && value.pending.every((item) => {
      if (!isRecord(item)) return false;
      return isFiniteNumber(item.atTakt) &&
        typeof item.cellId === "string" &&
        (item.kind === "tambah-regu" || item.kind === "tahan" || item.kind === "susun") &&
        hasFiniteNumbers(item, ["deltaCrews", "holdTakt"]);
    }) &&
    Array.isArray(value.actions) && value.actions.every((item) => {
      if (!isRecord(item)) return false;
      return isActionCode(item.code) &&
        typeof item.cellId === "string" &&
        (item.disturbance === null || isDisturbanceCode(item.disturbance)) &&
        hasFiniteNumbers(item, ["takt", "costHok", "delayTakt"]) &&
        typeof item.note === "string" &&
        typeof item.exceededDensity === "boolean";
    }) &&
    Array.isArray(value.disturbances) && value.disturbances.every((item) => {
      if (!isRecord(item)) return false;
      return isDisturbanceCode(item.code) &&
        typeof item.cellId === "string" &&
        hasFiniteNumbers(item, ["announceTakt", "crewDelta", "materialDelayTakt", "quantityFactor"]) &&
        typeof item.detail === "string";
    }) &&
    isRecord(measured) &&
    Object.values(measured).every(
      (series) => Array.isArray(series) && series.every(isFiniteNumber),
    ) &&
    Number.isInteger(value.seed) &&
    Array.isArray(value.draws) && value.draws.every(
      (item) => isRecord(item) && hasFiniteNumbers(item, [
        "zoneIndex", "wagonIndex", "dice", "phi", "uG1", "uG2", "uG3", "uG4",
      ]),
    ) &&
    isStringArray(value.resolvedTriggers) &&
    typeof value.simplifiedSequence === "boolean" &&
    typeof value.autoCascade === "boolean" &&
    (value.bufferRemaining === undefined || isFiniteNumber(value.bufferRemaining));
}

function isControlFeedback(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.cellId === "string" &&
    typeof value.cellLabel === "string" &&
    isActionCode(value.action) &&
    (value.disturbance === null || isDisturbanceCode(value.disturbance)) &&
    typeof value.reason === "string" &&
    typeof value.cellEffect === "string" &&
    typeof value.flowEffect === "string" &&
    typeof value.resourceEffect === "string" &&
    isFiniteNumber(value.costHok);
}

function isPlanCell(value: unknown): boolean {
  return isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.wagonId === "string" &&
    typeof value.wagonName === "string" &&
    typeof value.technical === "boolean" &&
    isCycle(value.cycle) &&
    isZone(value.zone) &&
    hasFiniteNumbers(value, [
      "zoneIndex", "wagonIndex", "taktStart", "taktSpan", "d1", "n",
      "heads", "durationDays", "utilization", "quantityFactor",
    ]);
}

function isPlanSummary(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return hasFiniteNumbers(value, [
    "T", "Z", "W", "crewedWagons", "curingSlots", "D", "N", "peak",
    "hokTotal", "hokWork", "utilization", "s_min",
  ]) &&
    Array.isArray(value.profile) && value.profile.every(isFiniteNumber) &&
    (value.deadlineGap === null || isFiniteNumber(value.deadlineGap)) &&
    typeof value.feasible === "boolean" &&
    Array.isArray(value.cells) && value.cells.every(isPlanCell) &&
    isRecord(value.crews) && Object.values(value.crews).every(isFiniteNumber);
}

function isAlternative(value: unknown): boolean {
  if (!isRecord(value) || !isPlanSummary(value.summary)) return false;
  return typeof value.id === "string" &&
    typeof value.name === "string" &&
    isFiniteNumber(value.T) &&
    (value.wagonConfig === "K4" || value.wagonConfig === "K3" || value.wagonConfig === "K0") &&
    isFiniteNumber(value.s_min) &&
    isFiniteNumber(value.buffer_takt) &&
    (value.outputFactors === undefined ||
      (isRecord(value.outputFactors) && Object.values(value.outputFactors).every(isFiniteNumber)));
}

function isSession(value: unknown): value is Session {
  if (!isRecord(value)) return false;
  const params = value.params;
  if (!isParams(params)) return false;
  const commitments = value.commitments;
  if (!isRecord(commitments)) return false;
  const validCommitments = Object.entries(commitments).every(([id, item]) => {
    if (!isRecord(item)) return false;
    return item.wagonId === id &&
      CONFIGS[params.wagonConfig].wagons.some((wagon) => wagon.id === id) &&
      isFiniteNumber(item.heads) && item.heads >= 0 &&
      isFiniteNumber(item.outputFactor) && item.outputFactor > 0 &&
      (item.source === "tim" || item.source === "pernyataan" || item.source === "uji pertama" || item.source === "AHSP") &&
      typeof item.acceptedAhsp === "boolean";
  });
  return (value.mode === "workshop" || value.mode === "lanjutan") &&
    (value.scenario === "P0" || value.scenario === "P1" || value.scenario === "P2") &&
    typeof value.caseLoaded === "boolean" &&
    typeof value.systemsDefined === "boolean" &&
    typeof value.zoneNote === "string" &&
    typeof value.wagonNote === "string" &&
    typeof value.sequenceNote === "string" &&
    typeof value.predictedBottleneckWagonId === "string" &&
    (value.predictedCascade === "" || value.predictedCascade === "ya" || value.predictedCascade === "tidak") &&
    isStringArray(value.alternativeReasonTags) &&
    typeof value.alternativeNote === "string" &&
    typeof value.alternativeSaveNotice === "string" &&
    typeof value.reflectionNote === "string" &&
    (value.controlReplay === null || isSimState(value.controlReplay)) &&
    (value.controlFeedback === null || isControlFeedback(value.controlFeedback)) &&
    Array.isArray(value.controlAttempts) && value.controlAttempts.every(isControlFeedback) &&
    validCommitments &&
    (value.selectedAlternativeId === null || typeof value.selectedAlternativeId === "string") &&
    Array.isArray(value.alternatives) && value.alternatives.every(isAlternative) &&
    typeof value.baselineLocked === "boolean" &&
    typeof value.bufferRecorded === "boolean" &&
    typeof value.materialRecorded === "boolean" &&
    isFiniteNumber(value.currentStage) && Number.isInteger(value.currentStage) &&
    (value.sim === null || isSimState(value.sim)) &&
    isStringArray(value.jumpWarnings) &&
    typeof value.autoCascade === "boolean";
}

function isPersistedPhase(value: unknown): value is PersistedPhase {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

function isPersistedPathway(value: unknown): value is PersistedPathway {
  return value === "penuh" || value === "rancang" || value === "gangguan";
}

export function parsePersistedView(raw: string | null): PersistedView | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !isRecord(value) ||
    value.schemaVersion !== PERSISTED_VIEW_SCHEMA_VERSION ||
    !isSession(value.session) ||
    !isPersistedPhase(value.phase) ||
    !isPersistedPathway(value.pathway)
  ) {
    return null;
  }
  return {
    schemaVersion: PERSISTED_VIEW_SCHEMA_VERSION,
    session: value.session,
    phase: value.phase,
    pathway: value.pathway,
  };
}

function ahspCommitments(config: WagonConfigId): Record<string, Commitment> {
  const out: Record<string, Commitment> = {};
  for (const wagon of CONFIGS[config].wagons) {
    out[wagon.id] = {
      wagonId: wagon.id,
      heads: 0,
      outputFactor: 1,
      source: "AHSP",
      acceptedAhsp: true,
    };
  }
  return out;
}

function withHandoverStart(params: Params): Params {
  const macro = evaluateMacro(params, true);
  return { ...params, s2_start: Math.ceil(macro.handoverMinStart) };
}

export function createSession(mode: Mode, scenario: ScenarioId): Session {
  let params = defaultParams();
  if (mode === "lanjutan") params = { ...params, use_dice: true, replications: 5 };
  const session: Session = {
    mode,
    scenario,
    params,
    caseLoaded: false,
    systemsDefined: false,
    zoneNote: "",
    wagonNote: "",
    sequenceNote: "",
    predictedBottleneckWagonId: "",
    predictedCascade: "",
    alternativeReasonTags: [],
    alternativeNote: "",
    alternativeSaveNotice: "",
    reflectionNote: "",
    controlReplay: null,
    controlFeedback: null,
    controlAttempts: [],
    commitments: {},
    selectedAlternativeId: null,
    alternatives: [],
    baselineLocked: false,
    bufferRecorded: false,
    materialRecorded: false,
    currentStage: 0,
    sim: null,
    jumpWarnings: [],
    autoCascade: mode === "workshop",
  };
  if (scenario === "P0") return session;

  session.systemsDefined = true;
  session.caseLoaded = true;
  session.params = withHandoverStart(params);
  session.commitments = ahspCommitments(session.params.wagonConfig);
  if (scenario === "P1") {
    session.currentStage = 1;
    return session;
  }
  session.zoneNote = DEFAULT_ZONE_NOTE;
  session.wagonNote = DEFAULT_WAGON_NOTE;
  session.currentStage = 4;
  return session;
}

export function createV2Session(mode: Mode, scenario: ScenarioId): Session {
  const loaded = createSession(mode, scenario === "P0" ? "P1" : scenario);
  const session: Session = {
    ...loaded,
    scenario,
    caseLoaded: true,
    systemsDefined: true,
    zoneNote: loaded.zoneNote || DEFAULT_ZONE_NOTE,
    wagonNote: loaded.wagonNote || DEFAULT_WAGON_NOTE,
    commitments: Object.keys(loaded.commitments).length > 0 ? loaded.commitments : ahspCommitments(loaded.params.wagonConfig),
    bufferRecorded: true,
    currentStage: scenario === "P2" ? 4 : scenario === "P1" ? 3 : 0,
  };
  session.params = withHandoverStart(session.params);
  if (scenario === "P2") {
    session.sequenceNote = DEFAULT_SEQUENCE_NOTE;
    session.baselineLocked = true;
    return startExecution(session);
  }
  return session;
}

export function openStage(session: Session, stage: number): Session {
  const gate = canOpen(session, stage);
  if (!gate.ok) return { ...session, jumpWarnings: gate.warnings };
  return { ...session, currentStage: stage, jumpWarnings: gate.warnings };
}

export function startExecution(session: Session): Session {
  const simplified = session.sequenceNote.trim().length >= 8;
  const sim = createSim(
    session.params,
    session.mode,
    session.commitments,
    session.params.seed,
    simplified,
    session.autoCascade,
  );
  return {
    ...session,
    sim,
    currentStage: 7,
    baselineLocked: true,
    controlReplay: null,
    controlFeedback: null,
    controlAttempts: [],
  };
}

export function advanceOne(session: Session): Session {
  if (!session.sim) return session;
  const sim = stepSim(session.sim, session.params, session.mode);
  return { ...session, sim, currentStage: sim.paused ? 8 : 7 };
}

export function advanceUntilPause(session: Session): Session {
  if (!session.sim) return session;
  const sim = runUntilPause(session.sim, session.params, session.mode);
  return { ...session, sim, currentStage: sim.paused ? 8 : 7 };
}

export function setAutoCascade(session: Session, autoCascade: boolean): Session {
  const sim = session.sim ? { ...session.sim, autoCascade } : null;
  if (sim?.paused && sim.triggerCellId && autoCascade) {
    const own = sim.disturbances.some((d) => d.cellId === sim.triggerCellId);
    if (!own) {
      sim.resolvedTriggers = [...sim.resolvedTriggers, sim.triggerCellId];
      sim.paused = false;
      sim.triggerCellId = null;
      sim.log = [...sim.log, "Efek rambat dilanjutkan secara otomatis. Deviasi tetap tercatat."];
    }
  }
  return { ...session, autoCascade, sim, currentStage: sim?.paused ? 8 : session.currentStage };
}

export function replayControlPoint(session: Session): Session {
  if (!session.controlReplay) return session;
  const sim = structuredClone(session.controlReplay);
  return { ...session, sim, controlFeedback: null, currentStage: sim.paused ? 8 : session.currentStage };
}

export function makeAlternative(session: Session, name: string): Session {
  const outputFactors = Object.fromEntries(
    CONFIGS[session.params.wagonConfig].wagons.map((wagon) => [
      wagon.id,
      session.commitments[wagon.id]?.outputFactor ?? 1,
    ]),
  );
  const alreadySaved = session.alternatives.some((alternative) => {
    const savedFactors = alternative.outputFactors;
    if (
      alternative.T !== session.params.T ||
      alternative.wagonConfig !== session.params.wagonConfig ||
      alternative.s_min !== session.params.s_min ||
      alternative.buffer_takt !== session.params.buffer_takt ||
      !savedFactors
    ) {
      return false;
    }
    const savedIds = Object.keys(savedFactors).sort();
    const currentIds = Object.keys(outputFactors).sort();
    return savedIds.length === currentIds.length &&
      savedIds.every((id, index) => id === currentIds[index] && savedFactors[id] === outputFactors[id]);
  });
  if (alreadySaved) {
    return { ...session, alternativeSaveNotice: "Alternatif dengan pengaturan ini sudah tersimpan." };
  }
  const summary = buildPlan(session.params, session.commitments);
  const id = `alt-${session.alternatives.length + 1}`;
  return {
    ...session,
    alternativeSaveNotice: "",
    alternatives: [
      ...session.alternatives,
      {
        id,
        name,
        T: session.params.T,
        wagonConfig: session.params.wagonConfig,
        s_min: session.params.s_min,
        buffer_takt: session.params.buffer_takt,
        outputFactors,
        summary,
      },
    ],
  };
}
