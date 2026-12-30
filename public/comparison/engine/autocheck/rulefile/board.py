"""What the engine knows of one board: pins (dictionary G2), nets without the placeholder net (G3), the three classes of
"installed" (G5), nodes built with those classes and the "boundary unknown" mark (G4), pull-ups and pull-downs (G10).

The functions of the main program named in section 0 of the dictionary are called, not rewritten: NetGraph (voltage, rail or
ground, off-board part, resistor value), is_nettie, always_built, is_bare_test_pad, stuffing's marks as read into the Design,
parse_res_loose, parse_cap. Two things are built here and NOT taken from NetGraph, because v0.5.5's NetGraph asks stuffstate and
counts a part of unknown state as not installed (dictionary section 0): the nodes and the pulls. They follow G5.

Single source (decided 2026-12-23, dictionary v0.15): stuffstate is the implementation, G5 its specification. Rows 2a and 6a
are stuffstate's two unknown states. The conservative rule stays for what the main program has not been aligned on yet (an
off-board part the BOM does not list, board copper): a part for which G5 and stuffstate.state give different answers is
"unknown" here, kept in Board.conservative with its kind so that it is counted on its own; kind "other" should stay empty and
is to be reported when it is not. Only a part whose class the rule CHANGED is in that list: a part G5 itself calls unknown
(row 4: the drawing's marks contradict each other; row 6: the SKU column cannot be read) while stuffstate says something else
stays unknown for G5's own reason and goes to Board.audit, a list for the alignment of the main program, never into the count
of the conservative rule (review 2026-12-23 P1-1). Parts of row 6a (no BOM, value starts with a not-installed prefix)
are in Board.no_bom."""
from __future__ import annotations

import re
from collections import defaultdict

from ..checks import stuffstate
from ..checks.drc import PCB_CONDUCTOR, _prefix, is_bare_test_pad, is_nettie
from ..checks.netrules import NetGraph
from ..checks.voltsrc import ni_value
from ..model import Design, natkey, unquote_pin
from ..values import parse_cap, parse_res, parse_res_loose
from .glob import sort_key, upper

ON, OFF, UNK = "on", "off", "unk"                       # 確認上件 / 確認不上件 / 不明或矛盾
ZH = {ON: "確認上件", OFF: "確認不上件", UNK: "上下件不明或標示矛盾"}
SRC_COMPANY, SRC_EXPORT, SRC_MARKS = "company_bom", "marks_and_exported_bom", "marks_only"
SRC_ZH = {SRC_COMPANY: "公司 BOM", SRC_EXPORT: "線路圖標示與匯出的 BOM", SRC_MARKS: "只有線路圖標示"}
NO_BOM_HINT = "沒有 BOM，料值是不上件字頭；上傳 BOM 可消除"         # spec section 7, the words as written there
NOTE_DRAWING, NOTE_NETLIST = "BOM 未列，依線路圖", "BOM 與線路圖皆無，依 netlist"
CAP_PX, RES_PX = ("C", "PC"), ("R", "PR")              # G6; not the main program's resistor prefixes


def g9_prefix(refdes: str) -> str:
    """G9: the leading ASCII letters of the RefDes, upper case. U_TEST1 -> U (the main program's _prefix gives U_TEST)."""
    m = re.match(r"[A-Za-z]+", refdes)
    return upper(m.group(0)) if m else ""


class Node:
    """Nets joined by installed series parts (G4). A rail or a ground is a node of its own: one net, never unknown."""
    def __init__(self, nets, unknown=()):
        self.nets = tuple(sorted(nets, key=sort_key))
        self.set = frozenset(nets)
        self.unknown = tuple(unknown)                   # unknown series parts on it, sorted: the boundary is unknown


class Board:
    def __init__(self, d: Design, cfg: dict, rail_map: dict | None = None, *, conservative: bool = True, no_bom_as_on: bool = False):
        """no_bom_as_on: count the parts of row 6a as installed; only for counting what a missing BOM costs (trial.tally)."""
        self.d, self.cfg = d, cfg
        self.g = NetGraph(d, cfg, rail_map or {})
        self.use_conservative = conservative
        self.conservative: dict[str, tuple[str, str, str]] = {} # RefDes -> (G5 class, stuffstate state, kind): class changed
        self.audit: dict[str, tuple[str, str]] = {}             # RefDes -> (G5 row, stuffstate state): G5 unknown, main differs
        self.no_bom: set[str] = set()                           # parts of row 6a
        self.no_bom_as_on = no_bom_as_on
        self._cls: dict[str, tuple[str, str, str]] = {}
        dc = cfg.get("drc") or {}
        dummy = dc.get("dummy_nets") if dc.get("dummy_nets") is not None else ["NC"]
        self.dummy = {upper(str(n)) for n in dummy}
        self.company = d.bom is not None and d.bom_format in set(
            (cfg.get("dnp") or {}).get("company_bom_formats", ["ERP", "Agile", "CUSTA"]))
        self.source = SRC_COMPANY if self.company else SRC_EXPORT if d.bom is not None else SRC_MARKS
        pc = dict(PCB_CONDUCTOR, **(cfg.get("pcb_conductor") or {}))
        self._foot = re.compile(pc["footprint_regex"], re.I) if pc.get("footprint_regex") else None
        self._on_net: dict[str, list[str]] = defaultdict(list)  # net -> parts with a pin on it (placeholder net left out)
        for (r, _p), n in d.pin_net.items():
            if upper(n) not in self.dummy and r not in self._on_net[n]:
                self._on_net[n].append(r)
        self._nodes: dict[str, Node] | None = None
        self._pins: dict[str, list[str]] = {}
        self._names: dict[str, dict[str, str]] = {}

    # ---- G2: pins and pin names -------------------------------------------------------------------------------------------
    def has_def(self, r: str) -> bool:
        return self.d.prim(r) is not None

    def pins(self, r: str) -> list[str]:
        """Every pin number of the symbol; without a part definition, the pin numbers the netlist has."""
        if r not in self._pins:
            pr = self.d.prim(r)
            nums = pr.all_pin_numbers() if pr is not None else {k[1] for k in self.d.pins_of(r)}
            self._pins[r] = sorted(nums, key=natkey)
        return self._pins[r]

    def pin_name(self, r: str, p: str) -> str | None:
        """G2 name: the symbol's pin name without the tool's "#<own pin number>" suffix. None = unknown (no definition)."""
        pr = self.d.prim(r)
        if pr is None:
            return None
        if r not in self._names:
            self._names[r] = {n: unquote_pin(name) for name, nums in pr.pins.items() for n in nums}
        name = self.d.pin_name.get((r, p))
        if name is None:
            name = self._names[r].get(p, "")
        suf = f"#{p}"
        return name[: -len(suf)] if len(name) > len(suf) and upper(name).endswith(upper(suf)) else name

    def pins_named(self, r: str, name: str) -> list[str]:
        """Pins whose G2 name equals `name`, whole, ASCII case ignored; none for a part without a definition."""
        if not self.has_def(r):
            return []
        want = upper(name)
        return [p for p in self.pins(r) if upper(self.pin_name(r, p) or "") == want]

    # ---- G3: nets -----------------------------------------------------------------------------------------------------------
    def net_of(self, r: str, p: str) -> str | None:
        n = self.d.pin_net.get((r, p))
        return None if n is None or upper(n) in self.dummy else n

    def is_net(self, n: str) -> bool:
        return n in self.d.nets and upper(n) not in self.dummy

    def nets(self) -> list[str]:
        return [n for n in self.d.nets if upper(n) not in self.dummy]

    def is_gnd(self, n: str) -> bool:
        return bool(self.g.gnd_re.fullmatch(n))

    def is_power(self, n: str) -> bool:
        """Rail or ground: the barrier of a node."""
        return self.g.is_rail(n)

    def kind(self, n: str) -> str:
        return "GND" if self.is_gnd(n) else "RAIL" if self.g.is_rail(n) else "SIGNAL"

    def volts(self, n: str) -> float | None:
        """The certain voltage; an upper bound found through a series resistor is not one."""
        return self.g.voltage(n, upper=False)

    def parts_on(self, n: str) -> list[str]:
        return self._on_net.get(n, [])

    # ---- G5: installed, not installed, unknown ---------------------------------------------------------------------------
    def is_test_point(self, r: str) -> bool:
        return _prefix(r) in set(self.cfg["parts"].get("always_built_prefixes", [])) or is_bare_test_pad(self.d, r, self.cfg)

    def is_conductor(self, r: str) -> bool:
        """Board copper (gold finger): the footprint name of the netlist matches the footprint pattern, nothing else."""
        pr = self.d.prim(r)
        return bool(self._foot and pr is not None and pr.jedec and self._foot.search(pr.jedec))

    def is_offboard(self, r: str) -> bool:
        return self.g.is_offboard(r)

    def g5(self, r: str) -> tuple[str, str, str]:
        """(class, row of the table "1".."7" with "2a" and "6a", note for an off-board part the BOM does not list), G5 alone."""
        d = self.d
        if is_nettie(d, r, self.cfg) or self.is_test_point(r) or self.is_conductor(r):
            return ON, "1", ""
        listed = d.bom is not None and r in d.bom
        off = self.is_offboard(r)
        if self.company and listed:
            return (UNK, "2a", "") if r in d.ni else (ON, "2", "")
        if self.company and not off:
            return OFF, "3", ""
        if r in d.mark_conflict:
            return UNK, "4", ""
        if r in d.ni or (not self.company and d.bom is not None and not listed and not off):
            return OFF, "5", ""
        if d.sku and r in d.dsn_props and any(x["refdes"] == r for x in d.sku_open):
            return UNK, "6", ""
        if ni_value(d, r, self.cfg):                    # no BOM of either kind (the function itself asks for that)
            return UNK, "6a", ""
        note = ""
        if d.bom is not None and not listed and off:
            note = NOTE_DRAWING if r in d.dsn_props else NOTE_NETLIST
        return ON, "7", note

    def cls(self, r: str) -> str:
        if r not in self._cls:
            c, row, note = self.g5(r)
            if row == "6a":
                self.no_bom.add(r)
                if self.no_bom_as_on:
                    c = ON
            elif self.use_conservative:
                s = stuffstate.state(self.d, r, self.cfg)
                main = ON if s in stuffstate.INSTALLED else UNK if s in stuffstate.UNKNOWN else OFF
                if main != c and c == UNK:
                    self.audit[r] = (row, s)
                elif main != c:
                    kind = "conductor" if self.is_conductor(r) else "connector" if self.is_offboard(r) else "other"
                    self.conservative[r] = (c, s, kind)
                    c = UNK
            self._cls[r] = (c, row, note)
        return self._cls[r][0]

    def row(self, r: str) -> str:
        self.cls(r)
        return self._cls[r][1]

    def note(self, r: str) -> str:
        self.cls(r)
        return self._cls[r][2]

    def classify_all(self) -> dict:
        """Counts for the first page and for the measurement of step 0: parts per class, the judging source, the off-board
        parts under each of the two notes, and what the conservative rule alone turned into unknown (parts and nets)."""
        out = {ON: 0, OFF: 0, UNK: 0}
        notes = {NOTE_DRAWING: [], NOTE_NETLIST: []}
        for r in sorted(self.d.parts, key=sort_key):
            out[self.cls(r)] += 1
            if self.note(r) and self.cls(r) == ON:
                notes[self.note(r)].append(r)
        cons = sorted(self.conservative, key=sort_key)
        nets = sorted({n for r in cons for p in self.pins(r) if (n := self.net_of(r, p))}, key=sort_key)
        kinds = {k: [r for r in cons if self.conservative[r][2] == k] for k in ("connector", "conductor", "other")}
        return {"source": self.source, "counts": out, "notes": notes, "conservative_parts": cons, "conservative_nets": nets,
                "conservative_kinds": kinds, "no_bom_unknown": sorted(self.no_bom, key=sort_key),
                "audit_parts": sorted(self.audit, key=sort_key)}

    def hint(self, refs) -> str:
        """The sentence added to a reason when a part of row 6a is among the parts it names (spec V25)."""
        return f"（{NO_BOM_HINT}）" if any(self.row(r) == "6a" for r in refs) else ""

    # ---- G4: series parts and nodes -----------------------------------------------------------------------------------------
    def two_nets(self, r: str):
        """(net of pin 1, net of pin 2) of a part with exactly two pins, both wired, on two different nets; else None."""
        ps = self.pins(r)
        if len(ps) != 2:
            return None
        a, b = self.net_of(r, ps[0]), self.net_of(r, ps[1])
        return None if a is None or b is None or a == b else (a, b)

    def tie_kind(self, r: str) -> bool:
        """The kind of part drc.is_tie means (net-tie, tie prefix, bead, resistor at or below ground.tie_max_ohm), whatever
        its installed state: is_tie itself asks Design.stuffed first, G4 asks G5. test_v060 checks both agree on a built part."""
        pr = self.d.prim(r)
        if pr is None or len(pr.all_pin_numbers()) != 2:
            return False
        if is_nettie(self.d, r, self.cfg):
            return True
        px, g = _prefix(r), self.cfg["ground"]
        if px in set(g["tie_prefixes"]):
            return True
        bom = self.d.bom
        if "BEAD" in f"{pr.value} {pr.name} {bom[r].desc if bom and r in bom else ''}".upper():
            return True
        if px in ("R", "RS"):
            v = parse_res(pr.value)
            return v is not None and v <= float(g["tie_max_ohm"])
        return False

    def is_res(self, r: str) -> bool:
        return _prefix(r) in self.g.res_px

    def series_kind(self, r: str) -> bool:
        """Two pins on two nets, and a tie kind or a resistor at or below the series limit. Says nothing of its two ends."""
        if self.two_nets(r) is None:
            return False
        if self.tie_kind(r):
            return True
        ohm = self.g.res_ohm(r)
        return ohm is not None and ohm <= self.g.series_max

    def unknown_series(self, r: str) -> bool:
        return self.cls(r) == UNK and self.series_kind(r)

    def _build(self) -> None:
        parent = {n: n for n in self.nets()}

        def find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for r in self.d.parts:
            nn = self.two_nets(r)
            if nn and not self.is_power(nn[0]) and not self.is_power(nn[1]) and self.series_kind(r) and self.cls(r) == ON:
                parent[find(nn[0])] = find(nn[1])
        groups = defaultdict(list)
        for n in parent:
            groups[n if self.is_power(n) else find(n)].append(n)
        self._nodes = {}
        for nets in groups.values():
            unk = () if self.is_power(nets[0]) else sorted(
                {r for n in nets for r in self.parts_on(n) if self.unknown_series(r)}, key=sort_key)
            node = Node(nets, unk)
            for n in nets:
                self._nodes[n] = node

    def node(self, n: str) -> Node:
        if self._nodes is None:
            self._build()
        return self._nodes[n]

    # ---- G8 / G10 -----------------------------------------------------------------------------------------------------------
    def ohm(self, r: str) -> float | None:
        return parse_res_loose(self.d.value(r))

    def farad(self, r: str) -> float | None:
        return parse_cap(self.d.value(r))[0]

    def pulls(self, nets) -> list[tuple[str, str, str]]:
        """[(RefDes, "up" | "down", net of the far end)] of every pull resistor with one end on `nets`, any class, sorted.
        Far end: a rail or ground; up = its voltage is above 0 or unknown (an upper bound counts as a voltage), down = 0,
        a negative rail = neither (not returned)."""
        inside, out = set(nets), []
        for r in sorted({r for n in nets for r in self.parts_on(n)}, key=sort_key):
            nn = self.two_nets(r)
            if not nn or not self.is_res(r):
                continue
            for a, b in (nn, nn[::-1]):
                if a in inside and b not in inside and self.is_power(b):
                    v = self.g.voltage(b)
                    if v is None or v > 0:
                        out.append((r, "up", b))
                    elif v == 0:
                        out.append((r, "down", b))
        return out
