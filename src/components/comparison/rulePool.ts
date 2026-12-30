import type { TrackRow, Engine051, DowngradeSnapshot, PowerSnapshot, RulePoolSummary } from "./types.ts";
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
  i2c_speed_khz: 100 | 400 | 1000;
  /** Engine 0.5.4: this profile's own "not installed" spellings; null = the built-in list. */
  not_populated: string[] | null;
}
export const defaultOptions: Readonly<RuleOptions> = {
  include_power: false, pair_test_points: false, protected_power_scope: "default", tp_review: true,
  coupon_review: true, dev_unlock: false, power_part_review: true, power_net_review: true,
  gp_keep_warn: true, pc_decouple: true, i2c_speed_khz: 400, not_populated: null,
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
  _no_replace?: string[];
  _no_cut?: string[][];
  _as_on?: string[];
}
export type Confirmations = Record<string, { at: string; who: string; gap: string }>;
export interface RunOptions {
  ruleFile?: string;
  ruleFileSkip?: boolean;
  ruleProfile?: RuleProfile | null;
  confirmations?: Confirmations;
  /** Supply from the signed-in user's site role only. Defaults to false. */
  isAdmin?: boolean;
}
export type RulePolicy = "free" | "protected" | "confirm";
export interface RuleDescription {
  notPopulated: string[];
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
  customDnp?: boolean;
  effective: Record<string, { category: string; setting: "enabled" | "hidden" | "yaml_off"; by: string; policy: RulePolicy; force?: string }>;
  gaps: RulePoolSummary["gaps"];
  unconfirmed: (RulePoolSummary["gaps"][number] & { kind?: string; usr?: boolean; message?: string })[];
  appliedProfile?: RuleProfile | null;
  summary: RulePoolSummary;
  needs_confirm: Record<string, string[]>;
}
export type RuleRequest = { isAdmin?: boolean; config?: string; ruleFile?: string; confirmations?: Confirmations } & (
  | { action: "preview"; candidate: string; profile: RuleProfile | null }
  | { action: "describe" }
  | { action: "evaluate"; profile?: RuleProfile | null; cross?: boolean; catalog?: Record<string, unknown>[]; tunes?: Record<string, unknown>[] }
  | { action: "import"; profile: string | RuleProfile; existingNames?: string[] }
  | { action: "export" | "validate"; profile: RuleProfile | null; confirm?: boolean; confirmIds?: string[]; save?: boolean }
  | { action: "force_step"; rule: string; turnOn: boolean; profile: RuleProfile }
  | { action: "force_cancel"; switch: string; profile: RuleProfile }
);
export interface ProfileResult { profile: RuleProfile; content_sha: string; note?: string; confirmations?: Confirmations }
export interface ImportedProfile extends ProfileResult {
  newRules?: string[];
  importChecks?: { rule: string; name: string; why: string }[];
  importConfirmIds?: string[];
}
export interface PowerParts { refdes_regex?: string; rules?: string[]; include?: boolean }
const protectedRules = new Set(["BOM_QTY_MISMATCH", "BOM_DUP_REFDES", "CAP_UNRESOLVED", "BOM_REF_UNRESOLVED", "BOM_NI_CONFLICT"]);
const partRules = ["PART_ADDED", "PART_REMOVED", "PART_SYMBOL_CHANGED", "STUFF_CHANGED", "BOM_PN_CHANGED", "BOM_ALT_CHANGED",
  "BOM_MPN_NOT_FOUND", "BOM_NI_CONFLICT", "BOM_REF_NOT_IN_NETLIST", "BOM_VALUE_MISMATCH", "BOM_NETLIST_MISMATCH"];
type LiveRow = Pick<TrackRow, "refdes" | "rule" | "refdesAll" | "severity" | "toolSeverity" | "dgReason" | "evidence">;
export function refsOf(row: LiveRow) {
  if (row.refdesAll?.length) return row.refdesAll.filter(Boolean);
  const refs = row.refdes.join(",").split(",").map(x => x.trim()).filter(Boolean);
  return row.rule === "NET_RENAMED" || (row.rule === "GROUND_ISLAND" && refs.length >= 8) ? [] : refs;
}
export type HiddenReason = "" | "rule" | "yaml_off" | "power" | "replaced";

/** Same text as downgrade.POWER_REGEX (engine 0.5.4) and the pattern runs before it used. */
const POWER_REGEX = "^P(?:AD|VTT|\\d{2})?(?:C|CE|R|L|U|Q|D|EC|FB|F|TC|G|JP|SP)\\d";
const POWER_REGEX_OLD = "^P[A-Z]{1,3}\\d";
function compile(pattern: string): RegExp | null {
  try { return new RegExp("^(?:" + pattern.replace(/^\(\?i\)/, "") + ")", pattern.startsWith("(?i)") ? "i" : ""); }
  catch { return null; }
}

/** rulepool.live_hidden. A run since engine 0.5.4 lists Power parts as INFO (liveJudge), so only an older run hides them. */
export function liveHidden(row: LiveRow, profile: RuleProfile | null,
  info?: Pick<Engine051, "rulePool" | "powerParts"> & { downgradeSnapshot?: DowngradeSnapshot }): HiddenReason {
  const opts = { ...defaultOptions, ...profile?.options };
  const rule = row.rule;
  if (!opts.dev_unlock && protectedRules.has(rule)) return "";
  const known = rule !== "DSN_PROP_CHANGED" && Object.prototype.hasOwnProperty.call(RULE_NAMES, rule);
  if ((known || /^USR_[A-Za-z0-9_.]{1,60}$/.test(rule)) && profile?.disabled_rule_ids.includes(rule)) return "rule";
  // Only suppress the built-in result when its replacement actually applies for this profile.
  const replaced = row.evidence?.rulefile_superseded;
  const by = replaced && typeof replaced === "object" && "by" in replaced ? replaced.by : undefined;
  if (typeof by === "string" && by && !profile?._no_replace?.includes(by) && !profile?.disabled_rule_ids.includes(by)) return "replaced";
  const forced = info?.rulePool.force_on?.effective?.find(e => e.rules.includes(rule));
  if (forced?.switch && !profile?.force_on?.includes(forced.switch)) return "yaml_off";
  if (info?.downgradeSnapshot && "power" in info.downgradeSnapshot) return "";
  const refs = refsOf(row);
  if (!refs.length) return "";
  const stored = info?.powerParts?.refdes_regex;
  // That compare left Power parts out by the pattern of its time.
  const regex = compile(!stored || stored === POWER_REGEX ? POWER_REGEX_OLD : stored);
  if (!regex || !refs.every(rd => regex.test(rd))) return "";
  const part = rule === "SPEC_SOURCE_CONFLICT" || (info?.powerParts?.rules ?? partRules).includes(rule);
  if (!opts.include_power) return "power";
  return (part ? opts.power_part_review : opts.power_net_review) ? "" : "power";
}

/** power = [part / BOM rows, wiring / voltage rows] listed for review (downgrade.power_switches); absent = as the compare had them.
 * scope = protected_power_scope of today; absent = as the compare had it. */
export type ReviewSwitches = Pick<RuleOptions, "tp_review" | "coupon_review"> & {
  power?: [part: boolean, net: boolean]; scope?: RuleOptions["protected_power_scope"];
};
export type SeverityDecision = [severity: string, reason: "" | "TP" | "Coupon" | "Power"];
const SEVERITIES = ["ERROR", "WARN", "INFO"];

/** downgrade.power_switches */
export function powerSwitches(options?: Partial<RuleOptions>): [boolean, boolean] {
  const o = { ...defaultOptions, ...options };
  return [!!(o.include_power && o.power_part_review), !!(o.include_power && o.power_net_review)];
}

/** downgrade.Power: does a row go to INFO as a Power part? null = the run has no Power block. ok false = it cannot be read. */
export function powerTest(block: PowerSnapshot | undefined, switches?: ReviewSwitches["power"], scope?: ReviewSwitches["scope"]) {
  if (!block || typeof block !== "object") return null;
  const by = block.protected_by_scope;
  const prot0 = scope && by && typeof by === "object" && by[scope] && typeof by[scope] === "object" ? by[scope] : block.protected;
  const [partOn, netOn] = switches ?? [!!block.part_review, !!block.net_review];
  let ok = false, rx: RegExp | null = null, partRules = new Set<string>(), keep = new Set<string>();
  const prot = new Map<string, RegExp>();
  if (typeof block.regex === "string" && Array.isArray(block.part_rules)) {
    ok = true;
    partRules = new Set(block.part_rules);
    keep = new Set(Array.isArray(block.keep) ? block.keep : []);
    rx = block.regex ? compile(block.regex) : null;
    if (block.regex && !rx) ok = false;
    for (const [rule, text] of Object.entries(prot0 && typeof prot0 === "object" ? prot0 : {})) {
      if (!text) continue;
      const one = typeof text === "string" ? compile(text) : null;
      if (!one) { ok = false; break; }
      prot.set(rule, one);
    }
    if (!ok) { rx = null; prot.clear(); }
  }
  const only = (rule: string, refs: string[]) => {
    if (keep.has(rule)) return false;
    const r = protectedRules.has(rule) ? prot.get(rule) : rx;
    return !!refs.length && !!r && refs.every(x => r.test(x));
  };
  return { ok, only, test: (rule: string, refs: string[]) => !(partRules.has(rule) ? partOn : netOn) && only(rule, refs) };
}
function validSet(list?: string[]) {
  return new Set(Array.isArray(list) && list.every(x => typeof x === "string" && /^[a-z][a-z0-9_-]*$/i.test(x)) ? list : []);
}

/** Construct once per list. A missing or malformed new snapshot block cannot lower severity. */
export function liveJudge(snapshot?: DowngradeSnapshot, switches: ReviewSwitches = defaultOptions) {
  const legacy = snapshot?.downgrade_version === undefined;
  const tp = validSet(snapshot?.tp?.refdes);
  const coupon = validSet(snapshot?.coupon?.excludable);
  // A run before engine 0.5.4 has no Power block: nothing is lowered or marked as a Power part.
  const power = legacy || !snapshot || !("power" in snapshot) ? null : powerTest(snapshot.power, switches.power, switches.scope);
  return (row: LiveRow): SeverityDecision => {
    const base = row.dgReason && row.toolSeverity ? row.toolSeverity : row.severity;
    if (row.evidence?.keep) return [base, ""];
    const refs = refsOf(row);
    if (power && SEVERITIES.includes(base) && power.test(row.rule, refs)) return ["INFO", "Power"];
    const isCoupon = (r: string) => !legacy && !switches.coupon_review && coupon.has(r);
    const isPoint = (r: string) => !switches.tp_review && (legacy ? /^TP?\d+$/.test(r) : tp.has(r));
    // From 0.5.5, hiding test points or coupons never suppresses ERROR. A test point may also be a coupon.
    if (refs.length && !protectedRules.has(row.rule) && ["INFO", "WARN"].includes(base)) {
      if (refs.every(isPoint)) return ["INFO", "TP"];
      if (refs.every(r => isPoint(r) || isCoupon(r))) return ["INFO", "Coupon"];
    }
    return [base, ""];
  };
}
/** downgrade.live_mark: the marker the desktop review page puts before the text of a row the switches lowered. */
export function liveMark(reason: SeverityDecision[1] | undefined, toolSeverity: string | undefined): string {
  const was = toolSeverity === "ERROR" || toolSeverity === "WARN" ? toolSeverity : "";
  if (reason === "Power") return "〔Power 件，不用回覆" + (was ? "；原 " + was : "") + "〕";
  return reason === "TP" || reason === "Coupon" ? `〔${reason} 開關關閉，不用回覆；原 ${toolSeverity ?? ""}〕` : "";
}
export function liveSeverity(row: LiveRow, snapshot?: DowngradeSnapshot, switches?: ReviewSwitches): SeverityDecision {
  return liveJudge(snapshot, switches)(row);
}
