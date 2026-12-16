import type { TrackRow, Engine051, DowngradeSnapshot, RulePoolSummary } from "./types.ts";
import { RULE_NAMES } from "./ruleNames.ts";

/** Desktop file keys. New options with default values may be absent from exported JSON. */
export interface RuleOptions {
  include_power: boolean;
  pair_test_points: boolean;
  protected_power_scope: "default" | "custom";
  tp_review: boolean;
  coupon_review: boolean;
  dev_unlock: boolean;
  power_part_review: boolean;
  power_net_review: boolean;
  gp_keep_warn: boolean;
  pc_decouple: boolean;
}
export const defaultOptions: Readonly<RuleOptions> = {
  include_power: false, pair_test_points: false, protected_power_scope: "default", tp_review: true,
  coupon_review: true, dev_unlock: false, power_part_review: true, power_net_review: true,
  gp_keep_warn: true, pc_decouple: true,
};
export interface RuleProfile {
  schema_version: 1 | 2;
  profile_id: string;
  name: string;
  description: string;
  type: "builtin" | "department" | "personal";
  revision: number;
  catalog_version: string;
  disabled_rule_ids: string[];
  created_at: string;
  updated_at: string;
  options?: Partial<RuleOptions>;
  force_on?: string[];
  _unknown?: string[];
}
export type Confirmations = Record<string, { at: string; who: string; gap: string }>;
export interface RunOptions {
  ruleProfile?: RuleProfile | null;
  confirmations?: Confirmations;
  /** Supply from the signed-in user's site role only. Defaults to false. */
  isAdmin?: boolean;
}
export type RulePolicy = "free" | "protected" | "confirm";
export interface RuleDescription {
  rules: { id: string; category: string; level: string; name: string; help: string; switch: string; policy: RulePolicy; needs_confirm: string[] }[];
  categories: Record<string, string>;
  switches: Record<string, { rules: string[]; state: string }>;
  defaults: RuleOptions;
  builtin: RuleProfile;
  catalogVersion: string;
  lockedOptions: Partial<Record<keyof RuleOptions, string>>;
  powerParts: PowerParts;
}
export interface RuleEvaluation {
  effective: Record<string, { category: string; setting: "enabled" | "hidden" | "yaml_off"; by: string; policy: RulePolicy; force?: string }>;
  gaps: RulePoolSummary["gaps"];
  unconfirmed: RulePoolSummary["gaps"];
  summary: RulePoolSummary;
  needs_confirm: Record<string, string[]>;
}
export type RuleRequest = { isAdmin?: boolean; config?: string } & (
  | { action: "describe" }
  | { action: "evaluate"; profile?: RuleProfile | null; cross?: boolean; confirmations?: Confirmations }
  | { action: "import"; profile: string | RuleProfile; existingNames?: string[] }
  | { action: "export" | "validate"; profile: RuleProfile; confirm?: boolean }
  | { action: "force_step"; rule: string; turnOn: boolean; profile: RuleProfile }
  | { action: "force_cancel"; switch: string; profile: RuleProfile }
);
export interface ProfileResult { profile: RuleProfile; content_sha: string; note?: string; confirmations?: Confirmations }
export interface PowerParts { refdes_regex?: string; rules?: string[]; include?: boolean }
const protectedRules = new Set(["BOM_QTY_MISMATCH", "BOM_DUP_REFDES", "CAP_UNRESOLVED", "BOM_REF_UNRESOLVED", "BOM_NI_CONFLICT"]);
const partRules = ["PART_ADDED", "PART_REMOVED", "PART_SYMBOL_CHANGED", "STUFF_CHANGED", "BOM_PN_CHANGED", "BOM_ALT_CHANGED",
  "BOM_MPN_NOT_FOUND", "BOM_NI_CONFLICT", "BOM_REF_NOT_IN_NETLIST", "BOM_VALUE_MISMATCH", "BOM_NETLIST_MISMATCH"];
type LiveRow = Pick<TrackRow, "refdes" | "rule" | "refdesAll" | "severity" | "toolSeverity" | "dgReason">;
export function refsOf(row: LiveRow) {
  if (row.refdesAll?.length) return row.refdesAll.filter(Boolean);
  const refs = row.refdes.join(",").split(",").map(x => x.trim()).filter(Boolean);
  return row.rule === "NET_RENAMED" || (row.rule === "GROUND_ISLAND" && refs.length >= 8) ? [] : refs;
}
export type HiddenReason = "" | "rule" | "yaml_off" | "power";

/** null is the desktop built-in selection. An explicitly saved profile also controls power nets. */
export function liveHidden(row: LiveRow, profile: RuleProfile | null, info?: Pick<Engine051, "rulePool" | "powerParts">): HiddenReason {
  const opts = { ...defaultOptions, ...profile?.options };
  const rule = row.rule;
  if (!opts.dev_unlock && protectedRules.has(rule)) return "";
  if (rule !== "DSN_PROP_CHANGED" && Object.prototype.hasOwnProperty.call(RULE_NAMES, rule) && profile?.disabled_rule_ids.includes(rule)) return "rule";
  const forced = info?.rulePool.force_on?.effective?.find(e => e.rules.includes(rule));
  if (forced?.switch && !profile?.force_on?.includes(forced.switch)) return "yaml_off";
  const refs = refsOf(row);
  if (!refs.length) return "";
  const pattern = info?.powerParts?.refdes_regex || "^P[A-Z]{1,3}[0-9]";
  let regex: RegExp;
  try { regex = new RegExp("^(?:" + pattern.replace(/^\(\?i\)/, "") + ")", pattern.startsWith("(?i)") ? "i" : ""); }
  catch { return ""; }
  if (!refs.every(rd => regex.test(rd))) return "";
  const part = rule === "SPEC_SOURCE_CONFLICT" || (info?.powerParts?.rules ?? partRules).includes(rule);
  if (!opts.include_power) return part || profile ? "power" : "";
  return (part ? opts.power_part_review : opts.power_net_review) ? "" : "power";
}

export type ReviewSwitches = Pick<RuleOptions, "tp_review" | "coupon_review">;
export type SeverityDecision = [severity: string, reason: "" | "TP" | "Coupon"];
function validSet(list?: string[]) {
  return new Set(Array.isArray(list) && list.every(x => typeof x === "string" && /^[a-z][a-z0-9_-]*$/i.test(x)) ? list : []);
}

/** Construct once per list. A missing or malformed new snapshot block cannot lower severity. */
export function liveJudge(snapshot?: DowngradeSnapshot, switches: ReviewSwitches = defaultOptions) {
  const legacy = snapshot?.downgrade_version === undefined;
  const tp = validSet(snapshot?.tp?.refdes);
  const coupon = validSet(snapshot?.coupon?.excludable);
  return (row: LiveRow): SeverityDecision => {
    const base = row.dgReason && row.toolSeverity ? row.toolSeverity : row.severity;
    const refs = refsOf(row);
    const isCoupon = (r: string) => !legacy && !switches.coupon_review && coupon.has(r);
    const isPoint = (r: string) => !switches.tp_review && (legacy ? /^TP?\d+$/.test(r) : tp.has(r));
    if (refs.length && !protectedRules.has(row.rule) && ["ERROR", "WARN"].includes(base)
        && refs.every(r => isPoint(r) || isCoupon(r))) return ["INFO", refs.some(isCoupon) ? "Coupon" : "TP"];
    return [base, ""];
  };
}
export function liveSeverity(row: LiveRow, snapshot?: DowngradeSnapshot, switches?: ReviewSwitches): SeverityDecision {
  return liveJudge(snapshot, switches)(row);
}
