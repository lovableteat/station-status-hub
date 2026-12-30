"""Severity of every rule in ONE place (v0.5.5, proposal 8.1). Rule id + case -> ERROR / WARN / INFO.

LOOKUP   rules whose severity is read from here: level(rule, case). The check decides the case, never the severity.
WRITTEN  rules whose severity is still written in the check: registered as it stands, nothing reads it at run time. To change one, move
         the rule to LOOKUP.
CONFIG   rules whose severity is a setting: rule -> config key.
tests/test_v055_severity_table.py reads the program text: a severity written in a check that is not registered here fails, and so does a
rule that is looked up here AND still has a severity written in the check. Moving this table into the rule file is v0.6.0.
The TP / Coupon / Power switches (downgrade.py) and the Rule pool act on the finished finding and are not cases of a rule."""
from __future__ import annotations

# A pin that sits on another net than in the old revision (checks/rewire.py holds the definition of every class)
REWIRE = {
    "E1": "ERROR",              # power <-> ground
    "E2": "ERROR",              # power -> another power net of another, proven voltage
    "E3": "ERROR",              # power -> another power net, both in both revisions, never tied
    "E4": "ERROR",              # a powered pin left alone on a net of its own
    "E2/no_bom": "WARN", "E3/no_bom": "WARN",          # two-pin part, new revision without a BOM: may be a select position
    "E2/way_back": "WARN", "E3/way_back": "WARN",      # two-pin part, another position leads back to the old rail
    "E1/unknown": "WARN", "E2/unknown": "WARN", "E3/unknown": "WARN", "E4/unknown": "WARN",      # part itself: installed or not is open
    "E1/off": "WARN", "E2/off": "WARN", "E3/off": "WARN",      # not installed in the new revision (installed in the old one)
    "E1/exchange": "WARN", "E2/exchange": "WARN", "E3/exchange": "WARN",      # looks like a RefDes exchange, value / footprint / BOM line differ
    "E1/polarity": "WARN",      # two-pin capacitor turned round across power and ground, polarised or not cannot be told
    "W1": "WARN",               # power -> power, tied by 0 ohm / bead
    "S": "WARN",                # one more small resistor in series
    "U": "WARN",                # power -> power, relation unclear
    "W2": "WARN",               # signal <-> power / ground
    "W3": "WARN",               # signal -> signal, ground -> ground
    "off": "INFO",              # the part is installed in neither revision
    "refdes": "INFO",           # parts of the same kind only exchanged their RefDes
}
LOOKUP = {
    "PIN_MOVED": REWIRE, "NET_SPLIT": REWIRE, "NET_MERGED": REWIRE, "PINS_SWAPPED": REWIRE,
    "PIN_SWAP_EQUIV": {"": "INFO"},
    "STRAP_PU_PD_BOTH": {"divider": "WARN", "short": "ERROR"},          # owner 2026-12-22: 0 ohm against 0 ohm stays ERROR
    "OD_NO_PULLUP": {"no_position": "ERROR", "position": "WARN", "maybe": "INFO"},      # owner 2026-12-22 / 12-23
}
WRITTEN = {
    "PART_REMOVED": {"WARN"}, "PART_ADDED": {"WARN"}, "PART_SYMBOL_CHANGED": {"WARN", "INFO"}, "STUFF_CHANGED": {"WARN"},
    "SYMBOL_PINS_CHANGED": {"WARN", "INFO"}, "BOM_PN_CHANGED": {"WARN", "INFO"}, "BOM_ALT_CHANGED": {"INFO"},
    "NET_RENAMED": {"WARN", "INFO"}, "PIN_DISCONNECTED": {"WARN"}, "PIN_CONNECTED": {"WARN"},
    "NET_SHORTED": {"ERROR", "WARN", "INFO"}, "PIN_ISOLATED": {"ERROR", "WARN"},
    "MLCC_DERATING": {"ERROR", "WARN"}, "NON_MLCC_RATIO": {"INFO"}, "CAP_UNRESOLVED": {"WARN", "INFO"}, "CAP_RATING_CONFLICT": {"WARN"},
    "CAP_NO_RATING": {"WARN"}, "RAIL_VOLT_SKU": {"WARN"},
    "TIE_BETWEEN_RAILS": {"ERROR", "WARN"}, "TIE_VOLT_MISMATCH": {"WARN"}, "GND_WORD_NONZERO": {"WARN"}, "VOLT_TRACE_CONFLICT": {"WARN"},
    "SINGLE_PIN_NET": {"WARN", "INFO"}, "FLOATING_AFTER_DNP": {"WARN", "INFO"}, "TWO_PIN_SHORTED": {"WARN", "INFO"},
    "GROUND_ISLAND": {"ERROR"}, "SIMILAR_NET_NAMES": {"WARN"},
    "BOM_QTY_MISMATCH": {"ERROR"}, "BOM_DUP_REFDES": {"ERROR"}, "BOM_ALT_ORPHAN": {"ERROR"},
    "BOM_REF_NOT_IN_NETLIST": {"ERROR"}, "BOM_VALUE_MISMATCH": {"ERROR"}, "BOM_SOCKET_LINKED": {"INFO"}, "BOM_REF_UNRESOLVED": {"WARN"},
    "STUFF_MARK_CONFLICT": {"WARN"},
    "OD_PULLUP_UNKNOWN": {"INFO"}, "OD_PULLUP_OFFBOARD": {"INFO"}, "OD_PULLUP_STRONG": {"WARN", "INFO"},
    "PULLUP_OVERVOLT": {"WARN"}, "PULLUP_BACKPOWER": {"WARN", "INFO"}, "PULLUP_DOUBLE": {"ERROR", "WARN"},
    "DECOUPLE_MISSING": {"WARN"}, "DECOUPLE_NO_SMALL": {"WARN", "INFO"}, "FET_GATE_LEVEL": {"INFO"},
}
CONFIG = {
    "SPEC_SOURCE_CONFLICT": "cross_design.conflict_severity", "CAP_ONLY_NET": "drc.cap_only_severity", "AUTO_NET_NAME": "drc.auto_net_severity",
    "BOM_NI_CONFLICT": "dnp.conflict_severity", "BOM_MPN_NOT_FOUND": "bomchk.mpn_not_found_severity",
    "BOM_NETLIST_MISMATCH": "bomchk.value_diff_severity / strong_severity / other_severity",
    "CTRL_PULL_NONE": "netrules.ctrl_pull.severity",
    **{f"I2C_{x}": "i2c.severity" for x in (
        "ADDR_CONFLICT", "PU_DUPLICATE", "NO_PULLUP", "SDA_SPLIT", "ADDR_PIN_FLOAT", "ADDR_UNRESOLVED", "ADDR_PART_DIFF", "LIB_MISSING",
        "DECLARED_MISMATCH", "UNDECLARED_DEVICE", "SECOND_SOURCE_UNCHECKED", "ADDR_RESERVED", "RISE_BUDGET")},
}

# v0.6.0: a rule of the rule file (id USR_...) is in none of the tables above, its severity is the `severity` the file writes for it
# (three values, a wrong one refuses the whole file: rulefile/loader.py). The engine and rulefile/bridge.py write no severity of their
# own, with one exception: the one row that gathers a rule's undetermined results is neither caught nor fine, so it does not carry
# the rule's severity into the ERROR / WARN counts.
RULEFILE = "USR_"
RULEFILE_UNDETERMINED = "INFO"

# One case of a CONFIG rule that does not follow the setting
FIXED = {"I2C_NO_PULLUP": {"off": "INFO"},          # nothing of the branch is installed
         # the budget holds, but only without the other board behind a connector, or only by the SMBus figure the net name chose
         "I2C_RISE_BUDGET": {"note": "INFO"}}


# A WRITTEN rule with one kind of row that follows a setting: the rows per net
ALSO = {"CAP_UNRESOLVED": "capacitor.unresolved_severity"}


def reports(rule: str, cfg: dict | None) -> set[str]:
    """The severities a rule can come out with under this config; "" among them = neither the table nor the config says. No check reads this:
    it only tells the pages what to ask about (rulepool.can_error, rulefile/host.quieter)."""
    out = set(LOOKUP[rule].values()) if rule in LOOKUP else set(WRITTEN.get(rule, ()))
    keys = [k.strip() for k in (CONFIG | ALSO).get(rule, "").split(" / ") if k]
    for k in keys:
        v = cfg
        for part in (k if "." in k else f"{keys[0].rsplit('.', 1)[0]}.{k}").split("."):
            v = v.get(part) if isinstance(v, dict) else None
        if isinstance(v, dict):         # i2c.severity: per rule, INFO when it is not named; netrules.ctrl_pull.severity: per case
            v = [v.get(rule, "INFO")] if rule.startswith("I2C_") else list(v.values())
        out |= {str(x or "").upper() for x in (v if isinstance(v, list) else [v])}
    return out


def level(rule: str, case: str = "") -> str:
    """The severity of this case of a LOOKUP rule (or of a FIXED case). An unknown rule or case is a programming error (KeyError), never a silent WARN."""
    return (FIXED if rule in FIXED else LOOKUP)[rule][case]
