"""Which parts the drawing marks as not installed (v0.5.2, DCSCM batch 2; spec DC04 / DC06 / DC09 to DC21, R6 to R8).

The ONE place that reads the install marks of a DSN: the general properties (Optional, POP?, Assembly Option ...) and the SKU columns
(SKU_A .. SKU_Z of the company template). Everything else asks the Design: ni, ni_applies, sku, mark_conflict, sku_open.

  value     not installed / installed / no BOM row wanted / blank / unknown. Compared as a whole, trimmed, case ignored, never in part.
  general   says "not installed" -> not installed in EVERY SKU, whatever the SKU column holds.
  SKU       only the chosen column counts. Blank = installed (owner 2026-12-15 14:46), a missing property or an unknown text = installed
            by default but "not confirmed": listed, and never evidence for a lower severity.
  conflict  both sides explicit and opposite (general against SKU, or two general properties). With a company BOM the BOM decides. Without
            one every rule takes its worst case (worst()), a WARN names the part, and the run is no formal conclusion.

A company BOM decides what is built as before (Design.stuffed); the marks are then only compared with it (drc.bom_checks)."""
from __future__ import annotations

import functools
import itertools
import json
import re
from dataclasses import dataclass, field

from .findings import Finding
from .model import Design, natkey

NI, ON, NO_BOM, BLANK, UNKNOWN = "ni", "on", "nobom", "blank", "unknown"
AUTO = "auto"                                              # the caller leaves the choice to pick()
HOW = {"auto": "自動選用", "manual": "手動選擇", "none": "未指定"}
SEV = {"ERROR": 0, "WARN": 1, "INFO": 2}

# config/default.yaml `dnp` carries the same lists (tests/test_dcscm2.py compares them); these are for a config without the keys and for
# the question "what did the user change"
DEFAULT_PROPS = ["Optional", "POP?", "Assembly Option", "Assembly Options", "DNP"]
DEFAULT_MAP = {"not_populated": ["NI", "NOPOP", "NONPOP", "NC", "DNP", "DNI", "DNL", "UNMOUNT", "DNF", "NOSTUFF", "NO STUFF", "DNS"],
               "populated": ["POP", "MOUNT"], "no_bom": ["NOBOM"]}
DEFAULT_OVERRIDES = {"Optional": {"populated": ["N/A", "I"]}}
DEFAULT_SKU_REGEX = r"^SKU_[A-Z]$"
GROWTH_PCT = 10
LISTS = {"not_populated": NI, "populated": ON, "no_bom": NO_BOM}
LIST_ZH = {"not_populated": "不上件", "populated": "上件", "no_bom": "不列入 BOM"}


class StuffingError(ValueError):
    """The install-mark settings or the SKU choice cannot be used: the compare stops, the text says why (Traditional Chinese)."""


def norm(v) -> str:
    return str(v if v is not None else "").strip().upper()


@dataclass(frozen=True)
class Spec:
    props: tuple                                           # general property names, normalised
    values: dict                                           # normalised value -> NI / ON / NO_BOM
    overrides: dict                                        # normalised property -> {normalised value: ...}
    sku_re: re.Pattern
    names: dict = field(default_factory=dict)              # normalised property -> the name as configured

    def kind(self, prop: str, value) -> str:
        v = norm(value)
        if not v:
            return BLANK
        return self.overrides.get(norm(prop), {}).get(v) or self.values.get(v) or UNKNOWN

    def is_sku(self, prop: str) -> bool:
        return bool(self.sku_re.fullmatch(norm(prop)))


def _table(m: dict, where: str) -> dict:
    out: dict[str, str] = {}
    bad = sorted(set(m) - set(LISTS))
    if bad:
        raise StuffingError(f"上件標記設定（{where}）有不認得的項目：{'、'.join(map(str, bad))}。")
    for k, kind in LISTS.items():
        vals = m.get(k)
        if vals is None:
            continue
        if not isinstance(vals, (list, tuple)):
            raise StuffingError(f"上件標記設定（{where}）的「{LIST_ZH[k]}」要是一個清單。")
        for v in vals:
            if not norm(v):
                raise StuffingError(f"上件標記設定（{where}）的「{LIST_ZH[k]}」清單裡有空白；空白欄位固定當成上件，不能改。")
            if out.setdefault(norm(v), kind) != kind:
                other = next(LIST_ZH[x] for x, y in LISTS.items() if y == out[norm(v)])
                raise StuffingError(f"上件標記設定（{where}）：「{norm(v)}」同時列在「{other}」和「{LIST_ZH[k]}」，請只留一邊。")
    return out


@functools.lru_cache(maxsize=32)
def _spec(text: str) -> Spec:
    dc = json.loads(text)
    props = dc.get("dsn_property", DEFAULT_PROPS)
    props = [props] if isinstance(props, str) else list(props or [])
    vm = dict(DEFAULT_MAP, **(dc.get("value_map") or {}))
    if dc.get("dsn_values"):                               # key of v0.5.1 and before, only in a user's own yaml: it IS the list, as then
        vm["not_populated"] = dc["dsn_values"]
    ov = dc.get("property_overrides")
    ov = DEFAULT_OVERRIDES if ov is None else ov
    rx = (dc.get("sku") or {}).get("property_regex", DEFAULT_SKU_REGEX)
    try:
        sku_re = re.compile(rx or r"(?!)", re.I)
    except re.error as e:
        raise StuffingError(f"上件標記設定的 SKU 欄位名稱規則不對（{rx}）：{e}。") from None
    return Spec(tuple(dict.fromkeys(norm(p) for p in props if norm(p))), _table(vm, "值對照表"),
                {norm(p): _table(m or {}, f"屬性 {p}") for p, m in ov.items()}, sku_re, {norm(p): str(p).strip() for p in props})


def spec(cfg: dict | None) -> Spec:
    """The checked settings of this config; StuffingError when a value is listed twice, a value is blank or a key is unknown."""
    dc = (cfg or {}).get("dnp") or {}
    keys = ("dsn_property", "value_map", "dsn_values", "property_overrides", "sku")
    return _spec(json.dumps({k: dc[k] for k in keys if k in dc}, sort_keys=True, ensure_ascii=False))


def not_populated(cfg: dict | None) -> list[str]:
    """The "not installed" list in force, normalised, in the configured order."""
    return [v for v, k in spec(cfg).values.items() if k == NI]


def with_list(cfg: dict, values) -> dict:
    """cfg with the Rule pool's own "not installed" list in place of the config's. None = leave it. Checked here."""
    if values is None:
        return cfg
    dc = {k: v for k, v in (cfg.get("dnp") or {}).items() if k != "dsn_values"}
    out = dict(cfg, dnp=dict(dc, value_map=dict(dc.get("value_map") or {}, not_populated=list(values))))
    spec(out)
    return out


# ---------------------------------------------------------------- the marks of one part
def _by_name(props: dict) -> dict:
    out: dict[str, tuple] = {}
    for k, v in (props or {}).items():
        n = norm(k)
        if n not in out or not norm(out[n][1]):            # two spellings of one name: the one that carries a value
            out[n] = (str(k).strip(), str(v if v is not None else "").strip())
    return out


def general(props: dict, sp: Spec) -> list[tuple[str, str, str]]:
    """[(property, value, kind)] of every configured general property the part has, all of them, in the configured order."""
    b = _by_name(props)
    return [(*b[p], sp.kind(p, b[p][1])) for p in sp.props if p in b]


def sku_mark(props: dict, col: str, sp: Spec) -> tuple[str, str, str] | None:
    """(column, value, kind) of one SKU column, None when the part does not have the property."""
    x = _by_name(props).get(norm(col))
    return (norm(col), x[1], sp.kind(col, x[1])) if x else None


# ---------------------------------------------------------------- the SKU columns of one board
def columns(all_props: dict, refs, sp: Spec) -> dict[str, dict]:
    """SKU column -> counts over the parts `refs`: ni / on / blank / unknown / missing, and the unknown texts. Columns with marks first."""
    out: dict[str, dict] = {}
    refs = list(refs)
    for r in refs:
        for n, (_name, v) in _by_name(all_props.get(r) or {}).items():
            if sp.is_sku(n):
                c = out.setdefault(n, {"ni": 0, "on": 0, "blank": 0, "unknown": 0, "missing": 0, "texts": {}})
                k = sp.kind(n, v)
                k = UNKNOWN if k == NO_BOM else k          # a SKU column says installed or not; NOBOM there means nothing known
                c[k] += 1
                if k == UNKNOWN:
                    c["texts"][v] = c["texts"].get(v, 0) + 1
    for c in out.values():
        c["missing"] = len(refs) - c["ni"] - c["on"] - c["blank"] - c["unknown"]
    return dict(sorted(out.items(), key=lambda x: (not x[1]["ni"], x[0])))


def in_use(cols: dict) -> list[str]:
    """Columns that mark at least one part of this board as not installed. A blank there means installed; a column of the template
    nobody filled in says nothing (owner 2026-12-15 14:46)."""
    return [c for c, n in cols.items() if n["ni"]]


def pick(cols: dict) -> tuple[str, str]:
    """(column to use without being asked or '', why) for a board seen for the first time (spec DC11)."""
    if not cols:
        return "", "no_column"
    use, odd = in_use(cols), [c for c, n in cols.items() if n["unknown"]]
    if len(use) > 1:
        return "", "many"
    if len(use) == 1:
        return ("", "one_but_unknown") if [c for c in odd if c != use[0]] else (use[0], "one")
    return "", "none_but_unknown" if odd else "none"


# ---------------------------------------------------------------- one design
def apply(d: Design, cfg: dict, sku: str | None = AUTO, how: str = "") -> None:
    """Reads the marks of a loaded design into it. sku: AUTO, '' (not specified) or a column name. how: 'auto' when a column name is the
    tool's own earlier choice (a re-run keeps it). A column this board does not have stops the compare."""
    sp = spec(cfg)
    dc = cfg.get("dnp") or {}
    d.ni_applies = d.bom is None or d.bom_format not in set(dc.get("company_bom_formats", ["ERP", "Agile", "NVIDIA"]))
    d.sku_cols = columns(d.dsn_props, d.parts or d.dsn_props, sp)
    want = AUTO if sku is None else norm(sku) if norm(sku) != norm(AUTO) else AUTO
    if want == AUTO:
        d.sku, d.sku_why = pick(d.sku_cols)
        d.sku_how = "auto" if d.sku else "none"
    elif not want:
        d.sku, d.sku_why, d.sku_how = "", "", "none"
    elif want not in d.sku_cols:
        raise StuffingError(f"{d.label}：指定的 SKU 欄「{sku}」在這一版的 DSN 裡不存在，沒有開始比對。"
                            + (f"這一版有的欄位：{'、'.join(d.sku_cols)}。" if d.sku_cols else "這一版的 DSN 沒有 SKU 欄，或沒有讀到 DSN。"))
    else:
        d.sku, d.sku_why, d.sku_how = want, "", how or "manual"
    d.ni, d.mark_conflict, d.sku_open, d.marks_unknown = set(), {}, [], {}
    d.conflict_on = frozenset()
    for r in (d.parts or d.dsn_props):
        props = d.dsn_props.get(r) or {}
        gen = general(props, sp)
        g_ni, g_on = [m for m in gen if m[2] == NI], [m for m in gen if m[2] == ON]
        for n, v, k in gen:
            if k == UNKNOWN:
                d.marks_unknown[f"{n}={v}"] = d.marks_unknown.get(f"{n}={v}", 0) + 1
        s = sku_mark(props, d.sku, sp) if d.sku else None
        s_kind = (None if not d.sku else "missing" if s is None else UNKNOWN if s[2] in (UNKNOWN, NO_BOM) else s[2])
        if g_ni or s_kind == NI:
            d.ni.add(r)
        if g_ni and (g_on or s_kind == ON) or g_on and s_kind == NI:
            no = [f"{n}={v}" for n, v, k in [*gen, *([s] if s else [])] if k == NI]
            yes = [f"{n}={v}" for n, v, k in [*gen, *([s] if s else [])] if k == ON]
            d.mark_conflict[r] = (no, yes)
        if s_kind in ("missing", UNKNOWN) and not g_ni and not g_on:
            d.sku_open.append({"refdes": r, "why": "missing" if s is None else "unknown", "raw": s[1] if s else ""})
    d.sku_open.sort(key=lambda x: natkey(x["refdes"]))


def value_marks(d: Design, cfg: dict) -> list[str]:
    """Parts whose VALUE text carries a "not installed" word set apart by / _ - or a blank (NC/4K7, 10K_NI) while the marks say installed.
    Never taken as a mark (the marks are the one source): only counted, so that the reader sees the drawing says two things.
    No SKU chosen: a part that one of the SKU columns does mark is no such case, its mark waits for the choice (input_notes.needs_sku)."""
    if not d.ni_applies:
        return []
    sp = spec(cfg)
    words = "|".join(sorted((re.escape(norm(v)) for v in not_populated(cfg) if sp and norm(v).isalnum()), key=len, reverse=True))
    if not words:
        return []
    rx = re.compile(rf"(?:{words})\s*[/_\- ].+|.+[/_\- ]\s*(?:{words})")
    waits = lambda r: not d.sku and any(m and m[2] == NI for m in (sku_mark(d.dsn_props.get(r) or {}, c, sp) for c in d.sku_cols))  # noqa: E731
    return sorted((r for r in d.parts if r not in d.ni and rx.fullmatch(norm(d.value(r) or "")) and not waits(r)), key=natkey)


def explicit_ni(d: Design, r: str, cfg: dict) -> bool:
    """The drawing itself says not installed (general property or the chosen SKU column) and nothing on it says the opposite."""
    sp = spec(cfg)
    props = (getattr(d, "dsn_props", None) or {}).get(r) or {}
    ks = [m[2] for m in general(props, sp)]
    col = getattr(d, "sku", "")
    if col and (s := sku_mark(props, col, sp)):
        ks.append(s[2])
    return NI in ks and ON not in ks


def other_skus(d: Design, r: str, cfg: dict) -> list[str]:
    """SKU columns in use, other than the chosen one, that install this part while the chosen one does not: what makes it an OPTION and not
    a part nobody ever installs (spec DC10 with the owner's answer of 2026-12-15). Empty without a chosen SKU, when a general property says
    not installed (that holds for every SKU), when the marks contradict each other, or when the part is built after all."""
    if not getattr(d, "sku", "") or r in d.mark_conflict or d.stuffed(r):
        return []
    sp = spec(cfg)
    props = d.dsn_props.get(r) or {}
    if any(k == NI for _n, _v, k in general(props, sp)):
        return []
    s = sku_mark(props, d.sku, sp)
    if not s or s[2] != NI:
        return []
    out = []
    for c in in_use(d.sku_cols):
        m = sku_mark(props, c, sp) if c != d.sku else None
        if m and m[2] in (BLANK, ON):
            out.append(c)
    return sorted(out)


def fitted_in(d: Design, r: str, col: str, sp: Spec) -> bool:
    """The drawing says that SKU `col` installs this part: no general "not installed", no contradiction, and the column is there and blank or
    says installed. A missing column or a text nobody knows is no evidence."""
    props = d.dsn_props.get(r) or {}
    m = sku_mark(props, col, sp)
    return bool(m and m[2] in (BLANK, ON) and all(k != NI for _n, _v, k in general(props, sp)))


def connects(d: Design, net: str, start: str, col: str, cfg: dict, no_end) -> bool:
    """In SKU `col` the pin of part `start` on `net` reaches a part that is an end (not no_end: a resistor, a bare test pad), through resistors that this ONE SKU installs
    (GPT DC32: two resistors in series, each fitted in another SKU, never make a path)."""
    sp, seen, todo = spec(cfg), {net}, [net]
    while todo:
        for r, _pin in d.nets.get(todo.pop(), []):
            if r == start or not fitted_in(d, r, col, sp):
                continue
            if not no_end(r):
                return True
            for k in d.pins_of(r):
                n = d.pin_net[k]
                if n not in seen:
                    seen.add(n)
                    todo.append(n)
    return False


# ---------------------------------------------------------------- contradicting marks: the worst case of each rule
_PASSIVE = re.compile(r"P?(?:R|RS|RN|C|EC|L|LB|FB|F)\d", re.I)


EXACT = 4                                                  # up to this many contradicting parts every combination is tried (15 more passes)
EACH = 12                                                  # up to this many: each one alone installed and each one alone missing


def _atoms(designs) -> list[tuple]:
    """(RefDes, designs it belongs to) of every contradicting part that the marks decide. The same part with the same marks on both sides
    of a compare is ONE unknown: it is installed on both or on none, never a change between the versions. Same marks = the same
    properties say no and the same say yes; NI against ni or DNP is another spelling, no other state (Codex round 2)."""
    by: dict = {}
    for d in designs:
        if d.ni_applies:
            for r, marks in d.mark_conflict.items():
                who = [sorted(norm(m.partition("=")[0]) for m in side) for side in marks]
                by.setdefault((r, repr(who)), []).append(d)
    return [(k[0], tuple(by[k])) for k in sorted(by, key=lambda k: (natkey(k[0]), k[1]))]


def tried_all(designs) -> bool:
    return len(_atoms(designs)) <= EXACT


def tried(designs) -> dict:
    """How complete the worst case of this compare is, for the snapshot and every output (GPT DC30-A). unknown = independent unknowns of
    both sides together; tried = passes of the checks that look at both sides, the plain one included. {} = nothing contradicts."""
    atoms = _atoms(designs)
    return {"unknown": len(atoms), "combinations": 2 ** len(atoms), "tried": 1 + len(_views(atoms)), "complete": tried_all(designs)} if atoms else {}


def _views(atoms: list[tuple]) -> list[frozenset]:
    """Which contradicting parts (index into atoms) count as installed, one set per extra pass; the base pass (none installed) is not in it.
    All combinations for a few parts. For more: all of them; only the parts being checked (ICs, connectors), so a resistor or capacitor
    that may be missing is no evidence for them; then one by one. That is not every combination: conflict_findings() says so."""
    n = range(len(atoms))
    if len(atoms) <= EXACT:
        return [frozenset(c) for k in n for c in itertools.combinations(n, k + 1)]
    out = [frozenset(n), frozenset(i for i in n if not _PASSIVE.match(atoms[i][0]))]
    if len(atoms) <= EACH:
        out += [frozenset([i]) for i in n] + [frozenset(n) - {i} for i in n]
    return [v for v in dict.fromkeys(out) if v]


def _by_key(fs: list[Finding]) -> dict[str, Finding]:
    out: dict[str, Finding] = {}
    for f in fs:
        if f.key not in out or SEV.get(f.severity, 9) < SEV.get(out[f.key].severity, 9):
            out[f.key] = f
    return out


ASSUMED = "Only if (install marks contradict each other): "


def _assume(f: Finding, atoms: list[tuple], view: frozenset, sev: dict, two: bool) -> None:
    """Writes into the finding which state of the contradicting parts it rests on: the parts whose flip alone makes it go away or milder;
    when no pass answers that, the parts the finding names, else all of them."""
    best, n, on = sev[view], range(len(atoms)), set((f.evidence or {}).get("assumed_on") or ())
    flip = {i: view ^ {i} for i in n}
    rel = [i for i in n if flip[i] in sev and (sev[flip[i]] is None or sev[flip[i]] > best)]
    if not rel:
        words = set(re.findall(r"[A-Za-z][\w\-]*", f"{f.title} {f.detail}")) | set(f.refdes)
        rel = [i for i in n if atoms[i][0] in words] or list(n)
    txt = ", ".join(f"{atoms[i][0]}{' on ' + atoms[i][1][0].label if two and len(atoms[i][1]) == 1 else ''} "
                    f"{'installed' if i in view or atoms[i][0] in on else 'not installed'}" for i in rel[:EACH]) + (", ..." if len(rel) > EACH else "")
    f.detail = (f.detail + "\n" if f.detail else "") + ASSUMED + txt + "."


def worst(designs, base: list[Finding], fn) -> list[Finding]:
    """base (the findings with every contradicting part left out) plus what the other passes add: each Finding key once, at its highest
    severity. A finding that does not hold in every pass says what it rests on (_assume). fn() computes the findings again with the
    designs as they are set. No contradiction = base, the same object."""
    designs = [d for d in designs if d is not None]
    atoms = _atoms(designs)
    if not atoms:
        return base
    none = frozenset()
    runs = {none: _by_key(base)}
    try:
        for v in _views(atoms):
            for d in designs:
                d.conflict_on = frozenset(atoms[i][0] for i in v if any(x is d for x in atoms[i][1]))
            runs[v] = _by_key(fn())
    finally:
        for d in designs:
            d.conflict_on = none
    out = list(base)
    at = {id(f): i for i, f in enumerate(out)}
    for key in dict.fromkeys(k for r in runs.values() for k in r):
        sev = {v: SEV.get(r[key].severity, 9) if key in r else None for v, r in runs.items()}
        best = min(s for s in sev.values() if s is not None)
        view = next(v for v, s in sev.items() if s == best)
        f = runs[view][key]
        if any(s != best for s in sev.values()):
            _assume(f, atoms, view, sev, len(designs) > 1)
        if view == none:
            continue
        if key in runs[none]:
            out[at[id(runs[none][key])]] = f
        else:
            out.append(f)
    return out


def all_on(d: Design):
    """Context: every contradicting part of d counts as installed (the capacitor table lists them as checked)."""
    class _C:
        def __enter__(self):
            d.conflict_on = frozenset(d.mark_conflict) if d.ni_applies else frozenset()

        def __exit__(self, *a):
            d.conflict_on = frozenset()
    return _C()


def conflict_findings(d: Design, cfg: dict, every: bool = True) -> list[Finding]:
    """One WARN per part whose marks contradict each other and no company BOM settles it. every = tried_all(): all combinations were tried."""
    if not d.ni_applies or not d.mark_conflict:
        return []
    out = []
    for r in sorted(d.mark_conflict, key=natkey):
        no, yes = d.mark_conflict[r]
        p = d.page_of(r)
        out.append(Finding(category="BOMCHK", rule="STUFF_MARK_CONFLICT", severity="WARN",
                           title=f"{r} install marks contradict each other: {', '.join(no)} against {', '.join(yes)}",
                           detail="No company BOM settles it. Every rule takes its worst case for this part: installed where the part "
                                  "itself is checked, not installed where it would be evidence that all is well. Not a formal conclusion."
                                  + ("" if every else f" More than {EXACT} such parts: not every combination was tried."),
                           refdes=[r], page=p, page_title=d.page_title(p), evidence={"not_installed": no, "installed": yes},
                           key=f"STUFF_MARK_CONFLICT|{r}").finalize())
    return out


# ---------------------------------------------------------------- what the user's own list changes
def growth(d: Design, cfg: dict) -> dict:
    """The "not installed" count with the list in force against the count with the tool's own list, for the same SKU choice.
    ask = the user's list adds more than dnp.growth_confirm_pct per cent (or anything at all on a board that had none)."""
    dc = cfg.get("dnp") or {}
    base = dict(cfg, dnp=dict({k: v for k, v in dc.items() if k != "dsn_values"},
                              value_map=dict(dc.get("value_map") or {}, not_populated=DEFAULT_MAP["not_populated"])))
    mine, std = set(not_populated(cfg)), {norm(v) for v in DEFAULT_MAP["not_populated"]}
    out = {"added": sorted(mine - std), "removed": sorted(std - mine), "now": len(d.ni), "default": len(d.ni), "more": [], "less": [], "ask": False}
    if mine == std:
        return out
    try:
        sp = spec(base)
    except StuffingError:                                  # the user moved a default value to "installed": no common base to count against
        sp = None
    if sp is None:
        return out
    ref = set()
    for r in (d.parts or d.dsn_props):
        props = d.dsn_props.get(r) or {}
        s = sku_mark(props, d.sku, sp) if d.sku else None
        if any(k == NI for _n, _v, k in general(props, sp)) or (s and s[2] == NI):
            ref.add(r)
    pct = float(dc.get("growth_confirm_pct", GROWTH_PCT))
    out.update(default=len(ref), more=sorted(d.ni - ref, key=natkey), less=sorted(ref - d.ni, key=natkey))
    n = len(d.ni) - len(ref)
    out["ask"] = n > 0 and (not ref or n / len(ref) * 100 > pct)
    return out


# ---------------------------------------------------------------- the main page: what a folder's DSN holds, before any compare
@functools.lru_cache(maxsize=16)
def _read(dsn: str, dstamp: tuple, prt: str, pstamp: tuple) -> tuple[dict, frozenset]:
    from pathlib import Path

    from .loader import _refdes_of
    from .parsers.dsn import read_part_props
    refs = frozenset(_refdes_of(Path(prt))) if prt else frozenset()
    props = read_part_props(dsn, wanted=set(refs) or None)
    return props, refs or frozenset(r for r, p in props.items() if "PCB Footprint" in p)


@functools.lru_cache(maxsize=64)
def _texts(dsn: str, stamp: tuple) -> frozenset:
    from .parsers.dsn import short_texts
    return frozenset(short_texts(dsn))


def has_sku(files: dict, cfg: dict) -> bool:
    """Does any text of the DSN look like the name of a SKU column? Quick: a board without one is not read part by part for the picker
    (a real board whose string table cannot be found takes 45 s there, for nothing)."""
    dsn, sp = files.get("dsn"), spec(cfg)
    return bool(dsn) and any(sp.is_sku(t) for t in _texts(str(dsn), _stamp(dsn)))


def _stamp(p) -> tuple:
    import os
    s = os.stat(p)
    return s.st_mtime_ns, s.st_size


def peek(files: dict, cfg: dict, label: str = "") -> Design | None:
    """A Design that carries only the DSN marks of this folder's parts (no nets, no BOM), for the SKU picker. None without a DSN. The file
    is read once per content (path + time + size); raises OSError when it cannot be opened."""
    dsn, prt = files.get("dsn"), files.get("pstxprt")
    if not dsn:
        return None
    props, refs = _read(str(dsn), _stamp(dsn), str(prt or ""), _stamp(prt) if prt else ())
    d = Design(label=label)
    d.dsn_props = {r: props.get(r) or {} for r in refs}
    if not any(d.dsn_props.values()):
        raise OSError("DSN 讀不到零件屬性")
    apply(d, cfg, "")
    return d


@functools.lru_cache(maxsize=32)
def _bom_format(bom: str, stamp: tuple) -> str:
    from pathlib import Path

    from .parsers.bom_erp import sniff_bom
    return sniff_bom(Path(bom)) or ""


def bom_decides(files: dict, cfg: dict) -> bool:
    """Will the BOM of this folder decide what is built (a company BOM)? Read from its header, before any compare."""
    bom = files.get("bom")
    try:
        return bool(bom) and _bom_format(str(bom), _stamp(bom)) in set(
            (cfg.get("dnp") or {}).get("company_bom_formats", ["ERP", "Agile", "NVIDIA"]))
    except OSError:
        return False


def to_confirm(files: dict, cfg: dict, sku: str | None = AUTO) -> dict | None:
    """growth() of one folder when the user's own list makes many more parts count as not installed and no company BOM decides: asked
    before a compare (spec DC18). None = nothing to ask. cfg = with the profile's list (with_list)."""
    if set(not_populated(cfg)) == {norm(v) for v in DEFAULT_MAP["not_populated"]} or bom_decides(files, cfg):
        return None
    try:
        d = peek(files, cfg)
        if d is None:
            return None
        apply(d, cfg, sku)
    except (OSError, StuffingError):
        return None                                        # the compare itself says what is wrong with the file or the choice
    g = growth(d, cfg)
    return g if g["ask"] else None
