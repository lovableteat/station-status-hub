import type { ComparisonResult, ComparisonSession, Engine051, TrackRow } from "./types.ts";
import type { RuleProfile } from "./rulePool.ts";

// These disjoint sets are enforced by autocheck.livestate.pick before a pass can be used.
export const variantRules: Record<"gp" | "pc", readonly string[]> = {
  gp: ["PART_SYMBOL_CHANGED"], pc: ["DECOUPLE_MISSING", "DECOUPLE_NO_SMALL"],
};
const options = { gp: "gp_keep_warn", pc: "pc_decouple" } as const;
type Switch = keyof typeof options;
const switches = Object.keys(options) as Switch[];
const pcLine = (on: boolean) => "電源區電容（PC 開頭）納入去耦證據：" + (on ? "開" : "關");

/** The YAML can differ from the profile. Old web runs kept this information only in the report summaries. */
export function variantState(info: Engine051 | undefined, sw: Switch) {
  const variant = info?.liveVariants?.[sw];
  const then = info?.settings?.options?.[options[sw]] ?? true;
  const pc = info?.inputNotes?.lines?.find(line => line === pcLine(true) || line === pcLine(false));
  const on = typeof variant?.on === "boolean" ? variant.on
    : sw === "gp" && info?.gpSuffix ? false : sw === "pc" && pc ? pc === pcLine(true) : then;
  const other = variant?.ok === true && typeof variant.on === "boolean" && Array.isArray(variant.rows)
    && Array.isArray(variant.findings) && Array.isArray(variant.findingWording) ? variant : undefined;
  return { on, other };
}

/** Stable review numbers include the rows unique to the other state, after the original rows. */
export function storedRows(result: ComparisonResult) {
  const rows = [...result.rows, ...result.heldRows ?? []];
  if (!result.engine051?.liveVariants) return rows;
  const seen = new Set(rows.map(row => row.key));
  for (const sw of switches) for (const row of variantState(result.engine051, sw).other?.rows ?? []) {
    if (!seen.has(row.key)) { rows.push(row); seen.add(row.key); }
  }
  return rows;
}

/** Choose the engineering statement before applying Power, TP, Coupon and the rule switches. */
export function selectVariants(result: ComparisonResult, profile: RuleProfile | null) {
  let findings = result.findings, findingWording = result.findingWording, engine051 = result.engine051;
  const all = [...result.rows, ...result.heldRows ?? []];
  const gone = new Set<string>();
  for (const sw of switches) {
    const { on, other } = variantState(engine051, sw);
    if (!other) continue;
    const flip = on !== (profile?.options?.[options[sw]] ?? true);
    const rules = variantRules[sw];
    const byKey = new Map(other.rows.map(row => [row.key, row]));
    for (let i = 0; i < all.length; i++) {
      const row = all[i];
      if (!rules.includes(row.rule)) continue;
      const alt = byKey.get(row.key);
      byKey.delete(row.key);
      if (!flip) continue;
      if (!alt) { gone.add(row.key); continue; }
      // Drawing destinations and relations belong to the actual comparison.
      all[i] = { ...alt, dest: row.dest, related: row.related, links: row.links, parent: row.parent, children: row.children };
    }
    for (const row of byKey.values()) {
      all.push(row);
      if (!flip) gone.add(row.key);
    }
    if (!flip) continue;
    const kept = new Map<number, number>();
    findings = findings.filter((f, index) => {
      if (rules.includes(f.rule as string)) return false;
      kept.set(index, kept.size);
      return true;
    }).concat(other.findings);
    findingWording = findingWording?.flatMap(w => kept.has(w.index) ? [{ ...w, index: kept.get(w.index)! }] : [])
      .concat(other.findingWording.map(w => ({ ...w, index: w.index + kept.size })));
    if (sw === "pc" && engine051?.inputNotes) {
      const notes = engine051.inputNotes;
      engine051 = { ...engine051, inputNotes: { ...notes, lines: notes.lines.map(s => s === pcLine(on) ? pcLine(!on) : s) } };
    }
  }
  return { all, rows: gone.size ? all.filter(r => !gone.has(r.key)) : all, findings, findingWording, engine051 };
}

/** Only a different fingerprint needs a separate answer. A graded -GP rename retains its original fingerprint. */
function differentRows(source: ComparisonResult, target: TrackRow[]) {
  const keys = new Set<string>();
  if (source.rows === target || !source.engine051?.liveVariants) return keys;
  const original = new Map<string, string>();
  // A row exclusive to one state can always use its own key.
  for (const rows of [source.rows, source.heldRows ?? []]) for (const row of rows) {
    if (row.fingerprint && switches.some(sw => variantRules[sw].includes(row.rule))) original.set(row.key, row.fingerprint);
  }
  for (const row of target) {
    const before = original.get(row.key);
    if (before && row.fingerprint && row.fingerprint !== before) keys.add(row.key);
  }
  return keys;
}

export function liveSession(session: ComparisonSession, result: ComparisonResult) {
  const different = differentRows(session.result, result.rows);
  if (!different.size) return { ...session, result };
  const replies = { ...session.replies };
  for (const row of result.rows) if (different.has(row.key)) {
    const other = session.variantReplies?.[row.key];
    if (other && other.fingerprint === row.fingerprint) replies[row.key] = other.reply;
    else delete replies[row.key];
  }
  return { ...session, result, replies };
}

export function selectLiveSession(session: ComparisonSession, profile: RuleProfile | null) {
  if (!session.result.engine051?.liveVariants) return session;
  const { rows } = selectVariants(session.result, profile);
  return liveSession(session, { ...session.result, rows, heldRows: [] });
}

/** Run existing version checks and edits against the displayed statement. Store only the edited answers,
 * leaving the compare-time rows and replies intact for the other state. */
export function saveLiveReview(current: ComparisonSession, displayed: ComparisonSession,
  edit: (latest: ComparisonSession) => ComparisonSession) {
  if (!current.result.engine051?.liveVariants) return edit(current);
  const latest = liveSession(current, displayed.result);
  const saved = edit(latest);
  if (saved === latest) return current;
  const replies = { ...saved.replies }, variantReplies = { ...current.variantReplies };
  const different = differentRows(current.result, displayed.result.rows);
  for (const row of displayed.result.rows) if (different.has(row.key) && row.fingerprint) {
    if (replies[row.key]) variantReplies[row.key] = { fingerprint: row.fingerprint, reply: replies[row.key] };
    if (current.replies[row.key]) replies[row.key] = current.replies[row.key];
    else delete replies[row.key];
  }
  return { ...saved, result: current.result, replies, ...(Object.keys(variantReplies).length && { variantReplies }) };
}

/** When a rerun makes the alternate statement the new original, carry the matching reply in that direction. */
export function alignLiveReplies(source: ComparisonSession, target: ComparisonResult, targets?: Map<string, TrackRow>): ComparisonSession {
  if (!source.result.engine051?.liveVariants || (!source.variantReplies && !Object.keys(source.replies).length)) return source;
  const alternate = new Map(switches.flatMap(sw => variantState(source.result.engine051, sw).other?.rows ?? [])
    .map(row => [row.key, row.fingerprint]));
  if (!alternate.size) return source;
  const incoming = targets ?? new Map(storedRows(target).map(row => [row.key, row]));
  const replies = { ...source.replies }, variantReplies = { ...source.variantReplies };
  let changed = false;
  const align = (row: TrackRow) => {
    const to = incoming.get(row.key);
    if (!to?.fingerprint || !row.fingerprint || row.fingerprint === to.fingerprint || alternate.get(row.key) !== to.fingerprint) return row;
    const current = replies[row.key], other = variantReplies[row.key];
    if (!current && !other) return row;
    if (other?.fingerprint === to.fingerprint) replies[row.key] = other.reply;
    else delete replies[row.key];
    if (current) variantReplies[row.key] = { fingerprint: row.fingerprint, reply: current };
    else delete variantReplies[row.key];
    changed = true;
    return to;
  };
  const result = { ...source.result, rows: source.result.rows.map(align), heldRows: source.result.heldRows?.map(align) };
  return changed ? { ...source, result, replies, variantReplies } : source;
}
