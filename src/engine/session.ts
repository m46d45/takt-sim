import { CONFIGS } from "./labour";
import { evaluateMacro } from "./macro";
import { canOpen } from "./gates";
import { createSim, runUntilPause, stepSim } from "./simulate";
import { buildPlan } from "./takt";
import { defaultParams } from "./defaults";
import type { Commitment, Mode, Params, ScenarioId, Session, WagonConfigId } from "./types";

export const DEFAULT_ZONE_NOTE =
  "Zona tangga lebih berat dan zona tengah lebih ringan. Penyimpangan diterima untuk latihan takt.";
export const DEFAULT_WAGON_NOTE =
  "Pengecoran selesai lebih cepat dari satu takt karena volume beton kecil. Pemanfaatan rendah diterima untuk latihan.";
export const DEFAULT_SEQUENCE_NOTE =
  "Urutan latihan diterima: lantai berikutnya boleh mulai sebelum pengerasan 7 hari selesai, dengan catatan teknis reshoring.";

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
