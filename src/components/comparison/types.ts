import type { PowerParts, ReviewSwitches, RuleProfile, RunOptions } from "./rulePool.ts";
import type { BomLookup } from "./bomLookup.ts";

export interface ProgressDetail {
  step: 1 | 2 | 3 | 4 | 5;
  percent: number;
  sides: { label: string; page: number; pages: number; phase: "read" | "check" }[];
  message: string;
}
export interface InputEntry { name: string; size: number; sha256: string }
export type InputManifest = Record<"a" | "b", { files: Record<string, InputEntry> }>;
export interface DowngradeSnapshot {
  downgrade_version?: number;
  not_listed?: Partial<Record<"TP" | "Coupon", number>>;
  switches?: ReviewSwitches;
  tp?: { schema: number; regex: string; refdes: string[] };
  coupon?: { schema: number; excludable: string[]; a: string[]; b: string[]; [field: string]: unknown };
  /** Since engine 0.5.4 (desktop v0.5.2): Power parts are listed as INFO with the mark Power. Absent in older runs. */
  power?: PowerSnapshot;
}
/** downgrade.power_block: the pattern, the part / BOM rules, the pattern per protected rule and the switches of the compare. */
export interface PowerSnapshot {
  schema?: number; regex: string; part_rules: string[]; protected?: Record<string, string>; keep?: string[];
  part_review?: boolean; net_review?: boolean; scope?: string;
  protected_by_scope?: Record<string, Record<string, string>>;
}
export interface RulePoolSummary {
  profile: { id: string; name: string; revision: number; sha256: string };
  total: number; enabled: number; hidden: number; yaml_off: number; catalog_version: string;
  gaps: { id: string; scope: string; gap: string; rules: string[]; hash: string }[];
  hidden_rules: { rule: string; name: string; findings: number }[];
  yaml_off_rules: { rule: string; name: string; by: string }[];
  force_on?: {
    effective: { switch: string; rules: string[]; produced: number; reviewed: number; hidden_rules: string[] }[];
    not_effective: { switch: string; why: string; value: unknown }[];
    effective_config_sha: string;
  };
  findings_before?: number; findings_hidden?: number;
}
/** The compare-time value and, when available, all findings and rows for the opposite value. */
export type LiveVariant = { on: boolean; why: string } & ({ ok: false } | {
  ok: true; rows: TrackRow[]; findings: Record<string, unknown>[]; findingWording: FindingWording[];
});
export interface Engine051 {
  liveVariants?: Partial<Record<"gp" | "pc", LiveVariant>>;
  ruleFileSkip?: boolean;
  ruleFile?: {
    file?: { version?: string; file_sha256?: string; sha256?: string; loaded?: boolean; rules?: number };
    catalog?: Record<string, unknown>[];
    tunes?: Record<string, unknown>[];
    [field: string]: unknown;
  };
  /** Desktop run id, shared with the viewer and the BOM snapshot. */
  runId: string;
  /** Selected inputs by side and role. No temporary directories. */
  manifest: InputManifest;
  /** Entire design populations, including components without findings. */
  refdes: Record<"a" | "b", string[]>;
  inputNotes: { lines: string[]; alerts: string[]; skuAlert: string };
  downgradeSnapshot: DowngradeSnapshot;
  gpSuffix: Record<string, unknown> | null;
  rulePool: RulePoolSummary;
  /** null represents the built-in comparison without a personal profile. */
  settings: RuleProfile | null;
  powerParts: PowerParts;
}
export interface BomExportRequest extends RunOptions {
  bomLookup: BomLookup;
  /** Visible rows followed by heldRows, in original order. */
  rows: TrackRow[];
  engine051?: Engine051;
  name?: string;
}
export interface TrackerOptions { switches?: ReviewSwitches; engine051?: Engine051; generated?: string }
/** At the root of run/single requests. Existing string-only callbacks still receive the message. */
export interface RunProgressOptions { structuredProgress?: boolean }
export type InputRole = "pstxnet" | "pstxprt" | "pstchip" | "bom" | "dsn" | "pdf" | "i2c_declared";

export interface InputFile { path: string; bytes: ArrayBuffer | Blob }

export interface ToolWording { tag: string; title: string; detail: string }
export interface FindingWording extends ToolWording { index: number }
export interface RunSource { a: string; b: string; generated: string }

export interface RevisionInventory {
  files: File[];
  roles: Record<InputRole, File[]>;
  ignored: number;
  totalBytes: number;
}

export interface TrackRow {
  links?: [string, string[]];
  /** Severity before the TP or Coupon switch, and the reason for any change. */
  toolSeverity?: string;
  dgReason?: "" | "TP" | "Coupon" | "Power";
  /** Complete component list for rules with truncated display evidence. */
  refdesAll?: string[];
  /** review_store.fingerprint of the original engineering statement. */
  fingerprint?: string;
  verdict?: string;
  verdict_reasons?: Record<string, unknown>[];
  key: string;
  gid: string;
  category: string;
  rule: string;
  severity: string;
  status: string;
  page: number | null;
  page_title: string;
  refdes: string[];
  pins: string[];
  nets: string[];
  title: string;
  detail: string;
  wording?: ToolWording;
  related: string[];
  dest: string;
  /** 2026-10-27 engine: net-level evidence used by the PDF annotator (A/B net names, pins, sides). */
  evidence?: Record<string, unknown>;
  /** Tracking key of the root-cause row this row is a consequence of; "" or absent for top-level rows. */
  parent?: string;
  /** Keys of the rows grouped under this root cause. */
  children?: string[];
}

export interface ReviewReply { disp: string; owner: string; target_rev: string; note: string; filled: string }
export interface ReviewChange { key: string; field: keyof ReviewReply; old: string; value: string; at: string; via?: string; host?: string }
export interface Artifact { key: string; name: string; mime: string; bytes: ArrayBuffer }

/** One row of a 控制訊號 PU／PD table: the desktop tool's column names, plus _key (tracking key) and _status. */
export type ControlSignalRow = Record<string, string | number>;
export type ControlSignalView = "warn" | "unknown" | "gpio" | "all";

/** 2026-12-02 engine: control-looking nets of one board and whether they have a built pull-up / pull-down. */
export interface ControlSignalResult {
  label: string;
  generated: string;
  /** true = a single-board run with its own waiting-row schematic; false = side B of a comparison. */
  single: boolean;
  summary: string;
  coverage: Record<string, unknown>;
  intro: string;
  limits: string[];
  listTokens: string[];
  gpioComplete?: boolean;
  listTokensEmpty?: boolean;
  tables: Record<ControlSignalView, ControlSignalRow[]>;
  hasPdf: boolean;
  annotated: Record<string, number>;
}

export type EngineCheck = { status: "ran" | "disabled" } | { status: "failed" | "skipped"; reason: string };
export interface MissingAddressPart {
  bus: string;
  refdes: string;
  symbol: string;
  bom: string;
  states: string;
  note: string;
}

export interface ComparisonResult {
  circuitAudit?: import("./circuitAudit").CircuitAudit;
  /** Run-specific inputs, settings and summaries introduced by 0.5.1. */
  engine051?: Engine051;
  /** Rows hidden at compare time, available to the live Rule pool filter. */
  heldRows?: TrackRow[];
  /** Path-free lookup.build snapshot for both BOM pages, absent on old results. */
  bomLookup?: BomLookup;
  /** Display text in desktop order. Raw findings and tracking keys stay authoritative. */
  findingWording?: FindingWording[];
  wordingMode?: "zh" | "raw";
  pdfWording?: "zh" | "raw" | "no-cjk";
  /** Chinese PDF font: the engine's embedded TrueType font, the non-embedded CID fallback, or neither. */
  pdfFont?: "embedded" | "cid" | "none";
  source?: RunSource;
  replyAliases?: Record<string, string>;
  replyEvidence?: Record<string, string>;
  /** The engine or a comparison with the preceding run found an incomplete output. */
  partial?: boolean;
  scope?: { kind: "dsn"; parts: { a: number; b: number }; notChecked: string[] };
  engineNotes?: { ctrlPull: EngineCheck; i2c: EngineCheck };
  i2cMissing?: MissingAddressPart[];
  /** A single board produces diagrams and the control-signal review; older snapshots are comparisons. */
  mode?: "single" | "compare";
  /** 2026-12-02 engine; absent in results saved by earlier engines and when the rule is switched off. */
  ctrlPull?: ControlSignalResult;
  /** Rule code → the Chinese rule name the desktop tool shows (rules_zh). Absent in older results. */
  ruleNames?: Record<string, string>;
  bomCheck?: Record<string, unknown>;
  meta: {
    tool_version: string;
    input_gate?: { apply_verdict: boolean };
    rules_version?: string;
    config_hash?: string;
    generated: string;
    a: { label: string; sources: Record<string, unknown>[] };
    b: { label: string; sources: Record<string, unknown>[] };
    warnings?: string[];
  };
  findings: Record<string, unknown>[];
  rows: TrackRow[];
  overview: Record<string, unknown>[];
  capRows: Record<string, unknown>[];
  railTodo: Record<string, unknown>[];
  railDomain: Record<string, unknown>[];
  powerTree: Record<string, unknown>;
  powerTreeA: Record<string, unknown>;
  i2cMap: Record<string, unknown>;
  i2cMapA: Record<string, unknown>;
  hasSchematicPdfB?: boolean;
  inputIssues: [string, string][];
  warnings: string[];
  library: Record<string, unknown>[];
  artifacts: Artifact[];
  /** 2026-10-27 engine: {parents, children, annotate: {rows, located, boxed, ...}} from the root-cause pass. */
  rootcause?: Record<string, unknown>;
}

export interface ComparisonSession {
  version: 1;
  projectName: string;
  id: string;
  result: ComparisonResult;
  replies: Record<string, ReviewReply>;
  /** Answers to different engineering statements sharing a tracking key with the original row. */
  variantReplies?: Record<string, { fingerprint: string; reply: ReviewReply }>;
  history: ReviewChange[];
  savedAt: string;
  libraryYaml?: string;
  lastReviewKey?: string;
  reviewState?: import("./reviewBoard.ts").ReviewState;
}
