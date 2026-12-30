"""The measure dictionary v0.18 as data (a .py file: the portable build only packs .py under autocheck/).

DICT_VERSION is the dictionary's own version number (contract D24a): it goes up when a measure can give another result,
that includes a main-program function of dictionary section 0 changing its behaviour."""
from __future__ import annotations

DICT_VERSION = 1

BASE_UNITS = ("V", "A", "F", "ohm", "s", "W")
UNITS = BASE_UNITS + ("count",)
PREFIXES = ("m", "u", "n", "p", "k", "M", "G")
PREFIXED_UNITS = frozenset(p + u for p in PREFIXES for u in BASE_UNITS)

KINDS = ("pin", "part", "net")
PERS = ("node",)
OPS = ("eq", "ne", "ge", "le", "in", "between", "match", "not_match")
ACROSS = ("node", "net")
END = ("any", "gnd", "rail")
STATE = ("built", "ni")
COL_TYPES = ("text", "enum", "range", "pattern")
FACT_TYPES = ("value", "range")

NET_KIND = ("GND", "RAIL", "SIGNAL", "NC")
PIN_LEVEL = ("H", "L", "BOTH", "FLOAT", "DRIVEN")

# every parameter name the contract lists (2.3); one of these on a measure that does not take it = written wrong (E040)
CONTRACT_PARAMS = ("pin", "across", "end", "state", "value", "prefix", "name")
PARAM_ENUM = {"across": ACROSS, "end": END, "state": STATE}
PARAM_DEFAULT = {"across": "node", "end": "any", "state": "built", "prefix": "{U,PU,J,CN}"}
DEFAULT_PREFIX = "{U,PU,J,CN}"

# ret: text | enum | qty | count | fact.  needs: what the position must have (G1).  value_unit: unit of the `value` parameter.
MEASURES: dict[str, dict] = {
    "net.name":   {"ret": "text", "needs": ("net",), "params": ()},
    "net.kind":   {"ret": "enum", "values": NET_KIND, "needs": ("pin_or_net",), "params": ()},
    "net.volts":  {"ret": "qty", "u": "V", "needs": ("net",), "params": ()},
    "net.level":  {"ret": "qty", "u": "V", "needs": ("net",), "params": ()},
    "net.parts":  {"ret": "count", "u": "count", "needs": ("net",), "params": ("across", "prefix")},
    "cap.count":  {"ret": "count", "u": "count", "needs": ("net",), "params": ("across", "end", "state", "value"), "value_unit": "F"},
    "res.count":  {"ret": "count", "u": "count", "needs": ("net",), "params": ("across", "end", "state", "value"), "value_unit": "ohm"},
    "cap.total":  {"ret": "qty", "u": "F", "needs": ("net",), "params": ("across", "state")},
    "res.total":  {"ret": "qty", "u": "ohm", "needs": ("net",), "params": ("across", "end", "state")},
    "rc.time":    {"ret": "qty", "u": "s", "needs": ("net",), "params": ("across", "state")},
    "pin.name":   {"ret": "text", "needs": ("pin",), "params": ()},
    "pin.source": {"ret": "text", "needs": ("pin", "net"), "params": ()},
    "pin.level":  {"ret": "enum", "values": PIN_LEVEL, "needs": ("pin",), "params": ()},
    "part.value": {"ret": "text", "needs": ("part",), "params": ()},
    "part.ohm":   {"ret": "qty", "u": "ohm", "needs": ("part",), "params": ()},
    "part.power": {"ret": "qty", "u": "W", "needs": ("part",), "params": ()},
    "fact":       {"ret": "fact", "needs": ("part",), "params": ("name",)},
}
NAME_ONLY_MEASURES = ("part.package", "part.mpn", "part.attr")      # registered names only: seen = too new (N04)
# What the pages call each measure (rule file design v1.5 section 3, contract 2.3). Words for people: a rule file only knows the codes, no
# result depends on these, and changing one does not make another dictionary version.
MEASURE_ZH = {
    "net.name": "net 名稱", "net.kind": "net 種類", "net.volts": "電壓", "net.level": "電阻網路推算電壓", "net.parts": "零件顆數",
    "cap.count": "電容顆數", "res.count": "電阻顆數", "cap.total": "對地電容總容值", "res.total": "電阻並聯值", "rc.time": "RC 時間常數",
    "pin.name": "腳名", "pin.source": "上拉電源", "pin.level": "上下拉狀態",
    "part.value": "值", "part.ohm": "阻值", "part.power": "推算耗散功率", "fact": "規格值",
}
NET_NAME_MEASURES = ("net.name", "pin.source")                      # D20: eq / ne between two of these compares original names
P_ALLOWED = {("cap.count", "value"), ("res.count", "value")}         # D15: the only measure parameters that may be written {p}
COL_ALLOWED: set = set()                                             # first version: no parameter may be written {col}

# G6 / G9 / section 3
CAP_PREFIXES = ("C", "PC")
RES_PREFIXES = ("R", "PR")


def has(kind: str, with_pin: bool) -> set:
    """G1 and the common parameter `pin` (D10): what a position of this target kind has."""
    if kind == "pin":
        return {"part", "pin", "net", "pin_or_net"}
    if kind == "part":
        return {"part", "pin", "net", "pin_or_net"} if with_pin else {"part"}
    return {"net", "pin_or_net"}
