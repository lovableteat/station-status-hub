"""Engine side of the datasheet library: which board part is which library part, and its pin facts.

Read once per run from cfg["_dslib"] (config.load_config loads config/ds_compiled.yaml, so a library update during a
compare does not touch that compare). No file / an empty library -> no facts -> every rule as before.

Part match (design DR01, DR03, P1-1, Codex round 1 12-22): all or nothing per RefDes.
  texts: BOM main "PN desc spec" (the mounted part; without a BOM the symbol VALUE), then each BOM alternate.
  per text: full MPN as a whole token first, else the signed regex. Refused, and shown in the compare's warnings: two or
  more part_ids on one text; a symbol VALUE that is another library part than the BOM; an alternate the library does not
  have; an alternate that differs in pin name, electrical type or power domain on a pin the board uses.
Package (owner question 2 option A, 12-22; P1-1): the package code in the part number first (mpn.py), then the pins
  must fit it: its pin set holds every pin number of the board symbol and its signed pin names equal the symbol pin
  names; a contradiction = not used. A text without a package code: the package the pins fit; several such packages
  count when the signed name, type, domain, its supply pins and voltage range are equal on the board's pins (P1-1);
  PIN columns that are only collected so far never decide. The exposed pad is left out and never gets a fact.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from ..model import Design
from .mpn import automotive_as_plain, grade_left_out, named_package

_TOKEN = "(?<![A-Z0-9]){}(?![A-Z0-9])"
_EPAD = re.compile(r"^(E?PAD|EP|EPGND|DAP|TPAD|THERMALPAD|EXPOSEDPAD)$")
_LOW = "#"


def canon_name(s: str) -> str:
    """Pin name for matching: case, blanks and '_' do not count; active-low marks (/OE, ~OE, OE*, OE#) are one mark, and
    + - / stay, so IN+ is never IN- and RESET is never RESET# (Codex round 1 #12)."""
    t = re.sub(r"[\s_]", "", (s or "").upper())
    low = "\\" in t                                  # OrCAD overline: O\\E\\
    t = t.replace("\\", "")
    while t[:1] in ("/", "~", "!"):
        t, low = t[1:], True
    while t[-1:] in ("#", "*"):
        t, low = t[:-1], True
    return t + (_LOW if low else "")


def _is_pad(num: str, name: str) -> bool:
    return bool(_EPAD.match(canon_name(num)) or _EPAD.match(canon_name(name)))


@dataclass
class PartHit:
    part_id: str
    package: str = ""
    how: str = ""                    # 完整料號 / regex
    alternates: list[str] = field(default_factory=list)   # other library parts among the BOM alternates


class DsFacts:
    """Which signed facts count for each part of one design. All or nothing per RefDes: every BOM candidate must be in the
    library and agree on the pins the board uses, else the part keeps the built-in behaviour and `notes` says why (a
    built-in alarm is never removed on the strength of one candidate only)."""

    def __init__(self, d: Design, cfg: dict):
        lib = cfg.get("_dslib") or {}
        self.version = lib.get("lib_version", "")
        self.parts = {p["part_id"]: p for p in lib.get("parts") or []}
        self.hits: dict[str, PartHit] = {}
        self.pins: dict[tuple[str, str], dict] = {}            # (refdes, pin number) -> compiled pin fact
        self.i2c_ids: dict[str, set[str]] = {}                 # refdes -> library parts whose I2C row counts for it
        self.i2c_fmax: dict[str, int | None] = {}              # refdes -> bus speed when its BOM candidates differ
        self.notes: list[dict] = []                            # disclosures: {refdes, kind, text}
        if cfg.get("_dslib_error"):
            self.notes.append({"refdes": "", "kind": "沒有用上", "text": f"{cfg['_dslib_error']}；這次照沒有這個檔判"})
        if not self.parts:
            return
        self._i2c = {e["part_id"]: e for e in lib.get("i2c") or []}
        self._rx = []
        for pid, p in sorted(self.parts.items()):
            full = p.get("mpn_full") or ""
            self._rx.append((pid, re.compile(_TOKEN.format(re.escape(full)), re.IGNORECASE) if full else None,
                             re.compile(p["mpn_regex"], re.IGNORECASE) if p.get("mpn_regex") else None))
        for r in sorted(d.parts):
            try:
                self._one(d, r)
            except Exception as e:  # noqa: BLE001  (one part's data must not cost the rules of the whole board)
                self.i2c_ids.pop(r, None)
                self.pins = {k: f for k, f in self.pins.items() if k[0] != r}
                self._note(r, "資料讀取出錯", f"{type(e).__name__}: {e}，不套用")

    # ---- matching
    def _which(self, text: str) -> tuple[set[str], str]:
        if not text:
            return set(), ""
        full = {pid for pid, f, _ in self._rx if f is not None and f.search(text)}
        if full:
            return full, "完整料號"
        return {pid for pid, _, rx in self._rx if rx is not None and rx.search(text)}, "regex"

    def _texts(self, d: Design, r: str) -> tuple[str, list[str]]:
        it = d.bom.get(r) if d.bom else None
        if it is not None:
            return f"{it.pn} {it.desc} {it.spec}".strip(), [f"{pn} {desc} {spec}".strip() for pn, desc, spec in it.alternates]
        if d.bom is None:
            return d.value(r), []
        return "", []                                   # a DNP part (not in the BOM): no facts needed

    def _package(self, board: dict, part: dict, text: str) -> tuple[str, str]:
        """(package, why not). The exposed pad never decides: each symbol library numbers it as it likes."""
        said, no = named_package(text, part)
        if no:
            return "", no
        fits, why = [], []
        for pkg, pk in sorted((part.get("packages") or {}).items()):
            if said and pkg != said:
                continue
            extra = sorted(set(board) - set(pk.get("pin_set") or []))
            if extra:
                why.append(f"{pkg}: 符號腳 {', '.join(extra[:5])} 不在封裝腳號")
                continue
            bad = [n for n, f in (pk.get("pins") or {}).items() if n in board and not _is_pad(n, f.get("name", ""))
                   and canon_name(board[n]) != canon_name(f.get("name", ""))]
            if bad:
                why.append(f"{pkg}: 腳名對不上 " + ", ".join(f"{n} 符號 {board[n]} / datasheet {pk['pins'][n]['name']}"
                                                       for n in bad[:5]))
                continue
            fits.append(pkg)
        # a package nobody signed a pin of gives no fact and cannot make a signed one ambiguous
        named = [p for p in fits if part["packages"][p].get("pins")] if len(fits) > 1 else fits
        if named and all(self._facts_on(part, p, board) == self._facts_on(part, named[0], board) for p in named[1:]):
            return named[0], ""                        # DBV and DCK of LVC1G07: same numbers, names and signed facts
        return "", ("兩個以上封裝吻合，簽核內容不同或都還沒簽：" + ", ".join(fits)) if fits else \
            ((f"料號寫的封裝是 {said}，圖面符號對不上：" if said else "沒有封裝吻合：") + "；".join(why))

    @staticmethod
    def _facts_on(part: dict, pkg: str, board: dict) -> dict:
        """Of each board pin in this package: name, electrical type, domain name, supply pins and voltage range of the
        domain; None = not signed. PIN columns that are only collected (內建上下拉, NC處理, 功能角色 ...) stay out: they
        must not change a verdict of today (Codex round 2 #10). A rule that starts to read one adds it here."""
        pk = part["packages"][pkg]
        doms, pins, out = pk.get("domains") or {}, pk.get("pins") or {}, {}
        for n in board:
            f = pins.get(n)
            dom = doms.get(f.get("domain")) if f else None
            out[n] = None if f is None else (canon_name(f.get("name", "")), f.get("etype"), f.get("domain"),
                                             tuple(sorted(dom["pins"])) if dom else None, dom.get("range") if dom else None)
        return out

    def _note(self, r: str, kind: str, text: str) -> None:
        self.notes.append({"refdes": r, "kind": kind, "text": text})

    def _one(self, d: Design, r: str) -> None:
        main, alts = self._texts(d, r)
        ids, how = self._which(main)
        if len(ids) > 1:
            return self._note(r, "料號多重命中", f"{main} -> {', '.join(sorted(ids))}，不套用")
        if not ids:
            return None
        pid = next(iter(ids))
        on_symbol, _ = self._which(d.value(r))
        if on_symbol and pid not in on_symbol:
            return self._note(r, "圖面跟 BOM 是不同料", f"圖面 {', '.join(sorted(on_symbol))} / BOM {pid}，不套用")
        hit, others = PartHit(pid, "", how), []
        for t in alts:
            aid, _ = self._which(t)
            if not aid:
                return self._note(r, "替代料沒資料", f"{t}：主料 {pid} 的資料先不套用")
            if len(aid) > 1:
                return self._note(r, "料號多重命中", f"{t} -> {', '.join(sorted(aid))}，不套用")
            others.append((next(iter(aid)), t))
            if aid != {pid} and not aid <= set(hit.alternates):
                hit.alternates += aid
        self.hits[r] = hit
        cands = [pid, *hit.alternates]
        board = {k[1]: d.base_pin_name(k) for k in d.pins_of(r)}
        board = {n: nm for n, nm in board.items() if not _is_pad(n, nm)}
        if not any(self.parts[x].get("packages") for x in cands):
            return self._use_i2c(r, cands)             # only the I2C row is signed: pins are matched by name there
        pkg, why = self._package(board, self.parts[pid], main)
        if not pkg:
            return self._note(r, "封裝認不出", f"{pid}: {why}")
        hit.package = pkg
        grade = grade_left_out(main, self.parts[pid])
        if grade:                                      # used all the same; the reader sees which grade was taken
            self._note(r, "等級未寫", f"{pid}: BOM 料號沒寫等級，照已簽的 {self.parts[pid].get('mpn_full')}（等級 {grade}）套用")
        if automotive_as_plain(main, self.parts[pid]):
            self._note(r, "車規版照一般版", f"{pid}: BOM 料號是車規版（Q1），照已簽的一般版 {self.parts[pid].get('mpn_full')} 套用")
        mine, built = self._view(pid, pkg, board), [(pid, pkg)]
        for oid, t in others:                          # also the same part in another package (DBVR / DCKR)
            opkg, why = self._package(board, self.parts[oid], t)
            if not opkg:                               # whatever is signed or not: this one may be another pinout
                return self._note(r, "替代料封裝認不出", f"{t}: {oid}: {why}，不套用")
            other = self._view(oid, opkg, board)
            diff = [n for n in board if mine.get(n) != other.get(n)]
            if diff:
                return self._note(r, "替代料腳位不同", f"{pid} vs {oid}: 腳 {', '.join(diff[:8])}，不套用")
            if (oid, opkg) not in built:
                built.append((oid, opkg))
        for n, f in (self.parts[pid]["packages"][pkg].get("pins") or {}).items():
            if n in board:
                self.pins[(r, n)] = dict(f, part_id=pid, package=pkg, built=[
                    (o, op, self.parts[o]["packages"][op]["pins"][n]) for o, op in built])
        return self._use_i2c(r, cands)

    def _use_i2c(self, r: str, cands: list[str]) -> None:
        """The I2C row counts once the part is settled (package included) and every BOM candidate answers the same
        addresses on the same pins. The speed is no part of that (Codex round 2 #9): the bus shows the slowest one."""
        rows = [self._i2c.get(x) for x in cands]
        i2c = [x and {k: v for k, v in x.items() if k not in _I2C_WHO} for x in rows]
        if i2c[0] is not None and all(x == i2c[0] for x in i2c):
            self.i2c_ids[r] = set(cands)
            speed = {x.get("fmax_khz") for x in rows}
            if len(speed) > 1:
                self.i2c_fmax[r] = None if None in speed else min(speed)
        elif any(x is not None for x in i2c):
            self._note(r, "替代料 I2C 資料不同", f"{' / '.join(cands)}：位址資料不同或沒簽，不套用")

    def _view(self, pid: str, pkg: str, board: dict) -> dict:
        """What two candidates must agree on for each pin: name, electrical type, the supply pins it runs from (each part
        names its domains as it likes)."""
        return {n: (x[0], x[1], x[3]) for n, x in self._facts_on(self.parts[pid], pkg, board).items() if x is not None}

    # ---- what the rules read
    def domain_pins(self, k: tuple[str, str]) -> list[str] | None:
        """Pin numbers of the PWR pins of the domain this pin belongs to (signed); None = no fact."""
        f = self.pins.get(k)
        if not f or not f.get("domain"):
            return None
        dom = (self.parts[f["part_id"]]["packages"][f["package"]].get("domains") or {}).get(f["domain"])
        return list(dom["pins"]) if dom else None

    def etype(self, k: tuple[str, str]) -> str:
        return (self.pins.get(k) or {}).get("etype", "")

    def summary(self) -> str:
        """One line for the head of the review list: how many parts took library data, how many of them on a part
        number without its grade letters, how many were refused (each of those is a line of the compare's warnings)."""
        used = {k[0] for k in self.pins} | set(self.i2c_ids)
        # QA A-P2-4: a part is counted once. Told-but-used notes count only for parts that did take data; a part that took
        # some data (pins, not the I2C row) is "used", not "refused"
        grade = {n["refdes"] for n in self.notes if n["kind"] == "等級未寫"} & used
        auto = {n["refdes"] for n in self.notes if n["kind"] == "車規版照一般版"} & used
        no = {n["refdes"] for n in self.notes if n["refdes"]} - used
        return (f"套用 {len(used)} 顆，其中料號沒寫等級照套 {len(grade)} 顆" + (f"、車規版照一般版套 {len(auto)} 顆" if auto else "")
                + f"；沒套用 {len(no)} 顆（原因在比對警告）")

    def warnings(self) -> list[str]:
        """One line per reason for the compare's warning list (DR01, §13 P1-1: a refused match is always shown)."""
        by: dict[tuple[str, str], list[str]] = {}
        for n in self.notes:
            by.setdefault((n["kind"], n["text"]), []).append(n["refdes"])
        return [f"datasheet 庫{kind}：{text}" + (f"（{', '.join(rs[:10])}{f' 等 {len(rs)} 顆' if len(rs) > 10 else ''}）"
                                            if rs[0] else "")
                for (kind, text), rs in by.items()]


_I2C_WHO = {"name", "mpn", "src", "part_id", "signed_by", "signed_date", "origin", "fmax_khz"}
OD_TYPES = {"OUT_OD", "IO_OD"}
PUSH_PULL = {"OUT_PP", "OUT_3S"}


def apply_roles(pin_roles: dict, facts: DsFacts) -> None:
    """Signed electrical type over the pin-name guess (CONSUMER: PIN.電氣型態 -> OPEN_DRAIN / CTRL_PULL / PULLUP_DOUBLE):
    OUT_OD / IO_OD -> open_drain (sure); any other signed type drops open_drain_maybe; OUT_PP / OUT_3S also drop a
    name-guessed open_drain (a push-pull PG); ANALOG adds analog (LDO / eFuse pins default to it, §13 P1-3). An input
    named SCL keeps open_drain: on this engine the role marks the
    node as an open-drain bus that needs a pull-up, which stays true for the receiving pin."""
    for k, f in facts.pins.items():
        if k not in pin_roles:
            continue
        et = f.get("etype", "")
        rl = set(pin_roles[k])
        if et in OD_TYPES:
            rl.add("open_drain")
            rl.discard("open_drain_maybe")
        elif et:
            rl.discard("open_drain_maybe")
            if et in PUSH_PULL:
                rl.discard("open_drain")
            if et == "ANALOG":
                rl.add("analog")              # A3 never compares an analog pin with the IC supply (design §13 P1-3)
        pin_roles[k] = rl


# ------------------------------------------------------------------ A2 pull-up too strong with signed VOL / IOL / VIL rows
ALL_INPUTS = "全部輸入"
IN_TYPES = {"IN", "IO", "IO_OD"}


def param_rows(facts: DsFacts, k: tuple[str, str], param: str) -> list[tuple[str, list[dict]]]:
    """[(part_id, rows of `param` for this pin)] of the mounted part and every BOM alternate, one entry per part and
    package, each looked up with its own pin and domain names (P1-1: numbers are judged for each candidate, the
    worst decides). A candidate without a row is listed with [] once another one has rows. [] = no signed row."""
    f = facts.pins.get(k)
    if not f:
        return []
    out = []
    for pid, _, own in f["built"]:
        rows = []
        for r in facts.parts[pid].get("params") or []:
            on = r.get("pins") or []
            if r.get("param") == param and (
                    canon_name(own.get("name", "")) in {canon_name(x) for x in on if x}
                    or (own.get("domain") and own["domain"] in on)
                    or (ALL_INPUTS in on and own.get("etype") in IN_TYPES)):
                rows.append(r)
        out.append((pid, rows))
    return out if any(rows for _, rows in out) else []


OUTPUT_ONLY = {"OUT_OD", "OUT_PP", "OUT_3S", "PWR", "GND", "NC"}
_ANY_MODE = {"", "全溫", "全溫度範圍", "全部"}
_IOL_ONLY = re.compile(r"^\s*IOL\s*=\s*[\d.]+\s*[munµμ]?A\s*$", re.IGNORECASE)


def _conditional(r: dict, iol_ok: bool = False) -> bool:
    """The row holds only in a mode / at a temperature / under a condition no rule can check on a netlist (Codex #7).
    `iol_ok`: a lone IOL condition is the one A2 does check, on VOL rows only."""
    ct = r.get("cond_text") or ""
    return (r.get("mode") or "").strip() not in _ANY_MODE or bool(ct.strip() and not (iol_ok and _IOL_ONLY.match(ct)))


def vil_one(rows: list[dict], v_lo: float | None, v_hi: float | None) -> float | None:
    """Lowest VIL max of one receiver over its supply range. Range rows ('3~3.6V') must cover the supply lower bound,
    and every row the range touches counts; a single-VCC row ('3V') counts when it is the highest one at or below the
    lower bound, and one inside the range ('3.3V') only adds to those. A ratio row (0.35×VCC) is taken at the lower bound. None = cannot tell: supply unknown, no row that
    fits, or one of the rows that fit has a condition nobody can check here (a row for another supply does not matter)."""
    if v_lo is None or v_hi is None:
        return None
    ranged, single, free, inside = [], [], [], []
    for r in rows:
        vc, ratio = r.get("vcc"), r.get("max_ratio")
        v = r.get("max") if ratio is None else ratio * v_lo
        if v is None:
            continue
        v = None if _conditional(r) else v
        if vc is None:
            free.append(v)
        elif vc[0] == vc[1]:
            if vc[0] <= v_lo + 1e-9:
                single.append((vc[0], v))
            elif vc[0] <= v_hi + 1e-9:
                inside.append(v)
        elif vc[0] <= v_hi and vc[1] >= v_lo:
            ranged.append((vc, v))
    if ranged and not any(vc[0] <= v_lo <= vc[1] for vc, _ in ranged):
        return None
    top = max((c for c, _ in single), default=None)
    vals = free + [v for _, v in ranged] + [v for c, v in single if c == top]
    return None if not vals or None in vals + inside else min(vals + inside)


def a2_one(rows: list[dict], v_lo: float | None, vpu_hi: float, req: float, vil: float | None) -> tuple[str, str]:
    """One driver, one candidate part (design §13 P0-2): rows whose VCC condition the driver's supply lower bound meets;
    the smallest IOL row that sinks the current at its own VOL; its VOL max against the receiver VIL.
    Current = (pull-up upper bound - VOL max) / R: the row guarantees VOL <= max while it sinks IOL, so once the load line
    at VOL max stays at or below IOL the pin settles at or below VOL max.
    Returns (ok | fail | unknown, text)."""
    if v_lo is None:
        return "unknown", "驅動端自己的電源域或電壓不明"
    cand = []
    for r in rows:
        iol, vol, vc = (r.get("cond") or {}).get("IOL"), r.get("max"), r.get("vcc")
        if iol is None or vol is None:
            continue
        if vc is None or (vc[0] <= v_lo + 1e-9 if vc[0] == vc[1] else vc[0] <= v_lo <= vc[1]):
            if _conditional(r, iol_ok=True):
                return "unknown", f"VOL 列只在特定條件成立（{r.get('mode') or r.get('cond_text')}）"
            cand.append((iol, vol, r))
    if not cand:
        return "unknown", f"沒有 VCC ≤ {v_lo:.3g} V 的 VOL 列"
    cand.sort(key=lambda t: (t[0], t[1]))
    for iol, vol, r in cand:
        cur = float("inf") if req <= 0 else max(vpu_hi - vol, 0) / req
        if iol + 1e-12 >= cur:
            at = f"VCC {r['vcc'][0]:g} V, " if r.get("vcc") else ""
            row = f"{at}IOL {iol * 1e3:g} mA, VOL max {vol:g} V（{r.get('ref', '')}）"
            if vil is None:
                return "unknown", f"灌 {cur * 1e3:.1f} mA 選列 {row}，驅動端灌得動；接收端 VIL 不明"
            verdict = "ok" if vol <= vil + 1e-12 else "fail"
            return verdict, f"灌 {cur * 1e3:.1f} mA 選列 {row}，VOL {vol:g} V {'≤' if verdict == 'ok' else '>'} VIL {vil:.3g} V"
    iol, vol, _ = cand[-1]
    cur = float("inf") if req <= 0 else max(vpu_hi - vol, 0) / req
    return "fail", f"要灌 {cur * 1e3:.1f} mA，datasheet 最大的 IOL 列只有 {iol * 1e3:g} mA"
