export type CycleName = "Lantai 2" | "Lantai 3" | "Atap";
export type ZoneCode = "U1" | "U2" | "Tangga" | "U3" | "U4";
export type WagonConfigId = "K0" | "K3" | "K4";
export type Mode = "workshop" | "lanjutan";
export type ScenarioId = "P0" | "P1" | "P2";
export type HandoverKind = "parsial" | "penuh";
export type ActionCode = "TK1a" | "TK1b" | "TK3" | "TK4" | "TK5" | "TK6";
export type DisturbanceCode = "G1" | "G2" | "G3" | "G4";
export type ProductivitySource = "AHSP" | "tim" | "terukur";
export type StatusLabel = "ASUMSI" | "BERBASIS STANDAR" | "TURUNAN" | "KEPUTUSAN" | "KONVENSI";

export const CYCLES: CycleName[] = ["Lantai 2", "Lantai 3", "Atap"];
export const ZONES: ZoneCode[] = ["U1", "U2", "Tangga", "U3", "U4"];

export interface Rho {
  kolom: number;
  balok: number;
  pelat: number;
  tangga: number;
}

export interface Geometry {
  bay_x: number;
  span_AB: number;
  span_BC: number;
  H: number;
  col: number;
  b_beam: number;
  h_B1: number;
  h_B2: number;
  h_B3: number;
  h_B4: number;
  h_Bs: number;
  ts_floor: number;
  ts_gallery: number;
  ts_roof: number;
  n_riser: number;
  tread: number;
  flight_w: number;
  waist: number;
  landing_depth: number;
  landing_t: number;
  stair_cycles: [number, number, number];
  rho: Rho;
}

export interface AhspItem {
  kode: string;
  nama: string;
  satuan: string;
  L: [number, number, number, number];
}

export type AhspKey =
  | "bekisting"
  | "bongkar"
  | "besi_pelat"
  | "besi_kolbal"
  | "besi_semi"
  | "cor";

export interface CellQuantity {
  n_kolom: number;
  kolom_m3: number;
  kolom_form: number;
  balok_m3: number;
  balok_form: number;
  pelat_m3: number;
  pelat_form: number;
  tangga_m3: number;
  tangga_form: number;
  kolom_kg: number;
  balok_kg: number;
  pelat_kg: number;
  tangga_kg: number;
  luas_zona: number;
}

export type ActivityId =
  | "bekisting_kolom"
  | "bekisting_balok"
  | "bekisting_pelat"
  | "bekisting_tangga"
  | "besi_kolom"
  | "besi_balok"
  | "besi_pelat"
  | "besi_tangga"
  | "cor_kolom"
  | "cor_balok"
  | "cor_pelat"
  | "cor_tangga"
  | "bongkar_kolom"
  | "bongkar_balok"
  | "bongkar_pelat"
  | "bongkar_tangga";

export interface WagonDef {
  id: string;
  name: string;
  items: ActivityId[];
  technical: boolean;
}

export interface Params {
  geometry: Geometry;
  oh_hours: number;
  s_min: number;
  delta: number;
  eta_min: number;
  semi_frac: number;
  curing_days: number;
  tau: number;
  u_min: number;
  theta_ahsp: number;
  lambda_l: number;
  d_l: number;
  k_min: number;
  theta: number;
  delta_siaga: number;
  jeda_siaga: number;
  jeda_mobilisasi: number;
  jeda_susun: number;
  m: number;
  m_mob: number;
  wage: number | null;
  dice_lo: number;
  dice_hi: number;
  dice_c0: number;
  seed: number;
  replications: number;
  T: number;
  wagonConfig: WagonConfigId;
  g: number;
  handover: HandoverKind;
  d_total: number | null;
  s2_W: number;
  s2_Z: number;
  s2_T: number;
  s2_start: number;
  s1_start: number;
  buffer_takt: number;
  hold_takt: number;
  zones_independent: boolean;
  p_g1: number;
  p_g2: number;
  p_g3: number;
  p_g4: number;
  use_dice: boolean;
}

export interface ParamMeta {
  key: string;
  label: string;
  status: StatusLabel;
  unit: string;
}

export interface CrewInfo {
  heads: number;
  output: number;
  base: number;
}

export interface Commitment {
  wagonId: string;
  heads: number;
  outputFactor: number;
  source: "tim" | "pernyataan" | "uji pertama" | "AHSP";
  acceptedAhsp: boolean;
}

export interface ZoneBalanceRow {
  cycle: CycleName;
  zone: ZoneCode;
  wd: number;
  mean: number;
  deviation: number;
  flag: "lebih" | "kurang" | "seimbang";
  area: number;
}

export interface FeasibilityCell {
  cycle: CycleName;
  zone: ZoneCode;
  wagonId: string;
  wagonName: string;
  d1: number;
  heads: number;
  nMax: number;
  n: number | null;
  people: number | null;
  feasible: boolean;
  reason: string;
}

export interface PlanCell {
  id: string;
  wagonId: string;
  wagonName: string;
  technical: boolean;
  cycle: CycleName;
  zone: ZoneCode;
  zoneIndex: number;
  wagonIndex: number;
  taktStart: number;
  taktSpan: number;
  d1: number;
  n: number;
  heads: number;
  durationDays: number;
  utilization: number;
  quantityFactor: number;
}

export interface PlanSummary {
  T: number;
  Z: number;
  W: number;
  crewedWagons: number;
  curingSlots: number;
  D: number;
  N: number;
  peak: number;
  profile: number[];
  hokTotal: number;
  hokWork: number;
  utilization: number;
  deadlineGap: number | null;
  feasible: boolean;
  cells: PlanCell[];
  crews: Record<string, number>;
  s_min: number;
}

export interface MacroResult {
  s1: { W: number; Z: number; T: number; D: number; start: number; finish: number };
  s2: { W: number; Z: number; T: number; D: number; start: number; finish: number };
  building: number;
  handoverOk: boolean;
  handoverMinStart: number;
  deadlineOk: boolean;
  warnings: string[];
}

export interface GateItem {
  stage: number;
  code: string;
  pass: boolean;
  message: string;
}

export interface PreDraw {
  zoneIndex: number;
  wagonIndex: number;
  dice: number;
  phi: number;
  uG1: number;
  uG2: number;
  uG3: number;
  uG4: number;
}

export interface Disturbance {
  code: DisturbanceCode;
  cellId: string;
  announceTakt: number;
  detail: string;
  crewDelta: number;
  materialDelayTakt: number;
  quantityFactor: number;
}

export interface SimCell {
  id: string;
  wagonId: string;
  wagonName: string;
  technical: boolean;
  cycle: CycleName;
  zone: ZoneCode;
  zoneIndex: number;
  wagonIndex: number;
  plannedStart: number;
  plannedSpan: number;
  baseWorkDays: number;
  quantityFactor: number;
  n: number;
  heads: number;
  phi: number;
  absent: number;
  materialReadyTakt: number;
  actualStart: number | null;
  actualFinish: number | null;
  remaining: number;
  status: "belum" | "berjalan" | "selesai";
  usedBuffer: boolean;
  forcedWorkshopFinish: boolean;
  workingTakts: number;
}

export interface PendingEffect {
  atTakt: number;
  cellId: string;
  kind: "tambah-regu" | "tahan" | "susun";
  deltaCrews: number;
  holdTakt: number;
}

export interface ActionRecord {
  code: ActionCode;
  cellId: string;
  disturbance: DisturbanceCode | null;
  takt: number;
  costHok: number;
  delayTakt: number;
  note: string;
  exceededDensity: boolean;
}

export interface ControlFeedback {
  cellId: string;
  cellLabel: string;
  action: ActionCode;
  disturbance: DisturbanceCode | null;
  reason: string;
  cellEffect: string;
  flowEffect: string;
  resourceEffect: string;
  costHok: number;
}

export interface TaktMetric {
  takt: number;
  day: number;
  deviationDays: number;
  onTimeRatio: number;
  wip: number;
  cycleTimeMean: number | null;
  throughput: number;
  hokUsed: number;
  hokAction: number;
  hokWaitingSaved: number;
  workersActive?: number;
}

export interface SimState {
  takt: number;
  cells: SimCell[];
  paused: boolean;
  finished: boolean;
  triggerCellId: string | null;
  history: TaktMetric[];
  hokUsed: number;
  hokAction: number;
  hokWaitingSaved: number;
  log: string[];
  pending: PendingEffect[];
  actions: ActionRecord[];
  disturbances: Disturbance[];
  measured: Record<string, number[]>;
  seed: number;
  draws: PreDraw[];
  resolvedTriggers: string[];
  simplifiedSequence: boolean;
  autoCascade: boolean;
  bufferRemaining: number;
}

export interface MetricBundle {
  deviationDays: number;
  onTimeRatio: number;
  wip: number;
  cycleTimeMean: number | null;
  throughputLast: number;
  hokUsed: number;
  hokAction: number;
  hokWaitingSaved: number;
  peakWorkers: number | null;
  costRp: number | null;
  finishDay: number;
  plannedDay: number;
}

export interface ReplicationStats {
  seeds: number[];
  finishDays: number[];
  mean: number;
  stdev: number;
  min: number;
  max: number;
  onTimeMean: number;
}

export interface Session {
  mode: Mode;
  scenario: ScenarioId;
  params: Params;
  caseLoaded: boolean;
  systemsDefined: boolean;
  zoneNote: string;
  wagonNote: string;
  sequenceNote: string;
  predictedBottleneckWagonId: string;
  predictedCascade: "" | "ya" | "tidak";
  alternativeReasonTags: string[];
  alternativeNote: string;
  alternativeSaveNotice: string;
  reflectionNote: string;
  controlReplay: SimState | null;
  controlFeedback: ControlFeedback | null;
  controlAttempts: ControlFeedback[];
  commitments: Record<string, Commitment>;
  selectedAlternativeId: string | null;
  alternatives: Alternative[];
  baselineLocked: boolean;
  bufferRecorded: boolean;
  materialRecorded: boolean;
  currentStage: number;
  sim: SimState | null;
  jumpWarnings: string[];
  autoCascade: boolean;
}

export interface Alternative {
  id: string;
  name: string;
  T: number;
  wagonConfig: WagonConfigId;
  s_min: number;
  buffer_takt: number;
  outputFactors?: Record<string, number>;
  summary: PlanSummary;
}
