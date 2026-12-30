"""Unified in-memory data model shared by all parsers, checks and renderers.

Primary keys (agreed design decisions, see CLAUDE.md):
  * Pin key = (RefDes, physical pin number), taken verbatim from pstxnet NODE_NAME.
    Rev-to-rev diff relies on RefDes being frozen between revisions (company rule).
  * Nets are NOT keyed by name. Nets are matched between revisions by pin-set overlap;
    the name is a secondary attribute. This is what makes renames / splits / merges
    detectable as a single root cause.
"""
from __future__ import annotations

from dataclasses import dataclass, field

PinKey = tuple[str, str]  # (refdes, pin_number)


@dataclass
class Primitive:
    name: str
    pins: dict[str, list[str]] = field(default_factory=dict)  # pin_name -> [pin numbers]
    props: dict[str, str] = field(default_factory=dict)       # VALUE, PART_NAME, JEDEC_TYPE ...
    ragged: bool = False        # a per-section vector lost entries (Concept '0', a pin shared by sections): pins[name][i] is not section i

    @property
    def value(self) -> str:
        return self.props.get("VALUE", "")

    @property
    def jedec(self) -> str:
        return self.props.get("JEDEC_TYPE", "")

    @property
    def part_name(self) -> str:
        return self.props.get("PART_NAME", "")

    def all_pin_numbers(self) -> set[str]:
        return {n for nums in self.pins.values() for n in nums}


@dataclass
class Part:
    refdes: str
    primitive: str
    pages: list[int] = field(default_factory=list)  # schematic page numbers from P_PATH
    # per-instance properties of the part's first section in pstxprt (Concept: NV_PN, VALUE, ASSEMBLY, ROOM ...;
    # OrCAD writes only C_PATH / P_PATH / PRIM_FILE / SECTION). Added 2026-10-22 for G0 (BOM vs netlist PN).
    props: dict[str, str] = field(default_factory=dict)

    @property
    def page(self) -> int | None:
        return self.pages[0] if self.pages else None


@dataclass
class BomItem:
    pn: str
    desc: str
    spec: str
    qty: float | None
    refdes: list[str]
    alternates: list[tuple[str, str, str]] = field(default_factory=list)  # (pn, desc, spec)
    parent_pn: str | None = None            # sub-assembly this item sits under, if any
    parent_alternates: list[tuple[str, str, str]] = field(default_factory=list)
    row: int = 0                            # source row in the BOM file (traceability)
    ref_tokens: list[str] = field(default_factory=list)  # Ref Des entries that are not a plain RefDes,
    #                                         e.g. Agile "FOR J2" (socketed part); resolved by bom_socket.py
    remark: str = ""                        # free-text note column kept apart from the value text (2026-12-09, D04):
    #                                         shown and searched for a maker / MPN, never parsed as value / rating
    desc_src: str = ""                      # header of the column desc came from when it is not a Part / Value column
    value_ok: bool | None = None            # R / L / C whose desc came from desc_src: did it parse as that kind's value
    no_mpn_col: bool = False                # owner 2026-12-10: the BOM file has NO manufacturer-part-number column at all
    pkg_type: str = ""                      # Package_Type column: display only, never part of the MPN evidence
    src: list[tuple[int, str]] = field(default_factory=list)    # v0.5.0: rows of the file this item was read from + role
    #                                         (parsers/bom_raw.py); display only, no rule reads it


@dataclass
class SourceFile:
    role: str          # pstxnet / pstxprt / pstchip / bom / dsn
    path: str
    sha256: str
    stamp: str = ""    # e.g. PSTWRITER timestamp line


@dataclass
class Design:
    label: str
    parts: dict[str, Part] = field(default_factory=dict)
    primitives: dict[str, Primitive] = field(default_factory=dict)
    nets: dict[str, list[PinKey]] = field(default_factory=dict)
    pin_net: dict[PinKey, str] = field(default_factory=dict)
    pin_name: dict[PinKey, str] = field(default_factory=dict)
    bom_items: list[BomItem] = field(default_factory=list)
    bom: dict[str, BomItem] | None = None    # refdes -> item; None means "no BOM supplied"
    bom_problems: list[tuple[str, str]] = field(default_factory=list)  # (rule, detail)
    # Coupon switch v2 (2026-12-11): rows / tokens the BOM parser passed over that may carry a RefDes (parsers/bom_skips.py);
    # {kind: {"n", "examples"}}, empty = not recorded (no BOM). Never a review finding.
    bom_skips: dict = field(default_factory=dict)
    bom_raw: dict = field(default_factory=dict)           # v0.5.0: the BOM file's own rows (parsers/bom_raw.kept); display only
    bom_links: list[dict] = field(default_factory=list)   # bom_socket.py: BOM token -> netlist RefDes decisions
    pages: dict[int, str] = field(default_factory=dict)               # page number -> title
    change_history: list[tuple[str, list[str]]] = field(default_factory=list)  # (page title, lines)
    sources: list[SourceFile] = field(default_factory=list)
    # 2026-10-22: DSN part instance properties (CIS: Optional / Part Number / Component_Name ...) and the DNP decision
    # source. ni = parts the DSN marks not installed (config dnp; read by stuffing.apply); used by stuffed() only when
    # the BOM is not a company BOM (OrCAD Capture report lists every placed part, or no BOM at all).
    dsn_props: dict[str, dict[str, str]] = field(default_factory=dict)
    bom_format: str = ""                     # ERP / Agile / NVIDIA / OrCAD ("" = no BOM)
    ni: set[str] = field(default_factory=set)
    # 2026-12-09 (rule fix D02): every placed part the DSN lists, whether or not the netlist has it. None = no DSN
    # given. checks/coverage.py compares it with the netlist of the SAME side.
    dsn_refs: set[str] | None = None
    dsn_error: str = ""
    dsn_unverified: set[str] = field(default_factory=set)   # RefDes-like DSN names without a PCB Footprint, not in the netlist
    ni_applies: bool = False                 # True: DSN NI decides DNP (stuffing.apply)
    # v0.5.2 (stuffing.py): the SKU column this side is judged with and what the marks left open
    sku: str = ""                            # 'SKU_A'; "" = not specified
    sku_how: str = "none"                    # auto / manual / none
    sku_why: str = ""                        # code of stuffing.pick() when the tool was left to choose
    sku_cols: dict = field(default_factory=dict)          # every SKU column of the board with its counts
    sku_open: list[dict] = field(default_factory=list)    # parts without a readable mark in the chosen column: installed by default
    marks_unknown: dict = field(default_factory=dict)     # 'POP?=DIP' -> parts; general properties, installed by default
    mark_conflict: dict = field(default_factory=dict)     # RefDes -> (marks saying no, marks saying yes); always part of ni
    conflict_on: frozenset = frozenset()     # contradicting parts that count as installed right now (stuffing.worst only)
    # v0.5.4: pins whose name pstxnet wrote as '\NAME\' and the parser restored to NAME (parsers/allegro_pst.restore_pin).
    # Read only by the input recognition summary (checks/input_notes.py), which can no longer see the backslashes. Last
    # field, so no positional argument of Design() moves.
    pin_unquoted: set[PinKey] = field(default_factory=set)

    # ---- convenience -------------------------------------------------
    def prim(self, refdes: str) -> Primitive | None:
        p = self.parts.get(refdes)
        return self.primitives.get(p.primitive) if p else None

    def value(self, refdes: str) -> str:
        pr = self.prim(refdes)
        return pr.value if pr else ""

    def stuffed(self, refdes: str) -> bool:
        """Company rule: a part not present in the BOM is DNP / DNI / NI. With a company BOM (ERP / Agile / NVIDIA)
        the BOM alone decides (DSN NI only cross-checked, drc.bom_checks BOM_NI_CONFLICT). With an OrCAD Capture
        BOM (lists every placed part) or no BOM, a part the DSN marks NI is DNP as well (2026-10-22, owner). A part whose marks
        contradict each other is DNP here too, except while stuffing.worst looks at the other case."""
        if self.ni_applies and refdes in self.ni and refdes not in self.conflict_on:
            return False
        if self.bom is None:
            return True
        return refdes in self.bom

    def shown_pin_name(self, k: PinKey) -> str:
        """Pin name for DISPLAY text only: "" when the symbol's pin name just repeats the pin number (connectors,
        passives: 'J55.9 9' -> 'J55.9'). Owner 2026-12-04. Never use it for pin-role / regex matching."""
        name = self.pin_name.get(k, "")
        return "" if name.strip().upper() == str(k[1]).strip().upper() else name

    def base_pin_name(self, k: PinKey) -> str:
        """Pin name for ROLE matching only (v0.5.1 DC03): OrCAD's duplicate-name suffix NAME#<own pin number> cut (VIN#4,
        VCC_DDR_VDDQ#M6). Only the pin's own number is cut, case ignored, so RESET#, ALERT_N#, VDD_B1 and VDD#B12 on pin B2
        stay as they are. Net topology, shown names and Finding keys always use pin_name. A name pstxnet wrote as
        '\\AVDDL#50\\' arrives here already restored to AVDDL#50 (v0.5.4), so its suffix is cut like any other."""
        name = self.pin_name.get(k, "")
        suf = f"#{k[1]}"
        return name[: -len(suf)] if len(name) > len(suf) and name.upper().endswith(suf.upper()) else name

    def pin_paren(self, k: PinKey) -> str:
        """' (NAME)' after 'RefDes.pin' in display text, or '' when the name is empty or equals the pin number."""
        name = self.shown_pin_name(k)
        return f" ({name})" if name else ""

    def pins_of(self, refdes: str) -> list[PinKey]:
        """Pins of one part, natural pin order. Speed fix 2026-10-21 (HANDOVER 0p15): was a scan of every pin per call
        (CRB 7,483 parts: i2c_map stuck for > 8 min); now a refdes -> pins index built once. The index is rebuilt when
        pin_net is replaced or its size changes (parsers / tests add pins one by one). Changing a pin's net in place
        (ruleinject) keeps the key set, so the index stays valid. Code that deletes AND adds keys in the same dict
        keeping its size must call invalidate_pins()."""
        sig = (id(self.pin_net), len(self.pin_net))
        idx = self.__dict__.get("_pins_idx")
        if idx is None or idx[0] != sig:
            by: dict[str, list[PinKey]] = {}
            for k in self.pin_net:
                by.setdefault(k[0], []).append(k)
            for v in by.values():
                v.sort(key=lambda k: _natkey(k[1]))
            idx = (sig, by)
            self.__dict__["_pins_idx"] = idx
        return list(idx[1].get(refdes, ()))      # a copy: callers may sort / pop it

    def invalidate_pins(self) -> None:
        self.__dict__.pop("_pins_idx", None)

    def page_title(self, page: int | None) -> str:
        if page is None:
            return ""
        return self.pages.get(page, "")

    def page_of(self, refdes: str) -> int | None:
        p = self.parts.get(refdes)
        return p.page if p else None


def _natkey(s: str):
    import re
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s)]


def is_quoted_pin(name: str) -> bool:
    r"""'\NAME\': the string as given starts AND ends with a backslash, has none in between and at least one character
    inside. An OrCAD overbar name (R\S\T\, C\S\) is not one, nor is ' \VIN\ ' (a space outside the backslashes; pin quote
    design v0.5 section 3). The test of the pstxnet / pstchip parser; unquote_pin strips the spaces first, as it always did."""
    s = name or ""
    return len(s) >= 3 and s[0] == "\\" and s[-1] == "\\" and "\\" not in s[1:-1]


def unquote_pin(name: str) -> str:
    r"""Pin name without the netlist's own quoting: '\GND_3\' -> 'GND_3' (2026-12-14, rule fix A / B). Only a name
    wrapped on BOTH ends is touched; an OrCAD overbar name (R\S\T\) is left alone. For pattern matching and display.
    Since v0.5.4 the parser already restores pin names this way (parsers/allegro_pst.restore_pin); calling it again
    changes nothing."""
    s = (name or "").strip()
    return s[1:-1].strip() if is_quoted_pin(s) else s


def natkey(s: str):
    return _natkey(s)
