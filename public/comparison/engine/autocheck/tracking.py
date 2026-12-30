"""Tracking rows: the unit that RDs disposition, that waivers key on, and that PDF destinations point at.

A Finding may group many parts (root-cause grouping). For tracking we expand it back to one row per
part (part-level rules), one row per pin (pin-level rules) or one row per net (net-level rules).

Each row carries a stable *key* that survives a netlist re-export:
  part level  RULE|RefDes            e.g. MLCC_DERATING|C693
  pin level   RULE|RefDes.pin        e.g. PIN_MOVED|C1140.2
  net level   RULE|<named net>       e.g. GROUND_ISLAND|AGND
              RULE|<pin list>        when the net is tool-named (N12345) or the rule is about pins moving
The group finding id (DRC-439F66 ...) is NOT part of the key: it changes whenever the group membership
changes. `dest_name(key)` turns a key into a PDF named destination / URL fragment.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .findings import Finding

# rule -> tracking level. Rules not listed are part level.
RULE_LEVEL = {
    "GROUND_ISLAND": "net", "SINGLE_PIN_NET": "net", "AUTO_NET_NAME": "net", "SIMILAR_NET_NAMES": "net",
    "CAP_UNRESOLVED": "net", "RAIL_VOLT_SKU": "net", "NET_RENAMED": "net", "NET_SPLIT": "net", "NET_MERGED": "net",
    "PIN_MOVED": "pin", "PIN_DISCONNECTED": "pin", "PIN_CONNECTED": "pin",
    "STRAP_PU_PD_BOTH": "net", "OD_NO_PULLUP": "net", "OD_PULLUP_OFFBOARD": "net", "OD_PULLUP_STRONG": "net", "OD_PULLUP_UNKNOWN": "net",
    "PULLUP_OVERVOLT": "net", "PULLUP_BACKPOWER": "net",
    "I2C_PU_DUPLICATE": "net", "I2C_NO_PULLUP": "net", "I2C_RISE_BUDGET": "net",
    "DECOUPLE_MISSING": "net", "DECOUPLE_NO_SMALL": "net", "PULLUP_DOUBLE": "net",
    "CAP_ONLY_NET": "net", "PIN_ISOLATED": "pin",
    "CTRL_PULL_NONE": "net",      # 乙 2026-12-02: key CTRL_PULL_NONE|<key net>, one row per resistor network
}
_PIN_KEYED_NET_RULES = ("NET_SPLIT", "NET_MERGED", "AUTO_NET_NAME")
_KEY_AS_IS_RULES = ("FET_GATE_LEVEL", "NET_SHORTED")   # NET_SHORTED|<old net>,<old net> (2026-10-22)          # part-level rules whose Finding.key already carries the pin
_JOINT_PART_RULES = ("I2C_ADDR_CONFLICT", "I2C_DECLARED_MISMATCH")   # one row per part, but ONE fact about all of them (others = groups)
_AUTO_NET = re.compile(r"^N\d+$")


@dataclass
class TrackRow:
    key: str
    gid: str                 # group finding id (for cross-reference with the PDF report)
    category: str
    rule: str
    severity: str
    status: str
    page: int | None
    page_title: str
    refdes: list[str]        # parts to box on the schematic
    pins: list[str]
    nets: list[str]
    title: str
    detail: str
    related: list[str] = field(default_factory=list)
    evidence: dict = field(default_factory=dict)   # {"A": old net, "B": new net} for net-level diff rows (2026-10-27 annotate)
    # root-cause grouping (2026-10-27 B-full, link_root_causes): parent = tracking KEY of the root-cause row this row is a
    # consequence of ("" = top-level); children = keys of the rows grouped under this one. Keys, never #n: the row number
    # is assigned per run. Parent / child rows keep their own key / severity / status / title / detail (regression rule).
    parent: str = ""
    children: list[str] = field(default_factory=list)
    # 2026-12-09 (rule fix D04): copied from the Finding in every branch of expand_rows. "UNKNOWN" rows are listed
    # apart, get no box, and are never a parent or a child.
    verdict: str = ""
    verdict_reasons: list[dict] = field(default_factory=list)
    # 2026-12-14: every part of the net when the Finding's shown list may be cut (findings.scope_refs); [] = refdes is complete
    refdes_all: list[str] = field(default_factory=list)

    @property
    def dest(self) -> str:
        return dest_name(self.key)


def dest_name(key: str) -> str:
    """PDF named destination / URL fragment: only [A-Za-z0-9._-], '|' -> '_'."""
    return re.sub(r"[^A-Za-z0-9._-]+", "_", key).strip("_")


def _rd(pin: str) -> str:
    return pin.rsplit(".", 1)[0]


def _detail_for(refdes: str, detail: str) -> str:
    """Pick the line of a grouped detail that belongs to one RefDes; drop the 'RefDes: ...' roster line."""
    lines = detail.split("\n")
    for s in (x.strip() for x in lines):
        if s.startswith(refdes + " ") or s.startswith(refdes + ":") or s.startswith(refdes + "."):
            return s
    return "\n".join(x for x in lines if not x.startswith("RefDes:"))


def _pins_from_detail(detail: str) -> list[str]:
    if "pins:" not in detail:
        return []
    seg = detail.split("pins:", 1)[1].split("\n")[0]
    out = [p.strip().split(" ")[0].rstrip(".;,") for p in seg.split(",") if p.strip()]
    return [p for p in out if "." in p]


def expand_rows(findings: list[Finding], cap_rows: list[dict] | None = None, design=None) -> list[TrackRow]:
    """design: the B-side Design, used to give each part-level row its own page (a grouped finding
    carries only the group's first page)."""
    cap = {r["refdes"]: r for r in (cap_rows or [])}
    rows: list[TrackRow] = []

    def page_of(refdes: str, default_page, default_title):
        if design is not None and refdes:
            p = design.page_of(refdes)
            if p:
                return p, design.page_title(p)
        return default_page, default_title

    for f in findings:
        level = RULE_LEVEL.get(f.rule, "part")
        base = dict(gid=f.id, category=f.category, rule=f.rule, severity=f.severity, status=f.status,
                    page=f.page, page_title=f.page_title, title=f.title, related=list(f.related),
                    verdict=getattr(f, "verdict", ""), verdict_reasons=list(getattr(f, "verdict_reasons", None) or []))
        if level == "net":
            named = [n for n in f.nets if not _AUTO_NET.match(n)]
            pins = list(f.pins) or (_pins_from_detail(f.detail) if f.rule == "AUTO_NET_NAME" else [])
            by_pins = bool(pins) and (not named or f.rule in _PIN_KEYED_NET_RULES)
            tail = ",".join(sorted(pins)) if by_pins else (named[0] if named else ",".join(sorted(f.refdes)))
            # parts to box: pins' parts first, else every member part
            refs = sorted({_rd(p) for p in pins}) or list(f.refdes)
            full = getattr(f, "refdes_all", None) or (f.refdes if set(f.refdes) - set(refs) else [])    # Codex round 4: the pins name
            # the ICs only, the parts next to them (capacitors, pull-ups) still count when a switch asks what the row is about
            rows.append(TrackRow(key=f"{f.rule}|{tail}", refdes=refs, pins=pins, nets=list(f.nets),
                                 refdes_all=list(dict.fromkeys([*refs, *full])) if full else [], detail=f.detail, evidence=dict(f.evidence or {}), **base))
        elif level == "pin":
            for p in f.pins or [""]:
                nets = ([f.evidence.get("A", ""), f.evidence.get("B", "")] if f.evidence else list(f.nets))
                pg, pt = page_of(_rd(p) if p else "", f.page, f.page_title)
                rows.append(TrackRow(key=f"{f.rule}|{p}", refdes=[_rd(p)] if p else [], pins=[p] if p else [],
                                     nets=[n for n in nets if n], detail=f.detail, evidence=dict(f.evidence or {}),
                                     **{**base, "page": pg, "page_title": pt}))
        elif f.rule in _KEY_AS_IS_RULES or f.category == "USR":      # v0.6.0: a rule-file finding is one result (or one rule's
            # undetermined results together), its key names the object; a row per part would number two pins of one part by their order
            # one row per finding, key = Finding.key (RULE|RefDes or RULE|RefDes.<pin> for each half of a dual FET):
            # the #n collision suffix would move with finding order (QA 2026-10-21 C1)
            r = f.refdes[0] if f.refdes else ""
            pg, pt = page_of(r, f.page, f.page_title)
            rows.append(TrackRow(key=f.key, refdes=list(f.refdes), pins=list(f.pins), nets=list(f.nets),
                                 detail=f.detail, evidence=dict(f.evidence or {}),
                                 **{**base, "page": pg, "page_title": pt}))
        else:
            refs = f.refdes or [""]
            joint = list(f.refdes) if len(f.refdes) > 1 and f.rule in _JOINT_PART_RULES else []
            for r in refs:
                pins = [p for p in f.pins if _rd(p) == r]
                nets = list(f.nets)
                detail = _detail_for(r, f.detail) if len(refs) > 1 else f.detail
                if f.category == "CAPV" and r in cap and f.rule != "CAP_RATING_CONFLICT":
                    c = cap[r]
                    # "required X V" is the slot wording_zh._cap_row reads. Other CAPV rows keep the suggested common
                    # rating there (their text and replies stay put); an MLCC_DERATING row puts the real requirement
                    # (the title's number) there and the suggestion after it. An upper-bound stress keeps its note and
                    # the resistor path (Codex r2 #24/#25, r3 #6/#7)
                    ev = f.evidence or {}
                    need = ev.get("required") if f.rule == "MLCC_DERATING" else None
                    req = (f"required {need:g} V (suggested {c.get('required') or '?'} V)" if isinstance(need, (int, float))
                           else f"required {c.get('required') or '?'} V")
                    ups = [s for s in (c.get("src1"), c.get("src2")) if s and "上界" in str(s)]
                    detail = (f"{c['value']} | {c['net1']} {c['v1'] or '?'} V / {c['net2']} {c['v2'] or '?'} V | "
                              f"rated {c['rated']} V, stress {c['stress'] or '?'} V, {req}"
                              f" | {c['verdict']}"
                              + (f" | 以上界值計算，實際應力可能較低（{'; '.join(ups)}）" if ev.get("upper_bound") else ""))
                    nets = [c["net1"], c["net2"]]
                pg, pt = page_of(r, f.page, f.page_title)
                rows.append(TrackRow(key=f"{f.rule}|{r}", refdes=[r] if r else [], pins=pins, nets=nets, refdes_all=joint,
                                     detail=detail, evidence=dict(f.evidence or {}),
                                     **{**base, "page": pg, "page_title": pt}))
    # keys must be unique: a part can legitimately hit the same rule twice only via different findings
    seen: dict[str, int] = {}
    for r in rows:
        if r.key in seen:
            seen[r.key] += 1
            r.key = f"{r.key}#{seen[r.key]}"
        else:
            seen[r.key] = 0
    sev = {"ERROR": 0, "WARN": 1, "INFO": 2}
    rows.sort(key=lambda r: (sev.get(r.severity, 9), 0 if r.status == "NEW" else 1, r.page or 999, r.key))
    return rows


# ----------------------------------------------------------------------------------- root-cause grouping (B-full)
SEV_RANK = {"ERROR": 0, "WARN": 1, "INFO": 2}

# parent rule -> child rules it may claim (config rootcause.parents overrides). Matching is per parent rule:
#   NET_SHORTED  movers (NET_SPLIT / NET_MERGED / PIN_MOVED / PIN_DISCONNECTED / PIN_CONNECTED): a pin in evidence.pins
#                (every pin that moved into the short); left-behind rows (SINGLE_PIN_NET / PIN_ISOLATED): their A-side net
#                is one of the old nets (evidence.old_nets) or, for PIN_ISOLATED, an old companion is a part that moved
#                (evidence.A_parts vs evidence.sides[].parts). Pin intersection alone can never catch the left-behind end:
#                PIN_ISOLATED is by definition alone in B while the short's home holds >= 2 pins (QA 2026-10-27).
#   CAP_ONLY_NET the cap-only net is one of the child's nets; NET_SPLIT must have moved ONTO that net (evidence.B).
DEFAULT_PARENTS = {
    "NET_SHORTED": ["NET_SPLIT", "NET_MERGED", "PIN_MOVED", "PIN_DISCONNECTED", "PIN_CONNECTED", "PIN_ISOLATED",
                    "SINGLE_PIN_NET"],
    "CAP_ONLY_NET": ["MLCC_DERATING", "CAP_UNRESOLVED", "NET_SPLIT"],
}
_LEFT_BEHIND = ("SINGLE_PIN_NET", "PIN_ISOLATED")


def _is_child_of(parent: TrackRow, child: TrackRow) -> bool:
    ev = parent.evidence or {}
    cev = child.evidence or {}
    if parent.rule == "NET_SHORTED":
        if child.status == "EXISTING":
            return False      # already there in A (a 1-pin test-point stub behind a series R): not a consequence of the short
        moved = set(ev.get("pins") or [])
        if set(child.pins) & moved:
            return True
        if child.rule in _LEFT_BEHIND:
            old_nets = {n for side in (ev.get("old_nets") or []) for n in side} | set(ev.get("A") or [])
            a_net = cev.get("A") if child.rule == "PIN_ISOLATED" else (child.nets[0] if child.nets else None)
            if a_net and a_net in old_nets:
                return True
            moved_parts = {p for side in (ev.get("sides") or []) for p in side.get("parts", [])}
            if set(cev.get("A_parts") or []) & moved_parts:
                return True
        return False
    if parent.rule == "CAP_ONLY_NET":
        net = parent.nets[0] if parent.nets else None
        if not net or net not in child.nets:
            return False
        if child.rule == "NET_SPLIT":
            return cev.get("B") == net
        return True                               # (the v0.1 CAP_UNRESOLVED summary row has no nets: excluded above)
    return False                                  # a parent rule listed in config but not handled here never matches


def link_root_causes(rows: list[TrackRow], cfg: dict | None = None, power=lambda r: False) -> int:
    """Set TrackRow.parent / children in place (rows already sorted by expand_rows, so "first parent" = lowest #n).
    power(row): about power parts only (downgrade.Power.only). Such a row and any other are never parent and child (v0.5.2): a WARN
    under an INFO parent would be folded away and left out of the rows to reply to.
    A child has one parent; a parent-rule row is never a child. Deterministic: row order is a total order on the key.
    Returns the number of child rows."""
    rc = ((cfg or {}).get("rootcause") or {})
    for r in rows:
        r.parent, r.children = "", []
    if rc.get("enabled", True) is False:
        return 0
    parents_cfg = rc.get("parents") or DEFAULT_PARENTS
    parents = [r for r in rows if r.rule in parents_cfg and not r.verdict]
    if not parents:
        return 0
    parent_rules = set(parents_cfg)
    of_power = {id(p): power(p) for p in parents}
    n = 0
    for c in rows:
        if c.rule in parent_rules or c.verdict:      # an UNKNOWN row is neither parent nor child (D04 4.4): the valid
            continue                                 # children of an UNKNOWN parent simply stay top-level
        pw = power(c)
        for p in parents:
            if of_power[id(p)] == pw and c.rule in (parents_cfg.get(p.rule) or []) and _is_child_of(p, c):
                c.parent = p.key
                p.children.append(c.key)
                n += 1
                break
    return n


def box_severity(row: TrackRow) -> str:
    """The severity that decides whether a row gets a box on the drawing (annotate.box_severities). A row the TP / Coupon / Power switch
    took down to INFO (dg_reason set) is boxed by its TOOL severity, so it keeps its box and is drawn the INFO way (blue, thin):
    Coupon switch design v2 3.4 point 2 / 3a (owner-approved mockups), coordinator 2026-12-12. Every other row: its own severity."""
    if getattr(row, "dg_reason", "") and getattr(row, "tool_severity", ""):
        return row.tool_severity
    return row.severity


def child_boxed(row: TrackRow, parent: TrackRow | None, parent_located: bool, cfg: dict | None = None) -> bool:
    """PDF box policy for a child row (owner decision A, 2026-10-27): a child's box is dropped only when its parent is
    boxed on the SAME drawing and the child is not more severe than the parent; rules in annotate.child_keep_box_rules
    (PIN_ISOLATED: the open end sits elsewhere on the page, the parent's box does not mark it) always keep their box.
    A top-level row is always boxed (subject to annotate.box_severities, checked by the caller)."""
    acfg = ((cfg or {}).get("annotate") or {})
    if not row.parent or parent is None or not acfg.get("hide_child_boxes", True):
        return True
    if row.rule in set(acfg.get("child_keep_box_rules") or []):
        return True
    box_sev = set(acfg.get("box_severities", ["ERROR", "WARN"]))
    if box_severity(parent) not in box_sev or not parent_located:
        return True
    return SEV_RANK.get(row.severity, 9) < SEV_RANK.get(parent.severity, 9)
