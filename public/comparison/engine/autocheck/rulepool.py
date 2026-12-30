"""Rule pool, stage 1 (library layer only; nothing here is called by the compare yet).

Spec: docs/autocheck_rule_pool_spec_20261210_draft.md (v3.1, agreed by GPT + an independent QA pass + owner go 2026-12-10).

What "switching a rule off" means: the check still RUNS; its findings are taken out of the single finding list of
pipeline.run (before grouping), so they are not formal review items of that compare. Facts
do not disappear, and a hidden rule that is the ONLY reporter of some range leaves a named coverage gap that the
report must print (COVER below; never a finding, never filtered).

Three separate dimensions per rule (never folded into one state):
    policy   PROTECTED (cannot be hidden) / CONFIRM (needs an explicit confirmation) / FREE
    setting  enabled / yaml_off (the config file keeps it from producing findings) / hidden (profile)
    ran      filled in by the compare (stage 2); this module only knows the first two.

A profile is DATA (JSON): which rule ids are hidden. No thresholds, no other settings.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path

from . import severity
from .rules_zh import RULES

CATALOG_VERSION = "2026-12-23.1"      # bump when RULES, PROTECTED, CONFIRM, CAN_ERROR or COVER change
SCHEMA_VERSION = 2                     # newest profile file layout this program reads; a newer file is refused, never half-read
SCHEMA_PLAIN = 1                       # layout written for a profile WITHOUT force_on (= the v0.3.0 file, byte-compatible)
SCHEMA_FORCE = 2                       # layout written only when force_on is not empty (v0.3.0 refuses it: unknown field)

PROTECTED, CONFIRM, FREE = "protected", "confirm", "free"
ENABLED, YAML_OFF, HIDDEN = "enabled", "yaml_off", "hidden"
BUILTIN, DEPARTMENT, PERSONAL = "builtin", "department", "personal"
ALL_ON_ID = "builtin-all-on"
ALL_ON_DRAFT = "__builtin__"        # the same profile while the Rule pool page edits it (ui_rulepool.BUILTIN); never saved

# Cannot be hidden by any profile, import or CLI argument (spec 4.1). CAP_UNRESOLVED: the summary row and the
# per-net rows share one rule id, so the whole id is protected. BOM_REF_UNRESOLVED / BOM_NI_CONFLICT stay here until
# a non-removable run warning with the affected count exists.
PROTECTED_RULES = frozenset({"BOM_QTY_MISMATCH", "BOM_DUP_REFDES", "CAP_UNRESOLVED", "BOM_REF_UNRESOLVED",
                             "BOM_NI_CONFLICT"})
# Free to hide, but only with a confirmation whatever their severity (spec 4: candidates named by GPT).
CONFIRM_RULES = frozenset({"BOM_REF_NOT_IN_NETLIST", "BOM_ALT_ORPHAN"})
# Rules whose check code can emit ERROR by itself (literal severity in autocheck/checks; tests/test_rulepool.py
# greps the source). The rules that are one because the config sets their level to it are added by can_error(cfg).
CAN_ERROR = frozenset({"GROUND_ISLAND", "CAP_ONLY_NET", "TIE_BETWEEN_RAILS", "MLCC_DERATING", "STRAP_PU_PD_BOTH",
                       "PULLUP_DOUBLE", "NET_SHORTED", "PIN_ISOLATED", "BOM_QTY_MISMATCH", "BOM_DUP_REFDES",
                       "BOM_REF_NOT_IN_NETLIST", "BOM_VALUE_MISMATCH",
                       "PINS_SWAPPED", "PIN_MOVED", "NET_SPLIT", "NET_MERGED", "OD_NO_PULLUP", "BOM_ALT_ORPHAN"})
# The six of the last line can be ERROR since v0.5.5 and earlier and were missing here (coordinator 2026-12-23, screens note 2b, approved by author
# the same day): a profile stored before could turn one off without being asked. Such a profile is asked once more at its next use, see asks().
# BOM_VALUE_MISMATCH was in the list from the start and 儲存 did not ask about it: the page left it to a gap that is none while bomchk.findings is
# off. A profile stored with it off is asked once in the same way (coordinator 2026-12-24).
# The other rules of CAN_ERROR were always asked about when they were turned off, so nothing is asked again for them.
ASKED_LATE = ("PINS_SWAPPED", "PIN_MOVED", "NET_SPLIT", "NET_MERGED", "OD_NO_PULLUP", "BOM_ALT_ORPHAN", "BOM_VALUE_MISMATCH")

# Coverage relations read from the code on 2026-12-10 (file:line in the spec, section 5). `covers` = the rules that
# are the only reporters of `scope`; hiding ANY of them leaves (part of) the scope unchecked. `when`: "cross" = only
# in cross-design mode, "bnm" = only when bomchk.findings is on, "" = always. `kind`: static = a scope split written
# into the other check (it skips whether or not the cover fired), runtime = the other check skips what the cover
# reported. Either way a profile-hidden cover does NOT bring the other rule back (no auto re-report in phase 1).
# "rev" (missing = 1): what a confirmation of this entry MEANS. Raise it when the entry changes in a way the reader has to read again; a
# stored confirmation then dies. tests/test_rulepool.py keeps a digest per entry and fails when an entry changed and its rev did not.
COVER = (
    {"id": "passive_spec_cross", "covers": ("PART_SYMBOL_CHANGED",), "other": ("BOM_PN_CHANGED",), "when": "cross",
     "kind": "static", "scope": "跨設計比對的被動件規格差異",
     "gap": "被動件阻值、尺寸及耐壓降低的差異未納入本次審查"},
    {"id": "cap_both_pins_one_net", "covers": ("TWO_PIN_SHORTED",), "other": ("MLCC_DERATING", "NON_MLCC_RATIO"),
     "when": "", "kind": "static", "scope": "電容兩腳接同一條 net",
     "gap": "電容兩腳短路未納入本次審查，耐壓檢查也不會補報"},
    {"id": "i2c_ic_segment_pullup", "covers": ("OD_NO_PULLUP", "OD_PULLUP_OFFBOARD", "OD_PULLUP_UNKNOWN"),
     "other": ("I2C_NO_PULLUP",), "when": "", "kind": "static", "scope": "I2C 線上有 IC 的區段缺上拉",
     "gap": "I2C 線上有 IC 的區段，上拉缺失未納入本次審查"},
    {"id": "i2c_double_pullup", "covers": ("I2C_PU_DUPLICATE",), "other": ("PULLUP_DOUBLE",), "when": "",
     "kind": "static", "scope": "I2C 線重複上拉", "gap": "I2C 線重複上拉未納入本次審查"},
    {"id": "pin_swap", "covers": ("PINS_SWAPPED", "PIN_SWAP_EQUIV"), "other": ("PIN_MOVED", "NET_SPLIT", "NET_MERGED"),
     "when": "", "kind": "runtime", "scope": "同一顆零件兩腳對調", "gap": "零件腳位對調未納入本次審查"},
    {"id": "ctrl_no_pull", "covers": ("OD_NO_PULLUP", "OD_PULLUP_OFFBOARD", "OD_PULLUP_UNKNOWN"),
     "other": ("CTRL_PULL_NONE",), "when": "", "kind": "runtime", "scope": "開汲極控制訊號沒有上下拉",
     "gap": "開汲極控制訊號的上拉狀況未納入本次審查，「控制訊號沒有上下拉」也不會補報"},
    {"id": "bom_vs_netlist_part", "covers": ("BOM_VALUE_MISMATCH", "BOM_MPN_NOT_FOUND"),
     "other": ("BOM_NETLIST_MISMATCH",), "when": "bnm", "kind": "runtime", "scope": "BOM 與 netlist 的料不符",
     "gap": "BOM 與線路圖零件不符的部分結果未納入本次審查"},
)

# Config switches that already keep rules from producing findings (not per rule: one switch, many rules).
# netrules.enabled group -> rule ids, from netrules.netrules() and pipeline.run.
NETRULE_GROUPS = {
    "STRAP": ("STRAP_PU_PD_BOTH",),
    "OPEN_DRAIN": ("OD_NO_PULLUP", "OD_PULLUP_OFFBOARD", "OD_PULLUP_UNKNOWN", "OD_PULLUP_STRONG"),
    "PULLUP_DOMAIN": ("PULLUP_OVERVOLT", "PULLUP_BACKPOWER"),
    "DECOUPLE": ("DECOUPLE_MISSING", "DECOUPLE_NO_SMALL"),
    "PULLUP_DOUBLE": ("PULLUP_DOUBLE",),
    "FET_GATE_LEVEL": ("FET_GATE_LEVEL",),
    "CTRL_PULL": ("CTRL_PULL_NONE",),
}


# Config switches a developer profile may force ON (owner 2026-12-11, option 1; design
# docs/autocheck_force_on_config_off_design_20261211_draft.md r9). One entry per config switch, not per rule: the config file
# turns a whole switch off. The profile field force_on lists these ids; the compare sets the switch on in its in-memory copy of
# the config (apply_force), never in the file. Order = the order of the design table (also the order force_on is stored in).
FORCE_SWITCHES = ("bomchk.findings", "netrules:STRAP", "netrules:OPEN_DRAIN", "netrules:PULLUP_DOMAIN", "netrules:DECOUPLE",
                  "netrules:PULLUP_DOUBLE", "netrules:FET_GATE_LEVEL", "netrules:CTRL_PULL", "i2c.enabled",
                  "drc.similar_names", "drc.floating_after_dnp", "cross_design.conflict_severity")
# Why a forced switch did not take effect: the only three reasons, same words on the page, in the report and in the snapshot.
WHY_ON, WHY_ALL_HIDDEN, WHY_BAD = "設定檔已開", "這組規則全部被這個設定組隱藏", "設定值不合法"
_SEV_OK = ("ERROR", "WARN", "INFO")


_USR_ID = re.compile(r"USR_[A-Za-z0-9_.]{1,60}")


def is_usr(rule) -> bool:
    """v0.6.0: a rule-file rule id (contract: USR_ + letters, digits, underscore, dot; 64 characters at most). Such an id is not in
    RULES: which rule-file rules exist depends on the rule file in use, never on the program. A profile KEEPS the ones it hides
    whether or not the file in use has them (design v1.5 5.4: a rule that is gone and comes back with a later file is still off)."""
    return isinstance(rule, str) and _USR_ID.fullmatch(rule) is not None


class ProfileError(ValueError):
    """A profile (or a config that touches protected rules) that must not be used. The text is for the user."""


# ---------------------------------------------------------------- catalogue
def rule_ids() -> list[str]:
    return list(RULES)


def category(rule: str) -> str:
    return RULES[rule][0] if rule in RULES else ""


def can_error(cfg: dict | None = None) -> set[str]:
    """Rules that can produce ERROR with this config: by their code, or because it sets their level to it, for the rule itself, for one of its
    cases or in one of several settings (coordinator 2026-12-24; severity.reports). Whether the check runs at all is not looked at. What is
    asked about goes by this list; which rule files are accepted does not (rulefile/host.errors)."""
    return set(CAN_ERROR) | {r for r in (*severity.CONFIG, *severity.ALSO) if "ERROR" in severity.reports(r, cfg)}


def sole_cover(rule: str) -> list[dict]:
    """The coverage relations in which this rule is a cover."""
    return [c for c in COVER if rule in c["covers"]]


def policy(rule: str) -> str:
    if rule in PROTECTED_RULES:
        return PROTECTED
    return CONFIRM if rule in CONFIRM_RULES else FREE


def needs_confirm(rule: str, cfg: dict | None = None) -> list[str]:
    """Why hiding this rule needs an explicit confirmation ([] = none needed). Independent of today's severity:
    I2C_PU_DUPLICATE is INFO and still the only reporter of double pull-ups on I2C lines."""
    why = []
    if rule in CONFIRM_RULES:
        why.append("這條規則關掉後，同類問題只剩報表上的統計數字")
    if rule in can_error(cfg):
        why.append(("" if rule in CAN_ERROR else "依設定檔，") + "這條規則可能報出 ERROR")
    for c in sole_cover(rule):
        why.append(f"它是「{c['scope']}」唯一的檢查：{c['gap']}")
    return why


def relation_hash(c: dict) -> str:
    """Identity of a coverage relation's CONTENT: a stored confirmation dies when the relation changes, or when its "rev" is raised (in the
    hash only from 2 on, so every hash stored before v0.5.2 stays valid)."""
    s = json.dumps([c["id"], sorted(c["covers"]), sorted(c["other"]), c["when"], c["kind"], c["gap"]] + ([c["rev"]] if c.get("rev", 1) > 1 else []),
                   ensure_ascii=False)
    return hashlib.sha256(s.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------- config side
def yaml_off(cfg: dict) -> dict[str, str]:
    """rule id -> which config key keeps it from producing findings. 'Produces no finding', not always 'did not
    run': bomchk.findings and cross_design.conflict_severity still compute, they only do not emit."""
    out: dict[str, str] = {}
    en = set((cfg.get("netrules") or {}).get("enabled", []) or [])
    for grp, rules in NETRULE_GROUPS.items():
        if grp not in en:
            for r in rules:
                out[r] = f"netrules.enabled（沒有 {grp}）"
    if not (cfg.get("i2c") or {}).get("enabled", True):
        for r in RULES:
            if RULES[r][0] == "I2C":
                out[r] = "i2c.enabled: false"
    drc = cfg.get("drc") or {}
    if not drc.get("similar_names", True):
        out["SIMILAR_NET_NAMES"] = "drc.similar_names: false"
    if not drc.get("floating_after_dnp", True):
        out["FLOATING_AFTER_DNP"] = "drc.floating_after_dnp: false"
    if not (cfg.get("bomchk") or {}).get("findings", False):
        out["BOM_NETLIST_MISMATCH"] = "bomchk.findings: false"
    cd = cfg.get("cross_design") or {}
    if "conflict_severity" in cd and str(cd.get("conflict_severity") or "") == "":
        out["SPEC_SOURCE_CONFLICT"] = "cross_design.conflict_severity: ''"
    return out


def switch_rules(sw: str) -> tuple[str, ...]:
    """Rule ids one config switch keeps silent, in catalogue order (RULES order)."""
    if sw == "bomchk.findings":
        ids = {"BOM_NETLIST_MISMATCH"}
    elif sw.startswith("netrules:"):
        ids = set(NETRULE_GROUPS.get(sw.split(":", 1)[1], ()))
    elif sw == "i2c.enabled":
        ids = {r for r in RULES if RULES[r][0] == "I2C"}
    elif sw == "drc.similar_names":
        ids = {"SIMILAR_NET_NAMES"}
    elif sw == "drc.floating_after_dnp":
        ids = {"FLOATING_AFTER_DNP"}
    elif sw == "cross_design.conflict_severity":
        ids = {"SPEC_SOURCE_CONFLICT"}
    else:
        ids = set()
    return tuple(r for r in RULES if r in ids)


def switch_of(rule: str) -> str:
    """The forceable config switch that rules this rule ('' = none)."""
    return next((sw for sw in FORCE_SWITCHES if rule in switch_rules(sw)), "")


def switch_state(cfg: dict, sw: str) -> str:
    """'on' / 'off' / 'bad' of one switch in this config, by the same tests as yaml_off() and the checks. 'bad' only for
    cross_design.conflict_severity with a value that is not ERROR / WARN / INFO: the check emits nothing, the page shows it on
    (an existing mismatch, design section 5)."""
    if sw == "cross_design.conflict_severity":
        cd = cfg.get("cross_design") or {}
        if "conflict_severity" not in cd:
            return "on"
        v = str(cd.get("conflict_severity") or "")
        if v == "":
            return "off"
        return "on" if v.upper() in _SEV_OK else "bad"
    rules = switch_rules(sw)
    return "off" if rules and rules[0] in yaml_off(cfg) else "on"


def force_list(profile: dict | None) -> list[str]:
    """The profile's force_on, normalised (FORCE_SWITCHES order, no repeats). Unknown ids are left out here; validate() refuses them."""
    fo = set((profile or {}).get("force_on") or [])
    return [sw for sw in FORCE_SWITCHES if sw in fo]


def force_eval(cfg: dict, profile: dict | None) -> list[dict]:
    """One entry per switch of the profile's force_on: {switch, rules, state, effective, why, value}. A forced switch takes effect only
    when the config of THIS compare has it off, at least one of its rules is not hidden by the profile, and the value is not invalid.
    why = '' when effective, else WHY_ON / WHY_ALL_HIDDEN / WHY_BAD."""
    hidden = set((profile or {}).get("disabled_rule_ids") or []) - guarded(profile)
    out = []
    for sw in force_list(profile):
        rules = switch_rules(sw)
        st = switch_state(cfg, sw)
        why = WHY_ON if st == "on" else WHY_BAD if st == "bad" else WHY_ALL_HIDDEN if all(r in hidden for r in rules) else ""
        value = ""
        if st == "bad":
            value = str(((cfg.get("cross_design") or {}).get("conflict_severity")))
        out.append({"switch": sw, "rules": list(rules), "state": st, "effective": not why, "why": why, "value": value})
    return out


def forced_rules(cfg: dict, profile: dict | None) -> dict[str, str]:
    """rule id -> switch, for the switches that take effect in this config."""
    return {r: e["switch"] for e in force_eval(cfg, profile) if e["effective"] for r in e["rules"]}


def apply_force(cfg: dict, profile: dict | None) -> list[dict]:
    """Set the effective forced switches ON in this in-memory config (the caller's copy; the file is never touched). Returns
    force_eval(). Each switch changes exactly its own key (bomchk.findings true, the netrules group added to enabled, i2c.enabled
    true, the drc key true, cross_design.conflict_severity = the built-in WARN). Not effective = nothing changed."""
    ev = force_eval(cfg, profile)
    for e in ev:
        if not e["effective"]:
            continue
        sw = e["switch"]
        if sw == "bomchk.findings":
            cfg["bomchk"] = dict(cfg.get("bomchk") or {}, findings=True)
        elif sw.startswith("netrules:"):
            nr = dict(cfg.get("netrules") or {})
            en = list(nr.get("enabled") or [])
            nr["enabled"] = en + [sw.split(":", 1)[1]]
            cfg["netrules"] = nr
        elif sw == "i2c.enabled":
            cfg["i2c"] = dict(cfg.get("i2c") or {}, enabled=True)
        elif sw in ("drc.similar_names", "drc.floating_after_dnp"):
            cfg["drc"] = dict(cfg.get("drc") or {}, **{sw.split(".", 1)[1]: True})
        elif sw == "cross_design.conflict_severity":
            from .checks.passive_cmp import DEFAULT as _PCD
            cfg["cross_design"] = dict(cfg.get("cross_design") or {}, conflict_severity=_PCD["conflict_severity"])
    return ev


def effective_config_sha(cfg: dict) -> str:
    """sha256 of the config a compare really used (file + extra YAML + profile switches + forced switches)."""
    body = {k: v for k, v in cfg.items() if k != "_hash"}
    return hashlib.sha256(json.dumps(body, sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()


def force_step(cfg: dict, hidden: set, force: list, rule: str, turn_on: bool) -> tuple[set, list, str]:
    """Rule pool page, one switch of a rule moved (design 4.4 state table). cfg = the config the PAGE judges by (the built-in
    file). Returns (hidden, force_on, note for the user). A rule whose switch the page sees on (or invalid) is a plain hide /
    unhide; a config-off switch: turning a rule on forces the switch (the other rules of the group keep their hidden state),
    turning off the last visible rule of a forced group is the same as cancelling the force."""
    hidden, force = set(hidden), [sw for sw in FORCE_SWITCHES if sw in set(force)]
    sw = switch_of(rule)
    if not sw or switch_state(cfg, sw) != "off":
        (hidden.discard if turn_on else hidden.add)(rule)
        return hidden, force, ""
    group = switch_rules(sw)
    if sw not in force:
        if not turn_on:
            return hidden, force, ""
        force = [x for x in FORCE_SWITCHES if x in set(force) | {sw}]
        hidden.discard(rule)
        n = sum(1 for r in group if r not in hidden)
        m = len(group) - n
        if len(group) < 2:
            return hidden, force, ""
        return hidden, force, (f"同一個設定檔開關一起打開了 {n} 條，不要的可以再關" + (f"，另有 {m} 條維持隱藏" if m else "") + "。")
    visible = [r for r in group if r not in hidden]
    if turn_on:
        hidden.discard(rule)
        return hidden, force, ""
    if rule not in visible:
        return hidden, force, ""
    if len(visible) >= 2:
        hidden.add(rule)
        return hidden, force, ""
    return force_cancel(cfg, hidden, force, sw) + ("",)


def force_cancel(cfg: dict, hidden: set, force: list, sw: str) -> tuple[set, list]:
    """取消強制: take the switch out of force_on. When the page sees the switch off, the group's hidden records go too (its rules do
    not run any more; a left-over hide would later explain nothing); on or invalid = the hides are ordinary hides, kept."""
    hidden = set(hidden)
    force = [x for x in FORCE_SWITCHES if x in set(force) and x != sw]
    if switch_state(cfg, sw) == "off":
        hidden -= set(switch_rules(sw))
    return hidden, force


def power_scope(cfg: dict) -> str:
    """rule_pool.protected_power_scope: 'default' (owner 2026-12-10, option B, the default: protected rules are only
    dropped for the SHIPPED power-part RefDes pattern) or 'custom' (option A: the user's pattern applies to them too
    and the report names it)."""
    v = str((cfg.get("rule_pool") or {}).get("protected_power_scope", "default")).lower()
    return "custom" if v == "custom" else "default"


def check_power_cfg(cfg: dict, shipped: dict) -> list[str]:
    """Problems of compare.power_parts against the protected rules. Raises nothing: returns user texts; a non-empty
    list means the config must be refused (spec 4.1: the power filter is no back door around 'cannot be hidden')."""
    pp = ((cfg.get("compare") or {}).get("power_parts") or {})
    sp = ((shipped.get("compare") or {}).get("power_parts") or {})
    extra = sorted((set(pp.get("rules") or []) & PROTECTED_RULES) - set(sp.get("rules") or []))
    return [f"設定檔在 compare.power_parts.rules 加入了不可停用的規則 {r}：不接受。"
            "這條規則不能用 Power 料篩選拿掉。" for r in extra]


def power_regex_for(rule: str, cfg: dict, shipped: dict) -> str:
    """The RefDes pattern the power-part test (downgrade.power_block) uses for this rule."""
    pp = ((cfg.get("compare") or {}).get("power_parts") or {})
    if rule in PROTECTED_RULES and power_scope(cfg) == "default":
        return ((shipped.get("compare") or {}).get("power_parts") or {}).get("refdes_regex", "") or ""
    return pp.get("refdes_regex", "") or ""


# ---------------------------------------------------------------- profiles
def all_on() -> dict:
    """The built-in profile: hides nothing (= a compare without a profile)."""
    return {"schema_version": SCHEMA_PLAIN, "profile_id": ALL_ON_ID, "name": "全部開啟", "description":
            "不額外隱藏任何規則。", "type": BUILTIN, "revision": 1, "catalog_version": CATALOG_VERSION,
            "disabled_rule_ids": [], "created_at": "", "updated_at": ""}


def new_profile(name: str, disabled=(), description: str = "", ptype: str = PERSONAL, options: dict | None = None,
                force_on=()) -> dict:
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    pid = "p-" + hashlib.sha256(f"{name}|{now}|{os.getpid()}|{time.perf_counter_ns()}".encode()).hexdigest()[:12]
    p = {"schema_version": SCHEMA_PLAIN, "profile_id": pid, "name": name, "description": description,
         "type": ptype, "revision": 1, "catalog_version": CATALOG_VERSION,
         "disabled_rule_ids": sorted(set(disabled)), "created_at": now, "updated_at": now,
         "options": options_of({"options": options})}
    if force_on:
        p["force_on"] = list(force_on)
    return validate(p)


_KEYS = ("schema_version", "profile_id", "name", "description", "type", "revision", "catalog_version",
         "disabled_rule_ids", "created_at", "updated_at", "options")
# owner 2026-12-10 "都拉到這裡作調控": the compare switches live in the profile too. Missing key = the default.
OPTIONS_DEFAULT = {"include_power": False, "pair_test_points": False, "protected_power_scope": "default", "tp_review": True,
                   "dev_unlock": False, "power_part_review": True, "power_net_review": True, "gp_keep_warn": True,
                   "coupon_review": True,     # owner 2026-12-11 Coupon switch (after v0.3.0: stored only when off)
                   "pc_decouple": True,       # owner 2026-12-15 DC02: PC capacitors count as decoupling evidence
                   "i2c_speed_khz": 400,      # owner 2026-12-22: bus speed the I2C / SMBus rise-time budget is judged at (100 / 400 / 1000)
                   "not_populated": None}     # owner 2026-12-15 DC18: this profile's own "not installed" spellings; None = the built-in list


# The option keys v0.3.0 knew (2026-12-11, cross-version rule). A profile file always carries these, as before. An option added
# after v0.3.0 is written to the file, and counted in content_sha, ONLY when it differs from its default: a profile that does
# not use a newer option then stays byte-compatible with v0.3.0 (it reads it, same content_sha both ways), and a profile that
# does use one is refused by v0.3.0 instead of being run without it. Never move a key into this set.
OPTIONS_V030 = ("include_power", "pair_test_points", "protected_power_scope", "tp_review", "dev_unlock",
                "power_part_review", "power_net_review")


def stored_options(p: dict | None) -> dict:
    """The options as they are written to a file / hashed: every v0.3.0 key, later keys only when not default."""
    o = options_of(p)
    return {k: v for k, v in o.items() if k in OPTIONS_V030 or v != OPTIONS_DEFAULT[k]}


def options_of(p: dict | None) -> dict:
    o = dict(OPTIONS_DEFAULT, **((p or {}).get("options") or {}))
    return {"include_power": bool(o["include_power"]), "pair_test_points": bool(o["pair_test_points"]),
            "protected_power_scope": "custom" if str(o["protected_power_scope"]).lower() == "custom" else "default",
            "tp_review": bool(o["tp_review"]), "dev_unlock": bool(o["dev_unlock"]),
            "power_part_review": bool(o["power_part_review"]), "power_net_review": bool(o["power_net_review"]),
            "gp_keep_warn": bool(o["gp_keep_warn"]), "coupon_review": bool(o["coupon_review"]),
            "pc_decouple": bool(o["pc_decouple"]), "i2c_speed_khz": _speed(o["i2c_speed_khz"]),
            "not_populated": _spellings(o["not_populated"])}


I2C_SPEEDS = (100, 400, 1000)


def _speed(v) -> int:
    try:
        ok = int(v) in I2C_SPEEDS and int(v) == float(v)
    except (TypeError, ValueError):
        ok = False
    if not ok:
        raise ProfileError(f"設定組的 I2C 速度只能是 100、400、1000（現在 {v!r}）。")
    return int(v)


def _spellings(v) -> list | None:
    """One form for one set of spellings: built-in ones in their own order, then the added ones by name. None = the built-in list."""
    from .stuffing import DEFAULT_MAP, norm
    if not isinstance(v, (list, tuple)):
        return None
    std, mine = [norm(x) for x in DEFAULT_MAP["not_populated"]], {norm(x) for x in v if norm(x)}
    return None if not mine or mine == set(std) else [x for x in std if x in mine] + sorted(mine - set(std))


def check_spellings(v, cfg: dict | None = None) -> None:
    """ProfileError when a "not installed" list cannot be used: not a list of texts, empty, a blank in it (blank always means installed),
    or a spelling that already means installed (cfg = the config in force; without one, the built-in lists)."""
    from .stuffing import StuffingError, norm, with_list
    if v is None:
        return
    if not isinstance(v, (list, tuple)) or any(not isinstance(x, str) for x in v):
        raise ProfileError("設定組的不上件寫法要是文字清單。")
    if not v:
        raise ProfileError("不上件寫法清單不能是空的；要用內建清單請按「還原內建清單」。")
    if any(not norm(x) for x in v):
        raise ProfileError("不上件寫法清單裡有空白；欄位空白固定當成上件，不能改。")
    if any(len(norm(x)) > 40 or any(ord(c) < 32 for c in x) for x in v):
        raise ProfileError("不上件寫法每個最多 40 個字，不能有控制字元。")
    try:
        with_list(cfg if cfg is not None else {}, v)
    except StuffingError as e:
        raise ProfileError(str(e)) from None


def guarded(profile: dict | None) -> frozenset:
    """Rules this profile may NOT hide. A profile saved after the developer password (owner 2026-12-10) may hide all."""
    return frozenset() if options_of(profile)["dev_unlock"] else PROTECTED_RULES


def switch_locked(entry: dict, unlocked: bool) -> bool:
    """Is the Rule pool switch of this effective() entry greyed out? Protected rules and rules the config file turns off need the
    top-level unlock (owner 2026-12-11: name on the home page). Unlocked, a config-off rule is switched on by forcing its config
    switch in the profile (owner 2026-12-11, option 1: force_on, force_step)."""
    return not unlocked and (entry["policy"] == PROTECTED or entry["setting"] == YAML_OFF)


def validate(p) -> dict:
    """Checked copy of a profile dict, or ProfileError. One function for UI, import and CLI. Unknown rule ids are
    kept apart in the returned dict under '_unknown' (the caller tells the user); protected ids are refused."""
    if not isinstance(p, dict):
        raise ProfileError("設定組檔案格式不對（不是一個物件）。")
    extra = sorted(set(p) - set(_KEYS) - {"_unknown", "_force_note", "_as_on", "_no_replace", "_no_cut", "force_on"})
    if extra:
        raise ProfileError("設定組不認得這些欄位：" + "、".join(extra))
    if p.get("options") is not None and not isinstance(p.get("options"), dict):
        raise ProfileError("設定組的 options 要是一個物件。")
    unk = sorted(set(p.get("options") or {}) - set(OPTIONS_DEFAULT))
    if unk:
        raise ProfileError("設定組的 options 有不認得的項目：" + "、".join(unk))
    check_spellings((p.get("options") or {}).get("not_populated"))
    try:
        sv = int(p.get("schema_version"))
    except (TypeError, ValueError):
        raise ProfileError("設定組缺少 schema_version。") from None
    if sv > SCHEMA_VERSION:
        raise ProfileError(f"這個設定組是較新版本的 AutoCheck 存的（格式 {sv}），這一版讀不了，請先更新程式。")
    if sv < 1:
        raise ProfileError("設定組的 schema_version 不對。")
    pid, name = str(p.get("profile_id") or ""), str(p.get("name") or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", pid):
        raise ProfileError("設定組的 profile_id 不對。")
    if not name or len(name) > 60 or any(ord(ch) < 32 for ch in name):
        raise ProfileError("設定組名稱要 1 到 60 個字，不能有控制字元。")
    ptype = str(p.get("type") or PERSONAL)
    if ptype not in (BUILTIN, DEPARTMENT, PERSONAL):
        raise ProfileError("設定組的 type 不對。")
    ids = p.get("disabled_rule_ids")
    if not isinstance(ids, list) or any(not isinstance(x, str) for x in ids):
        raise ProfileError("設定組的 disabled_rule_ids 要是規則代號的清單。")
    locked = sorted(set(ids) & guarded(p))
    if locked:
        raise ProfileError("設定組想隱藏不可停用的規則：" + "、".join(locked))
    try:
        rev = int(p.get("revision", 1))
    except (TypeError, ValueError):
        raise ProfileError("設定組的 revision 不對。") from None
    known = sorted({x for x in ids if x in RULES or is_usr(x)})        # v0.6.0: a rule-file id is kept as it is, never "unknown"
    fo = p.get("force_on")
    if "force_on" in p and fo is not None:
        if not isinstance(fo, list) or any(not isinstance(x, str) for x in fo):
            raise ProfileError("設定組的 force_on 要是設定檔開關代號的清單。")
        bad = sorted(set(fo) - set(FORCE_SWITCHES))
        if bad:
            raise ProfileError("設定組的 force_on 有不認得的設定檔開關：" + "、".join(bad))
        fo = force_list({"force_on": fo})
        if fo and not options_of(p)["dev_unlock"]:
            raise ProfileError("設定組帶有強制開啟（force_on），但不是開發者設定組（options.dev_unlock 不是 true），不接受。")
    out = {"schema_version": SCHEMA_FORCE if fo else SCHEMA_PLAIN, "profile_id": pid, "name": name,
           "description": str(p.get("description") or "")[:500], "type": ptype, "revision": max(rev, 1),
           "catalog_version": str(p.get("catalog_version") or ""), "disabled_rule_ids": known,
           "created_at": str(p.get("created_at") or ""), "updated_at": str(p.get("updated_at") or ""),
           "options": options_of(p), "_unknown": sorted({x for x in ids if x not in RULES and not is_usr(x)})}
    if fo:
        out["force_on"] = fo
    return out


def _plain(p: dict) -> dict:
    """The file form. force_on is written only when it is not empty (then schema_version 2); without it the file is the v0.3.0 form
    (schema_version 1), field for field: never an empty force_on (v0.3.0 refuses the field even when empty)."""
    fo = force_list(p)
    out = {}
    for k in _KEYS:
        out[k] = stored_options(p) if k == "options" else (SCHEMA_FORCE if fo else SCHEMA_PLAIN) if k == "schema_version" else p[k]
        if k == "disabled_rule_ids" and fo:
            out["force_on"] = fo
    return out


def content_sha(p: dict) -> str:
    """sha256 of what the profile DOES (id + hidden rules [+ options not at default] [+ force_on when not empty]), for the run
    snapshot. A profile without force_on hashes exactly as before."""
    fo = force_list(p)
    s = json.dumps([p["profile_id"], sorted(p["disabled_rule_ids"])] + ([stored_options(p)] if options_of(p) != OPTIONS_DEFAULT else [])
                   + ([["force_on", fo]] if fo else []),
                   ensure_ascii=False)
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def load(path) -> dict:
    """Read + validate one profile file. A broken file is an error for the user, never a silent fall-back."""
    path = Path(path)
    try:
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        raise ProfileError(f"找不到設定組檔案：{path.name}") from None
    except (OSError, ValueError) as e:
        raise ProfileError(f"設定組檔案讀不出來（{path.name}）：{type(e).__name__}") from None
    return validate(raw)


_BESIDE = ";usr="                       # in catalog_version, behind the version: the rules of a rule file the profile was saved beside


def beside(p: dict | None) -> set[str] | None:
    """The rules of a rule file that were there when this profile was saved, so whoever saved it had their switches on the page (v0.6.0, QA
    2026-12-23 S-18). None = the file does not say: saved without a rule file, or by a version before v0.6.0. It stands in catalog_version,
    a text that every version reads and none compares; a field of its own would make the versions before refuse the file."""
    _ver, sep, ids = str((p or {}).get("catalog_version") or "").partition(_BESIDE)
    return {x for x in ids.split(",") if _USR_ID.fullmatch(x)} if sep else None


def save(path, p: dict, expect_revision: int | None = None, usr=None) -> dict:
    """Atomic write (temp file + os.replace). expect_revision = the revision the editor loaded: when the file on
    disk has moved on (another tab saved), nothing is written and ProfileError tells the user. Returns the stored
    profile (revision + 1). Built-in and department profiles are read-only. usr = the rules of the rule file in use, see beside()."""
    path = Path(path)
    p = validate(p)
    if p["type"] != PERSONAL:
        raise ProfileError("內建組與部門預設組是唯讀的，請先另存成個人組。")
    if path.exists():
        try:
            cur = load(path)
        except ProfileError:
            cur = None                              # a broken file may be replaced by an explicit save
        if cur and expect_revision is not None and cur["revision"] != expect_revision:
            raise ProfileError("這個設定組剛才在別的地方被改過了，這次沒有儲存。請重新載入後再改。")
        if cur:
            p["revision"] = cur["revision"] + 1
            p["created_at"] = cur["created_at"] or p["created_at"]
    seen = (beside(p) or set()) | {r["id"] for r in usr or []}
    p["catalog_version"] = CATALOG_VERSION + (_BESIDE + ",".join(sorted(seen)) if seen else "")
    p["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".tmp{os.getpid()}")
    tmp.write_text(json.dumps(_plain(p), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return p


def strip_force(raw) -> tuple[object, str]:
    """(raw without force_on, note for the user). Import and the save-as of a user without the unlock never carry force_on: it is
    taken out BEFORE validation, whatever its form, so a bad force_on never blocks the rest of the file."""
    if not isinstance(raw, dict) or "force_on" not in raw:
        return raw, ""
    fo = raw.get("force_on")
    q = {k: v for k, v in raw.items() if k != "force_on"}
    if fo is None or fo == []:
        return q, ""
    if not isinstance(fo, list) or any(not isinstance(x, str) for x in fo):
        return q, "原檔的強制開啟欄位格式不對，已略過。"
    ok = list(dict.fromkeys(x for x in fo if x in FORCE_SWITCHES))
    bad = list(dict.fromkeys(x for x in fo if x not in FORCE_SWITCHES))
    return q, (f"有 {len(ok)} 個強制開啟沒有帶過來，要用請解鎖後自己打開" + (f"，另有 {len(bad)} 個不認得的代號已略過" if bad else "") + "。")


def import_copy(raw, existing_names=()) -> dict:
    """A profile read from an exported file becomes a NEW personal profile (new id, revision 1); a name that is
    already used gets a suffix. Confirmations are never part of a profile file. force_on is never imported (strip_force);
    the note for the user is returned under '_force_note' (popped by the caller, ignored by validate)."""
    raw, fnote = strip_force(raw)
    p = validate(raw)
    name, n = p["name"], 2
    while name in set(existing_names):
        name = f"{p['name']}（匯入 {n}）" if n > 2 else f"{p['name']}（匯入）"
        n += 1
    q = new_profile(name[:60], p["disabled_rule_ids"], p["description"])
    q["_unknown"] = p["_unknown"]
    if fnote:
        q["_force_note"] = fnote
    return q


# ---------------------------------------------------------------- effective state, filter, gaps
def effective(cfg: dict, profile: dict | None) -> dict[str, dict]:
    """rule id -> {category, policy, setting, by}. Priority: core protection > config file > profile. A rule the
    config keeps silent stays yaml_off even when the profile also hides it (the profile cannot switch it on)."""
    hidden = set((profile or {}).get("disabled_rule_ids") or []) - guarded(profile)
    yoff = yaml_off(cfg or {})
    forced = forced_rules(cfg or {}, profile)       # owner 2026-12-11: a forced switch that takes effect = its rules run
    out = {}
    for r in RULES:
        if r in yoff and r not in forced:
            setting, by = YAML_OFF, yoff[r]
        elif r in hidden:
            setting, by = HIDDEN, (profile or {}).get("name", "")
        else:
            setting, by = ENABLED, ""
        out[r] = {"category": RULES[r][0], "policy": policy(r), "setting": setting, "by": by}
        if r in forced:
            out[r]["force"] = forced[r]
    return out


def apply(findings: list, profile: dict | None) -> tuple[list, dict[str, int]]:
    """The finding-layer filter. Returns (kept, hidden count per rule, unit = findings before grouping). Order and
    identity of the kept findings are untouched. A rule id that is not in the catalogue is never hidden."""
    hidden = set((profile or {}).get("disabled_rule_ids") or []) - guarded(profile)
    hidden = {r for r in hidden if r in RULES or is_usr(r)}         # v0.6.0: a rule-file rule the profile hides is hidden too
    if not hidden:
        return findings, {}
    kept, n = [], {}
    for f in findings:
        if f.rule in hidden:
            n[f.rule] = n.get(f.rule, 0) + 1
        else:
            kept.append(f)
    return kept, n


def gaps(cfg: dict, profile: dict | None, cross: bool | None = None) -> list[dict]:
    """Coverage gaps of this profile. cross=None: POTENTIAL gaps (before a compare: asked for confirmation);
    cross=True / False: the gaps that really apply to a compare in that mode (printed on the report). Each entry:
    {id, scope, gap, rules (the hidden covers), hash}. A cover the CONFIG keeps silent is not this profile's gap:
    with the check off the other rule reports again (netrules.rule_ctrl_pull) or the range is plainly not run."""
    eff = effective(cfg, profile)
    out = []
    for c in COVER:
        if c["when"] == "cross" and cross is False:
            continue
        if c["when"] == "bnm" and eff["BOM_NETLIST_MISMATCH"]["setting"] != ENABLED:
            continue
        rules = [r for r in c["covers"] if eff[r]["setting"] == HIDDEN]
        if rules:
            out.append({"id": c["id"], "scope": c["scope"], "gap": c["gap"], "rules": rules,
                        "hash": relation_hash(c)})
    return out


def error_asks(cfg: dict, profile: dict | None) -> list[dict]:
    """One entry per rule of ASKED_LATE this profile hides, in the form of gaps() ("kind": "error" tells them apart). Never printed as a
    coverage gap: it is only asked about, and its confirmation is stored the same way."""
    eff = effective(cfg, profile)
    return [{"id": f"can_error:{r}", "scope": RULES[r][2], "gap": f"「{RULES[r][2]}」可能報出 ERROR，關掉後這類 ERROR 也不列入審查", "rules": [r],
             "hash": "can_error-1", "kind": "error"} for r in ASKED_LATE if eff[r]["setting"] == HIDDEN]


TAKES = ("replace", "tune")             # kinds of usr_asks() about what the rule file takes away; the rest is about rules the profile turns off


def usr_asks(cfg: dict, profile: dict | None, usr) -> list[dict]:
    """The same for a rule file (v0.6.0); usr = its rules and tune entries (rulefile/host.catalog_of), None or [] = there is no file.
    "error": an ERROR rule this profile turns off (QA 2026-12-23 S-1: it could be off without anybody having said so). "replace": an INFO
    rule that is on and takes the WARN results of built-in rules out of the list (S-12: the reader sees neither of the two then). "tune": a
    word the file takes out of the list a built-in rule goes by (coordinator 2026-12-24: the nets with that word are looked at no more).
    The hash goes with what the rule judges and with its level, so a version that changes either asks again and a new name does not. A word
    is asked about for itself, whatever the config of a compare has in its list: said once for WAKE, a new version that also takes RST out
    asks for RST alone, and no other config lets a word go that nobody said yes to."""
    from .rulefile import host
    off, out = set((profile or {}).get("disabled_rule_ids") or []), []

    def ask(r: dict, kind: str, gap: str, **more) -> None:
        h = hashlib.sha256(json.dumps([kind, r.get("hash") or "", r["severity"], r.get("replaces") or []], ensure_ascii=False).encode("utf-8"))
        out.append({"id": f"usr_{kind}:{r['id']}", "scope": r.get("name") or r["id"], "gap": gap, "rules": [r["id"]], "hash": h.hexdigest()[:16],
                    "kind": kind, "usr": True, **more})

    for r in usr or []:
        name = r.get("name") or r["id"]
        if r["id"] in off:
            if r["severity"] == "ERROR":
                ask(r, "error", f"「{name}」（{r['id']}）是規則檔的 ERROR 規則，關掉後它抓到的 ERROR 不列入審查")
        elif olds := host.quieter(r, cfg):
            ask(r, "replace", f"「{name}」（{r['id']}，INFO）取代內建的{'、'.join(f'「{RULES[x][2]}」' for x in olds)}（WARN）："
                              "同一個對象兩邊都抓到時，原本的 WARN 不會再出現在預設清單", olds=olds)
    for t in getattr(usr, "tune", ()):
        for w in () if host.empties(t) else t["remove"]:
            h = hashlib.sha256(json.dumps(["tune", t["key"], w], ensure_ascii=False).encode("utf-8"))
            out.append({"id": f"usr_tune:{t['key']}:{w}", "scope": w, "gap": f"規則檔拿掉「{w}」：名稱含這個字的 net 不再檢查{host.looks_at(t['key'])}",
                        "rules": [t["key"]], "hash": h.hexdigest()[:16], "kind": "tune", "usr": True})
    return out


def _speaks(usr) -> bool:
    """Has the rule file anything to ask about: rules, or (a file may have no rule at all) words it takes out of a list."""
    return bool(usr or getattr(usr, "tune", None))


def import_asks(cfg: dict, profile: dict, usr=None) -> list[dict]:
    """What the import of somebody else's profile asks about before that profile is in use (coordinator 2026-12-24: what was judged an ERROR
    is not hidden without a word): every rule it turns off that can be an ERROR, built-in or of the rule file, and with them the rest that
    needs a confirmation, so that nothing is asked a second time behind it. [] = no ERROR rule is off: nothing is asked here.
    [{"rule", "name", "why", "hash"}]; hash = what a rule of the rule file judges, see usr_asks()."""
    off, err = set(profile.get("disabled_rule_ids") or []), can_error(cfg)
    usr = [r for r in usr or [] if r["id"] in off and r["severity"] == "ERROR"]
    if not usr and not off & err:
        return []
    mine = [{"rule": r, "name": RULES[r][2], "why": "；".join(why), "hash": ""} for r in RULES if r in off and (why := needs_confirm(r, cfg))]
    return ([x for x in mine if x["rule"] in err]
            + [{"rule": r["id"], "name": f"{r['name']}（{r['id']}）" if r.get("name") else r["id"], "hash": r.get("hash") or "",
                "why": "規則檔的 ERROR 規則，關掉後它抓到的 ERROR 不列入審查"} for r in usr]
            + [x for x in mine if x["rule"] not in err])


def asks(cfg: dict, profile: dict | None, usr=None) -> list[dict]:
    """Everything of this profile the user confirms once before it acts: the coverage gaps, the late ERROR rules and, with a rule file,
    usr_asks()."""
    return gaps(cfg, profile, None) + error_asks(cfg, profile) + usr_asks(cfg, profile, usr)


def held(profile: dict | None) -> set[str]:
    """The rules of the rule file whose replacing nobody has confirmed for this profile (as_on): both results are listed."""
    return set((profile or {}).get("_no_replace") or [])


def held_words(profile: dict | None) -> set[tuple[str, str]]:
    """The (tune key, word) a rule file takes out of a built-in list that nobody has confirmed for this profile (as_on): they stay in it."""
    return {(k, w) for k, w in (profile or {}).get("_no_cut") or []}


def none_if_all_on(profile: dict | None) -> dict | None:
    """None for the built-in profile, also in the form as_on() gives it to say what held() and held_words() are: a compare with everything on
    goes by None everywhere, with or without something of the rule file that waits."""
    return None if profile is not None and profile["profile_id"] == ALL_ON_ID and ("_no_replace" in profile or "_no_cut" in profile) else profile


# ---------------------------------------------------------------- confirmations (per user, outside the profile)
def _pid(profile: dict) -> str:
    """The profile id confirmations are stored under: one for the built-in profile, whether it is being edited or not."""
    return ALL_ON_ID if profile["profile_id"] == ALL_ON_DRAFT else profile["profile_id"]


def _ckey(profile_id: str, rule: str, rel_hash: str) -> str:
    return f"{profile_id}|{rule}|{CATALOG_VERSION}|{rel_hash}"


def load_confirmations(path) -> dict:
    try:
        d = json.loads(Path(path).read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _records(profile_id: str, g: dict, confirmations: dict) -> dict[str, list]:
    """rule -> the stored confirmations of it for this gap, whatever program version wrote them (v0.5.2: an update must not void them;
    the hash in the key still does when the gap itself has changed)."""
    out: dict[str, list] = {}
    for k, v in confirmations.items():
        pid, rule, _ver, h = (k.split("|") + [""] * 4)[:4]
        if pid == profile_id and h == g["hash"]:
            out.setdefault(rule, []).append(v if isinstance(v, dict) else {})
    return out


def unconfirmed(cfg: dict, profile: dict | None, confirmations: dict, usr=None) -> list[dict]:
    """Potential gaps (and the rest of asks()) of this profile whose combination of switched-off rules the user has not confirmed. A confirmation is of ONE gap
    with the rules that were off then ("sets" of the record): the same rules or fewer of them stay confirmed, one more asks again, for
    this gap only. A record from before v0.5.2 does not say which rules went together, so it counts for one rule alone. "known" = every
    one of these rules was confirmed before and only the program (or the rule file) has changed since: the text of the gap, what the rule
    judges, or that older form of record."""
    if not profile:
        if not _speaks(usr):
            return []
        profile = all_on()                      # hides nothing, but the rule file may still take WARN results out
    out, pid_ = [], _pid(profile)
    for g in asks(cfg, profile, usr):
        want, rec = set(g["rules"]), _records(pid_, g, confirmations)
        if len(want) == 1 and want <= set(rec):
            continue
        if any(want <= set(s) for vs in rec.values() for v in vs for s in (v.get("sets") or []) if isinstance(s, list)):
            continue
        was = {r for r, vs in rec.items() if any("sets" not in v for v in vs)}
        for k, v in confirmations.items():
            pid, rule, _ver, h = (k.split("|") + [""] * 4)[:4]
            if pid == pid_ and h != g["hash"] and isinstance(v, dict) and v.get("gap") == g["id"]:
                was.add(rule)
        out.append(dict(g, known=want <= was))
    return out


def kept_off(profile: dict, only) -> dict:
    """The profile with only those of its switched-off rules that are in `only`."""
    return dict(profile, disabled_rule_ids=[r for r in profile["disabled_rule_ids"] if r in set(only)])


def as_on(cfg: dict, profile: dict | None, confirmations: dict, only=None, usr=None) -> tuple[dict | None, list[dict]]:
    """(the profile as it acts, what is not confirmed). The rules of an unconfirmed gap act as ON until the user confirms them; every other
    switch of the profile stays as it is (v0.5.2, author 2026-12-16: an update silently turned a whole profile into 全部開啟). "_as_on" of the
    returned copy names them, for the pages and the report. only = the rules that are off in the saved profile behind an unsaved draft: just
    these are asked about here (a rule the draft turns off itself is confirmed when it is saved), also when the draft adds another rule to
    the same gap. usr = the rule file this is about (usr_asks); the other way round for what the file takes away: a rule that replaces takes
    nothing out until it is confirmed ("_no_replace"), a word stays in its list ("_no_cut": [tune key, word]). Then the built-in profile is a
    dict too, see none_if_all_on()."""
    base = profile or (all_on() if _speaks(usr) else None)
    if not base:
        return profile, []
    mine = {g["id"] for g in asks(cfg, base, usr)}
    open_ = [g for g in unconfirmed(cfg, base if only is None else kept_off(base, only), confirmations, usr) if g["id"] in mine]
    if not open_:
        return profile, []
    on = sorted({r for g in open_ if g.get("kind") not in TAKES for r in g["rules"]})
    hold = sorted({r for g in open_ if g.get("kind") == "replace" for r in g["rules"]})
    cut = [[g["rules"][0], g["scope"]] for g in open_ if g.get("kind") == "tune"]
    out = dict(base, disabled_rule_ids=[r for r in base["disabled_rule_ids"] if r not in on])
    return dict(out, **({"_as_on": on} if on else {}), **({"_no_replace": hold} if hold else {}), **({"_no_cut": cut} if cut else {})), open_


def confirm(path, cfg: dict, profile: dict, who: str = "", only=None, usr=None) -> dict:
    """Record the user's confirmation of everything asks() names for this profile (only = these ids). Atomic; returns the new store. The
    key keeps the form of the versions before (they look it up as a whole); "sets" = the rules that were off together."""
    path = Path(path)
    store = load_confirmations(path)
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    for g in asks(cfg, profile, usr):
        if only is not None and g["id"] not in only:
            continue
        for r in g["rules"]:
            rec = store.setdefault(_ckey(_pid(profile), r, g["hash"]), {"at": now, "who": who, "gap": g["id"]})
            sets = [s for s in (rec.get("sets") or []) if isinstance(s, list)]
            if not any(set(g["rules"]) <= set(s) for s in sets):
                rec["sets"] = [s for s in sets if not set(s) <= set(g["rules"])] + [sorted(g["rules"])]
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + f".tmp{os.getpid()}")
    tmp.write_text(json.dumps(store, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return store


# ---------------------------------------------------------------- disclosure
def run_lines(s: dict, rulefile: bool | None = True, ran=None) -> list[str]:
    """Run warnings of a compare that used a profile (summary() + findings_hidden). The gap lines are printed
    whatever the filters: they are not findings. rulefile: rules of a rule file ran; False = there was no file, None = it did not run.
    ran: ids of the rules of the file that did run (None = all): of the others nothing is said here (QA 2026-12-24 N-1)."""
    out = force_lines(s)
    usr = [h for h in s.get("hidden_usr") or [] if not rulefile or ran is None or h["rule"] in ran]
    if s.get("as_on"):
        out.append(f"規則設定組「{s['profile']['name']}」關掉的 {len(s['as_on'])} 條規則還沒確認過影響，這次先照開啟處理：{'、'.join(RULES[r][2] for r in s['as_on'])}。")
    if s.get("as_on_usr") and rulefile:
        out.append(f"規則設定組「{s['profile']['name']}」關掉的規則檔 ERROR 規則有 {len(s['as_on_usr'])} 條還沒確認過影響，這次先照開啟處理：{listed(s['as_on_usr'])}。")
    if s["hidden_rules"]:
        names = "、".join(f"{h['name']}（{h['findings']} 筆）" for h in s["hidden_rules"])
        out.append(f"規則設定組「{s['profile']['name']}」：{s['hidden']} 條規則不列入這次審查，"
                   f"{s.get('findings_hidden', 0)} 筆結果（分組前）沒有列出：{names}。檢查本身照常執行。")
    if usr:                         # v0.6.0: rule-file rules the profile hides; said in a line of its own, the numbers above are the built-in rules
        if rulefile:
            out.append(f"規則設定組「{s['profile']['name']}」另外關掉規則檔的規則 {len(usr)} 條，這次沒有列出的結果："
                       + "、".join(f"{h['rule']}（{h['severity'] + '，' if h.get('severity') else ''}{h['findings']} 筆）" for h in usr)
                       + "。規則本身照常執行。")
        else:                       # QA 2026-12-23 P2-1: nothing of a rule file ran, do not say it did
            out.append(f"規則設定組「{s['profile']['name']}」另外記了要關掉規則檔的規則 {len(usr)} 條（"
                       + "、".join(h["rule"] for h in usr)
                       + f"）；這次比對{'的規則檔沒有跑成' if rulefile is None else '沒有帶規則檔'}，這幾條沒有作用。")
    for g in s["gaps"]:
        out.append(f"涵蓋缺口：{g['gap']}（因為隱藏了 {'、'.join(g['rules'])}）。")
    return out


LISTED = 20                             # names in one sentence, the rest is a count


def listed(items: list[dict]) -> str:
    """Rules of a rule file in a sentence: 名稱（代號）, the first LISTED of them. items = {"rule", "name"}."""
    said = "、".join(f"{x['name']}（{x['rule']}）" if x.get("name") and x["name"] != x["rule"] else x["rule"] for x in items[:LISTED])
    return said + (f" 等 {len(items)} 條" if len(items) > LISTED else "")


def _names(rules) -> str:
    """Rule names for a report line: up to 3 names (catalogue order), then 「等 N 條」 for the rest (owner 2026-12-11, AC-06)."""
    rules = [r for r in RULES if r in set(rules)]
    head = "、".join(RULES[r][2] for r in rules[:3])
    return head + (f"等 {len(rules) - 3} 條" if len(rules) > 3 else "")


def force_block(cfg_file: dict, profile: dict | None, before: dict, after: dict, eff_sha: str) -> dict | None:
    """Snapshot section rule_pool.force_on of a compare whose profile carries force_on (None without: snapshot unchanged).
    cfg_file = the config BEFORE forcing; before / after = findings per rule just before / after the profile filter (the count point
    of the hidden-rules line)."""
    ev = force_eval(cfg_file, profile)
    if not ev:
        return None
    hidden = set((profile or {}).get("disabled_rule_ids") or []) - guarded(profile)
    eff, off = [], []
    for e in ev:
        if e["effective"]:
            eff.append({"switch": e["switch"], "rules": e["rules"],
                        "produced": sum(before.get(r, 0) for r in e["rules"]),
                        "reviewed": sum(after.get(r, 0) for r in e["rules"]),
                        "hidden_rules": [r for r in e["rules"] if r in hidden]})
        else:
            off.append({"switch": e["switch"], "why": e["why"], "value": e["value"]})
    return {"effective": eff, "not_effective": off, "effective_config_sha": eff_sha}


def force_lines(s: dict) -> list[str]:
    """Report header lines of the forced switches (design 4.5); [] when the profile has no force_on."""
    fo = s.get("force_on")
    if not fo:
        return []
    name = s["profile"]["name"]
    out = []
    for e in fo["effective"]:
        line = (f"開發者設定組『{name}』強制開啟設定檔關掉的 {e['switch']}（{_names(e['rules'])}）："
                f"產生 {e['produced']} 筆，其中 {e['reviewed']} 筆列入審查。")
        if e["hidden_rules"]:
            line += f"這組有 {len(e['hidden_rules'])} 條被這個設定組隱藏：{_names(e['hidden_rules'])}。"
        out.append(line)
    for e in fo["not_effective"]:
        why = e["why"] + (f"（{e['value']}）" if e["why"] == WHY_BAD else "")
        out.append(f"開發者設定組『{name}』的強制開啟 {e['switch']} 這次沒有生效：{why}。")
    return out


def summary(cfg: dict, profile: dict | None, hidden_counts: dict | None = None, cross: bool | None = None, usr=None) -> dict:
    """Numbers + lines for the page and (stage 2) the report header. 'enabled' here is by SETTING; whether a check
    really ran is added by the compare. usr = the rules of its rule file: their level is written beside the ones that are off."""
    known = {r["id"]: r for r in usr or []}
    on_usr = [{"rule": r, "name": known.get(r, {}).get("name") or ""} for r in (profile or {}).get("_as_on") or [] if r not in RULES]
    eff = effective(cfg, profile)
    cnt = {ENABLED: 0, YAML_OFF: 0, HIDDEN: 0}
    for e in eff.values():
        cnt[e["setting"]] += 1
    hc = hidden_counts or {}
    yo = yaml_off(cfg)          # what the config FILE says (before forcing): yaml_off / yaml_off_rules keep that meaning
    return {"profile": {"id": (profile or all_on())["profile_id"], "name": (profile or all_on())["name"],
                        "revision": (profile or all_on())["revision"], "sha256": content_sha(profile or all_on())},
            "catalog_version": CATALOG_VERSION, "total": len(eff), "enabled": cnt[ENABLED],
            "yaml_off": len(yo), "hidden": cnt[HIDDEN],
            "hidden_rules": [{"rule": r, "name": RULES[r][2], "findings": hc.get(r, 0)}
                             for r, e in eff.items() if e["setting"] == HIDDEN],
            "yaml_off_rules": [{"rule": r, "name": RULES[r][2], "by": yo[r]} for r in RULES if r in yo],
            "gaps": gaps(cfg, profile, cross),
            **({"as_on": on} if (on := [r for r in (profile or {}).get("_as_on") or [] if r in RULES]) else {}),
            **({"as_on_usr": on_usr} if on_usr else {}),
            **({"hidden_usr": off} if (off := [{"rule": r, "findings": hc.get(r, 0), **({"severity": known[r]["severity"]} if r in known else {})}
                                               for r in sorted(set((profile or {}).get("disabled_rule_ids") or [])) if is_usr(r) and r not in RULES]) else {})}


# ---------------------------------------------------------------- where the files live (stage 3: page + main page)
def profile_dir(root) -> Path:
    """Personal profiles: <AutoCheck>/review/rule_profiles/*.json (review/ is carried over by the installer)."""
    return Path(root) / "review" / "rule_profiles"


def confirm_path(root) -> Path:
    return Path(root) / "review" / "rule_pool_confirm.json"


def list_profiles(root) -> tuple[list[tuple[Path, dict]], list[str]]:
    """([(file, profile)] sorted by name, [problem lines of files that could not be read])."""
    ok, bad = [], []
    d = profile_dir(root)
    for f in sorted(d.glob("*.json")) if d.is_dir() else []:
        try:
            ok.append((f, load(f)))
        except ProfileError as e:
            bad.append(f"{f.name}：{e}")
    return sorted(ok, key=lambda x: x[1]["name"]), bad


def for_compare(root, cfg: dict, chosen: str, usr=None) -> tuple[dict | None, list[str]]:
    """The profile the next compare uses. chosen = file name stored by the Rule pool page ('' = all on).
    (profile or None, lines). A non-empty list of lines = the compare must NOT start: the file is gone or broken. Gaps that are not
    confirmed do not stop it (v0.5.2): their rules act as on, see as_on()."""
    p = None
    if chosen:
        try:
            p = load(profile_dir(root) / Path(chosen).name)
        except ProfileError as e:
            return None, [str(e)]
    return as_on(cfg, p, load_confirmations(confirm_path(root)), usr=usr)[0], []


def as_on_line(open_: list[dict]) -> str:
    """The sentence of Rule pool / review / main page about rules that act as on although the profile turns them off."""
    cover = [g for g in open_ if not g.get("kind")]
    rules = list(dict.fromkeys(r for g in cover for r in g["rules"]))
    late = [r for g in open_ if g.get("kind") == "error" and not g.get("usr") for r in g["rules"] if r not in rules]
    usr = [g for g in open_ if g.get("kind") == "error" and g.get("usr")]
    out = ""
    if rules:
        why = "因為程式更新" if all(g.get("known") for g in cover) else "還沒確認過涵蓋缺口"
        out = f"這 {len(rules)} 條規則{why}，暫時照開啟處理：{'、'.join(RULES[r][2] for r in rules)}。"
    if late:                       # screens note 2b: the program did not say before that these can be ERROR
        out += f"這 {len(late)} 條規則可能報出 ERROR，關閉要先確認過一次，暫時照開啟處理：{'、'.join(RULES[r][2] for r in late)}。"
    if "BOM_VALUE_MISMATCH" in late:        # why the list is longer than with the version before
        out += f"「{RULES['BOM_VALUE_MISMATCH'][2]}」以前關掉時漏了問，確認之前清單會多出它的結果。"
    if usr:                        # QA 2026-12-23 S-1; the page may know a rule by the version of the file it was confirmed in
        again = "，內容或等級在新的規則檔改過，要重新確認" if all(g.get("known") for g in usr) else "，關閉要先確認過一次"
        out += f"規則檔的這 {len(usr)} 條是 ERROR 規則{again}，暫時照開啟處理：{listed([{'rule': g['rules'][0], 'name': g['scope']} for g in usr])}。"
    return out


def hold_line(open_: list[dict]) -> str:
    """The same for the rules of the rule file that take WARN results out of the list and wait for a confirmation (QA 2026-12-23 S-12)."""
    wait = [g for g in open_ if g.get("kind") == "replace"]
    if not wait:
        return ""
    return (f"規則檔的這 {len(wait)} 條 INFO 規則會取代 WARN 的內建規則，還沒確認過，先不取代，兩邊都列："
            f"{listed([{'rule': g['rules'][0], 'name': g['scope']} for g in wait])}。")


def cut_line(open_: list[dict]) -> str:
    """The same for the words the rule file takes out of the list of a built-in rule (coordinator 2026-12-24), all of them named."""
    from .rulefile import host
    by: dict[str, list] = {}
    for g in open_:
        if g.get("kind") == "tune":
            by.setdefault(g["rules"][0], []).append(g["scope"])
    return "".join(f"規則檔要拿掉的這 {len(ws)} 個字還沒確認過，下一次比對先不拿掉，名稱含這些字的 net 照常檢查{host.looks_at(key)}：{'、'.join(ws)}。" for key, ws in by.items())


def snap_forced(snap: dict | None) -> dict[str, str]:
    """rule id -> switch for the switches that took effect in a stored compare (snapshot.rule_pool.force_on). {} for a compare
    without force_on (also every compare stored before this feature)."""
    fo = ((snap or {}).get("rule_pool") or {}).get("force_on") or {}
    return {r: e.get("switch", "") for e in (fo.get("effective") or []) for r in (e.get("rules") or [])}


def recompare_lines(snap: dict | None, profile: dict | None, cfg: dict) -> list[str]:
    """Review page: one line per switch the CURRENT profile forces (judged by this config) that the stored compare provably did not
    run (design 4.5, T32): the snapshot has a rule_pool section, its yaml_off_rules (the config of that compare) lists the group,
    and its force_on effective list does not have the switch. No rule_pool section = cannot prove = no line."""
    rp_snap = (snap or {}).get("rule_pool")
    if not rp_snap or not profile:
        return []
    was_off = {x.get("rule") for x in (rp_snap.get("yaml_off_rules") or [])}
    ran = set(snap_forced(snap).values())
    out = []
    for e in force_eval(cfg, profile):
        if e["effective"] and e["switch"] not in ran and any(r in was_off for r in e["rules"]):
            out.append(f"目前設定組強制開啟了 {e['switch']}，這次比對沒有跑它，要重新比對才會有這些結果。")
    return out


def list_line(snap: dict | None, profile: dict | None, cfg: dict) -> str:
    """Review page (backup QA 2026-12-16): the "not installed" word list of today is not the one this compare read the marks with.
    "" when it is the same, or when the compare is too old to have stored its list."""
    was = ((snap or {}).get("input_notes") or {}).get("ni_list")
    if not isinstance(was, list):
        return ""
    from . import stuffing
    try:
        now = stuffing.not_populated(stuffing.with_list(cfg, options_of(profile)["not_populated"]))
    except ValueError:
        return ""
    if {stuffing.norm(x) for x in was} == {stuffing.norm(x) for x in now}:
        return ""
    return "這次比對用的「不上件寫法清單」跟現在的設定組不同，上件狀態以比對當時的清單為準；要照現在的清單，請重新比對。"


def live_hidden(d: dict, profile: dict | None, cfg: dict, snap: dict | None = None) -> str:
    """Owner 2026-12-10 live filter: why the CURRENT profile hides this stored review row ("" = shown). Same rules as
    pipeline.run (rule switches); protected rules are never hidden. Power parts: a compare since v0.5.2 lists them as INFO (snapshot block
    "power", downgrade.LiveJudge), so they are hidden here only for an older one, the way it left them out. Profile None =
    built-in default (every rule on). snap = the stored compare's snapshot: a row of a rule that ran only because
    that compare forced its config switch is hidden ("yaml_off", 設定檔已關閉) when the current profile does not force it; the
    config file on disk is never read for this."""
    import re as _re
    rule, held_ = d.get("規則") or "", held(profile)
    profile = none_if_all_on(profile)
    from .downgrade import POWER_REGEX, POWER_REGEX_OLD, refs_of
    refs = refs_of(d)                       # every part of the row (2026-12-14), not the shown first few; [] = not known, shown
    if rule in guarded(profile):
        return ""
    if profile is not None and rule in set(profile.get("disabled_rule_ids") or []) and (rule in RULES or is_usr(rule)):
        return "rule"
    by = d.get("被規則檔取代")               # v0.6.0 stage C: not listed while the new rule is; back when the profile turns that one off
    if by and by not in held_ and not (profile is not None and by in set(profile.get("disabled_rule_ids") or [])):
        return "replaced"                   # turned off there, or not confirmed: judged below like any other (re-check 2026-12-23 M-2, QA S-12)
    sw = snap_forced(snap).get(rule)        # owner 2026-12-11: ran only because that compare's profile forced its switch
    if sw and sw not in force_list(profile):
        return "yaml_off"
    if "power" in (snap or {}):
        return ""
    o = options_of(profile)
    pc = ((cfg.get("compare") or {}).get("power_parts") or {})
    if refs:
        rx = pc.get("refdes_regex")
        prx = _re.compile(POWER_REGEX_OLD if rx in (None, "", POWER_REGEX) else rx)      # that compare left out by the pattern of its time
        if all(prx.match(r) for r in refs):
            part = rule in (set(pc.get("rules") or []) | {"SPEC_SOURCE_CONFLICT"})
            if not o["include_power"]:
                return "power"          # 2026-12-17: also for the built-in set, whose Power switch is off
            if part and not o["power_part_review"]:
                return "power"
            if not part and not o["power_net_review"]:
                return "power"
        # TP / Coupon OFF: not decided here, see downgrade.LiveJudge and livestate.LiveView.rows
    return ""
