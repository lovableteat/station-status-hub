from __future__ import annotations

import hashlib
from dataclasses import asdict, dataclass, field

SEVERITIES = ("ERROR", "WARN", "INFO")

# evidence key of a rule-file result about a NET (v0.6.0): {"net", "parts", "pins", "pins_n"} = the name to look for on the drawing, the
# parts of the net on the page that shows most of it, and the first of their pins on the net with how many there are. Display only (page, box): RefDes stays empty, because the net is the object and the TP /
# Coupon / Power switches judge a row by its RefDes; no key, no fingerprint and no record contains it.
PLACE = "rulefile_place"
# evidence key of a rule-file result (v0.6.0): what the row is about, in words, where RefDes does not say it (a net; one pin of a
# part). wording_zh puts it in front of the name of the rule. Display only, like PLACE.
ABOUT = "rulefile_about"

CATEGORIES = {
    "DRC": "Basic DRC (on new revision)",
    "CAPV": "Capacitor voltage derating",
    "CONN": "Connectivity changes (A -> B)",
    "PART": "Part / value / stuffing changes (A -> B)",
    "BOM": "BOM changes (A -> B)",
    "BOMCHK": "BOM vs netlist consistency",
    "NAMING": "Naming rule",
    "NETRULE": "Netlist rules from pin names (on new revision)",
    "I2C": "I2C map (on new revision; test state, all INFO)",
    "USR": "Rule file rules (on new revision)",       # v0.6.0: only a compare that was given a rule file has such findings
}


# one line per rule: why it matters / how to check (printed in the report)
RULE_HELP = {
    "GROUND_ISLAND": "Floating ground = undefined reference. Check the IC datasheet for an internal AGND/GND tie; "
                     "otherwise add a 0R / net-tie at the IC ground pad.",
    "SINGLE_PIN_NET": "Usually a wire missing its net label or an off-page connector typo. If intentional, "
                      "name it SNN_* / NC_* so it is reported as INFO.",
    "AUTO_NET_NAME": "Tool-generated name means an unlabeled wire; the net often got split from its intended "
                     "partner. Compare with the old revision's net of the same pins.",
    "FLOATING_AFTER_DNP": "In this build every other part on the net is DNP, so the pin floats. Confirm the "
                          "datasheet allows open (internal pull / NC) or stuff a pull resistor.",
    "TWO_PIN_SHORTED": "Both pins on one net: the part does nothing. Usually a wrong net label on one side.",
    "SIMILAR_NET_NAMES": "Names that differ only by case or separator are separate nets to the netlister.",
    "TIE_BETWEEN_RAILS": "A stuffed 0R / bead / fuse shorts two different voltages.",
    "GND_WORD_NONZERO": "A net named as a ground takes a non-zero voltage through its ties.",
    "TIE_VOLT_MISMATCH": "The two ends of a stuffed tie were resolved to different voltages.",
    "VOLT_TRACE_CONFLICT": "Series resistors lead a weak-name net to two different voltages; none taken.",
    "MLCC_DERATING": "Owner rule A (v0.5.4): MLCC rated voltage >= factor x working voltage x (1 - tolerance), "
                     "compared directly, not rounded up (built-in 1.2 x, 0: 5V passes with 6V). Working voltage = "
                     "|V(net1)-V(net2)|. Column Req = the suggested common rating. A value found through a series "
                     "resistor is an upper bound: judged only against 0 V.",
    "NON_MLCC_RATIO": "No derating rule defined for polymer / electrolytic / tantalum yet: ratio for review.",
    "CAP_NO_RATING": "Working voltage is known but no rated voltage was read from the BOM value text or the symbol "
                     "value: not checked. A usage remark is never taken as the rating.",
    "CAP_RATING_CONFLICT": "BOM, netlist VALUE and DSN properties give different rated voltages. With a BOM its value is used; "
                           "without one the rating is undetermined and the derating is NOT checked.",
    "RAIL_VOLT_SKU": "The part that brought this rail its voltage is not installed in the chosen SKU. Enter the voltage in rail_map.csv.",
    "CAP_UNRESOLVED": "Net voltage could not be derived from the name. Fill rail_map_todo.csv and re-run.",
    "CAP_ONLY_NET": "Every pin on the net belongs to a capacitor: nothing drives or uses it. Usually a wrong rail label.",
    "NET_SHORTED": "Two nets that were separate in the old revision are now one (through 0R / bead / series R). "
                   "One root cause behind the split / moved / single-pin findings listed in the detail.",
    "PIN_ISOLATED": "A pin that had connections in the old revision is now alone on its net (open).",
    "BOM_NI_CONFLICT": "Company BOM and the schematic NI marking (DSN Optional, chosen SKU column) disagree; the BOM decides DNP.",
    "STUFF_MARK_CONFLICT": "Two install marks of the drawing contradict each other and no company BOM settles it. Correct the wrong one.",
    "NET_RENAMED": "Pure rename is harmless unless the new name is tool-generated or breaks a naming rule.",
    "NET_SPLIT": "Pins left the net they shared in the old revision. Typical cause: deleted wire / lost label.",
    "NET_MERGED": "Two nets became one. Check for an accidental short via label or wire.",
    "PIN_MOVED": "Pin connected to a different net than in the old revision. Confirm against the change list.",
    "PINS_SWAPPED": "Two pins of one part exchanged nets: classic symbol/pinout error unless intended.",
    "PIN_SWAP_EQUIV": "2-pin non-polarized part flipped: electrically identical, listed for completeness.",
    "PIN_DISCONNECTED": "Pin lost its connection between revisions.",
    "PIN_CONNECTED": "Pin newly connected between revisions.",
    "SYMBOL_PINS_CHANGED": "The symbol was replaced and its pin numbers changed: one whole-part verdict in place of one "
                           "row per renumbered pin. WARN = the pin order cannot be proven from the nets, check it by hand.",
    "PART_ADDED": "New part: confirm it is in the declared change list.",
    "PART_REMOVED": "Removed part: check what its nets depend on now (e.g. a removed net-tie).",
    "PART_SYMBOL_CHANGED": "Value / footprint change: confirm against the change list and BOM.",
    "SPEC_SOURCE_CONFLICT": "Cross-design compare: netlist VALUE / footprint / BOM text / DSN property of one part give "
                            "different value / size / rating. Confirm which source is right.",
    "STUFF_CHANGED": "Build option changed. A block of changes on one page usually means a circuit swap.",
    "BOM_PN_CHANGED": "Main PN changed. Same description = second-source swap; otherwise review the spec.",
    "BOM_ALT_CHANGED": "Approved alternates changed.",
    "BOM_REF_NOT_IN_NETLIST": "BOM places a part the schematic does not have.",
    "BOM_VALUE_MISMATCH": "Schematic value and BOM part disagree: one of them is wrong.",
    "BOM_MPN_NOT_FOUND": "Symbol MPN not among BOM main/alternates. Often a generic symbol; confirm pin-compatibility.",
    "BOM_NETLIST_MISMATCH": "G0: BOM and netlist disagree on this part (PN property vs BOM Number + AML, else symbol "
                            "value / MPN vs BOM text). Many of them = BOM and netlist of different revisions.",
    "BOM_QTY_MISMATCH": "BOM quantity does not match the RefDes count on the line.",
    "BOM_DUP_REFDES": "Same RefDes on two BOM lines.",
    "BOM_SOCKET_LINKED": "BOM wrote the location as 'FOR <socket>'; the part stacked on that socket in the netlist "
                         "was found by its pins and counted as built. Check the mapping once.",
    "BOM_REF_UNRESOLVED": "A BOM Ref Des entry is not a RefDes and could not be mapped to one netlist part; that "
                          "part is treated as DNP. Fix the pattern in config bom.socket or the BOM.",
    "BOM_ALT_ORPHAN": "Agile substitute (Main / Sub = S) whose Find Num matches no main item above it.",
    "STRAP_PU_PD_BOTH": "Strap / address pin with both pull-up and pull-down stuffed: undefined level or a rail "
                        "short (0R both sides). Keep one side DNP.",
    "OD_NO_PULLUP": "Open-drain node with no stuffed pull-up: it can only go low. Stuff the pull-up.",
    "OD_PULLUP_OFFBOARD": "Open-drain node without an on-board pull-up that leaves through a connector: confirm the "
                          "pull-up on the other board.",
    "OD_PULLUP_UNKNOWN": "Open-drain node pulled toward a rail / net of unknown voltage: add it to rail_map.csv "
                         "or confirm the source on the other board.",
    "OD_PULLUP_STRONG": "Parallel pull-up below Rp(min) = (V - VOL) / IOL: the driver cannot reach VOL.",
    "CTRL_PULL_NONE": "Control-signal net (PRSNT / EN / RST / PG / ALERT ... in the name) whose built resistor network "
                      "reaches no rail or ground: leaves through a connector (N1, WARN: confirm the pull on the other "
                      "board) or only has on-board receivers (N2, INFO: confirm the driver is push-pull).",
    "PULLUP_OVERVOLT": "Node pulled above the receiver's own supply: check the pin's abs max / tolerance.",
    "I2C_ADDR_CONFLICT": "Two built devices decode to the same 7-bit address in one address space (mux channels "
                         "are separate spaces, buffer sides are one).",
    "I2C_PU_DUPLICATE": "More than one built pull-up on one line of one segment: keep one, DNP the other.",
    "I2C_NO_PULLUP": "Segment without a built pull-up that leaves through a connector: confirm the pull-up on the "
                     "other board.",
    "I2C_RISE_BUDGET": "Pull-up too weak for the rise time: allowed capacitance tr / (k x Rp) minus the pin capacitances "
                       "leaves less than the margin for traces. Lower the pull-up value or the bus speed.",
    "I2C_SDA_SPLIT": "Device with split SDA pins (LM5066 SDAI / SDAO) not tied together: it can write but not read "
                     "(or the reverse).",
    "I2C_ADDR_PIN_FLOAT": "Address pin left open on a part whose datasheet defines only tied states.",
    "I2C_ADDR_UNRESOLVED": "Strap state unknown or conflicting, or the state combination is not in the address table.",
    "I2C_ADDR_PART_DIFF": "Symbol, BOM main and alternates decode to different addresses with the same straps.",
    "I2C_LIB_MISSING": "Part not in config/i2c_devices.yaml (or no address table yet): strap states listed only.",
    "I2C_DECLARED_MISMATCH": "I2C block diagram (transcribed csv) disagrees with the netlist: RefDes, part, address, "
                             "series / pull-up value or DNP.",
    "I2C_UNDECLARED_DEVICE": "Built I2C device that the I2C block diagram does not show.",
    "PULLUP_BACKPOWER": "Pull-up rail stays on longer than the receiver's supply: back-power through the input ESD "
                        "diode when that rail is off.",
}


@dataclass
class Finding:
    category: str
    rule: str
    severity: str
    title: str
    detail: str = ""
    refdes: list[str] = field(default_factory=list)
    nets: list[str] = field(default_factory=list)
    pins: list[str] = field(default_factory=list)       # "R12.1"
    page: int | None = None
    page_title: str = ""
    evidence: dict = field(default_factory=dict)        # {"A": ..., "B": ...}
    status: str = ""                                    # NEW / EXISTING for DRC-type checks
    key: str = ""                                       # stable identity used for NEW/EXISTING + waivers
    id: str = ""
    related: list[str] = field(default_factory=list)    # ids of findings sharing a RefDes
    # 2026-12-09 (rule fix D04): "" = normal result, "UNKNOWN" = the tool cannot judge (input incomplete / no
    # evidence). Never read by key / id / severity / status. verdict_reasons = [{code, side, note}], all kept.
    verdict: str = ""
    verdict_reasons: list[dict] = field(default_factory=list)
    # 2026-12-14: a net rule that shows only the first parts of a long net (refdes is cut for reading) puts EVERY part of the net
    # here. Any test of the form "all parts of this row are X" reads scope_refs(), never the cut list. Not part of key / id / JSON.
    refdes_all: list[str] = field(default_factory=list)

    def finalize(self) -> "Finding":
        if not self.key:
            self.key = "|".join([self.rule, ",".join(sorted(self.refdes)), ",".join(sorted(self.nets)),
                                 ",".join(sorted(self.pins))])
        self.id = f"{self.category}-{hashlib.sha1(self.key.encode()).hexdigest()[:6].upper()}"
        return self

    def to_dict(self) -> dict:
        d = asdict(self)
        d.pop("refdes_all")
        return d


def scope_refs(o) -> list[str]:
    """Every RefDes a Finding / TrackRow speaks about: the full list when the shown one may be cut, else the shown one."""
    return list(getattr(o, "refdes_all", None) or o.refdes or [])


def sort_findings(fs: list[Finding]) -> list[Finding]:
    cat_order = list(CATEGORIES)
    return sorted(fs, key=lambda f: (cat_order.index(f.category) if f.category in cat_order else 99,
                                     SEVERITIES.index(f.severity), 0 if f.status == "NEW" else 1,
                                     f.page or 999, f.title))
