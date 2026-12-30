"""The measures of dictionary section 2 on one position (G1), with the reason codes J01 to J27 of the spec's section 7.

A measure returns its value: text, an enum word, a float in the base unit, (L, H) for a count, (low, high) / a float for a fact, or PerNet for
the voltage of a node. When it cannot tell, it raises Unknown(code, sentence); nothing is ever filled in for missing data."""
from __future__ import annotations

from dataclasses import dataclass

from ..checks.drc import is_nettie
from ..checks.netrules import _solve
from . import dictionary as D
from . import limits
from .board import CAP_PX, OFF, ON, RES_PX, UNK, Board, g9_prefix
from .glob import Spec, sort_key


class Unknown(Exception):
    def __init__(self, code: str, text: str, inner: "Unknown | None" = None):
        super().__init__(f"{text}。[{code}]")
        self.code, self.text, self.inner = code, text, inner

    def sentence(self) -> str:
        return f"{self.text}。[{self.code}]"


@dataclass(frozen=True)
class Pos:
    """G1. part + pin: a pin (net None = not wired). part alone: a part. net alone: one net; node=True: the node of `net`,
    the result hangs on `net`."""
    part: str | None = None
    pin: str | None = None
    net: str | None = None
    node: bool = False


class PerNet(dict):
    """The voltage of a node of several nets, {net: volts} in the order of the node. They count as one point (D11, limits.NODE) and are still not
    one number: whoever compares asks limits.pick() which net decides, a listing shows the net its result hangs on."""


def _list(refs, n=10) -> str:
    refs = sorted(refs, key=sort_key)
    return "、".join(refs[:n]) + (f" 等共 {len(refs)} 顆" if len(refs) > n else "")


class Measurer:
    def __init__(self, board: Board, doc: dict | None = None, facts_off=()):
        self.b = board
        self.doc = doc or {}
        self.facts_off = set(facts_off)

    # ---- the position after the shared parameter pin (D10) ---------------------------------------------------------------
    def _move(self, m: str, a: dict, pos: Pos) -> Pos:
        name = a.get("pin")
        if name is None:
            return pos
        b, r = self.b, pos.part
        hit = b.pins_named(r, name)
        if not hit:
            raise Unknown("J01", f"參數 pin 的腳名「{name}」在 {r} 對不到腳（腳名不明的零件也算對不到）")
        if m.startswith("part."):
            return pos
        if len(hit) > 1:
            nums = "、".join(hit)
            if m.startswith("pin.") or m == "fact":
                raise Unknown("J02", f"參數 pin 的腳名「{name}」在 {r} 對到多支腳（{nums}），這個量測是逐腳的資料")
            if len({b.net_of(r, p) for p in hit}) > 1:
                raise Unknown("J02", f"參數 pin 的腳名「{name}」在 {r} 對到多支腳（{nums}），不在同一條 net")
        return Pos(part=r, pin=hit[0], net=b.net_of(r, hit[0]))

    def _wired(self, pos: Pos) -> str:
        if pos.net is None:
            raise Unknown("J03", "這支腳沒接線")
        return pos.net

    def _boundary(self, net: str) -> None:
        node = self.b.node(net)
        if node.unknown:
            raise Unknown("J24", f"這個節點接著上下件不明或標示矛盾的串接零件（{_list(node.unknown)}），照邊界不明的規定不量{self.b.hint(node.unknown)}")

    def _scope(self, pos: Pos, a: dict) -> tuple:
        """G7: the nets of the measuring range."""
        net = pos.net
        if self.b.is_power(net) or a.get("across", "node") == "net":
            return (net,)
        return self.b.node(net).nets

    # ---- entry ---------------------------------------------------------------------------------------------------------------
    def value(self, m: str, a: dict | None, pos: Pos):
        a = {k: v for k, v in (a or {}).items() if not k.startswith("x_")}
        for k, v in a.items():
            if isinstance(v, dict) and ("p" in v or "col" in v):
                raise ValueError(f"measure {m}: parameter {k} still is a reference {v}; the engine replaces it before measuring")
        pos = self._move(m, a, pos)
        return getattr(self, "_" + m.replace(".", "_"))(a, pos)

    # ---- net.* ---------------------------------------------------------------------------------------------------------------
    def _net_name(self, a, pos):
        net = self._wired(pos)
        if pos.node:
            self._boundary(net)
        return net

    def _net_kind(self, a, pos):
        if pos.net is None:
            return "NC"
        self._boundary(pos.net)
        if pos.node:
            kinds = {self.b.kind(n) for n in self.b.node(pos.net).nets}
            if len(kinds) > 1:
                raise Unknown("J04", f"節點裡各條 net 的種類不一致或有不明的（{_list(self.b.node(pos.net).nets)}）")
        return self.b.kind(pos.net)

    def _per_net(self, pos, one, what: str):
        """D11: on a node every net must have a value and all of them one point (limits.NODE: the program counts a 0 ohm part as 1 mohm, and
        the two ends of a resistor that carries no current differ in the last bits of the nodal solution). Then PerNet; one net: its value."""
        net = self._wired(pos)
        self._boundary(net)
        nets, got = self.b.node(net).nets if pos.node else (net,), []
        if len(nets) == 1:
            return one(net)                             # its own reason says more than "not the same"
        for n in nets:
            try:
                got.append(one(n))
            except Unknown:
                got.append(None)
        if None in got or not limits.same(min(got), max(got), "V", limits.NODE):
            raise Unknown("J04", f"節點裡各條 net 的{what}不一致或有不明的（{'、'.join(nets)}）")
        return PerNet(zip(nets, got, strict=True))

    def _volts1(self, net):
        v = self.b.volts(net)
        if v is None:
            raise Unknown("J05", f"net「{net}」沒有確知電壓")
        return v

    def _net_volts(self, a, pos):
        return self._per_net(pos, self._volts1, "電壓")

    def _net_level(self, a, pos):
        return self._per_net(pos, self.level1, "電壓")

    def level1(self, net: str) -> float:
        """net.level of ONE net, without the boundary check of its node (the caller does it)."""
        b = self.b
        v = b.volts(net)
        if v is not None:
            return v
        comp, stack, seen, rails = [], [net], {net}, set()
        edges, unk, bad = [], set(), set()
        done = set()
        while stack:
            x = stack.pop()
            comp.append(x)
            for r in b.parts_on(x):
                if r in done:
                    continue
                nn = b.two_nets(r)
                if not nn or not (b.is_res(r) or b.tie_kind(r)):
                    continue
                done.add(r)
                c = b.cls(r)
                if c == UNK:
                    unk.add(r)
                if c != ON:
                    continue
                ohm = 1e-3 if b.tie_kind(r) else b.g.res_ohm(r)
                if ohm is None:
                    bad.add(r)
                    ohm = 1.0                           # the reach goes on through it; the result is J08 anyway
                edges.append((nn[0], nn[1], max(ohm, 1e-3)))
                for y in nn:
                    if b.is_power(y):
                        rails.add(y)
                    elif y not in seen:
                        seen.add(y)
                        stack.append(y)
        if not rails:
            raise Unknown("J06", f"從「{net}」往外推，沒有碰到任何電源或地")
        src = {n: b.volts(n) for n in rails}
        for n in sorted(rails, key=sort_key):
            if src[n] is None:
                raise Unknown("J07", f"推算碰到的電源「{n}」沒有確知電壓")
        if bad:
            r = sorted(bad, key=sort_key)[0]
            raise Unknown("J08", f"{r} 的值「{b.d.value(r)}」讀不懂")
        if unk:
            raise Unknown("J09", f"候選裡的 {_list(unk)} 上下件不明或標示矛盾{b.hint(unk)}")
        adj: dict = {n: [] for n in comp}
        for x, y, ohm in edges:
            for p, q in ((x, y), (y, x)):
                if p in adj:
                    adj[p].append((q, ohm))
        comp.sort()
        return _solve(comp, adj, src)[net]

    def _net_parts(self, a, pos):
        net = self._wired(pos)
        self._boundary(net)
        spec = Spec(a.get("prefix", D.DEFAULT_PREFIX))
        lo = hi = 0
        for r in {r for n in self._scope(pos, a) for r in self.b.parts_on(n)}:
            if r == pos.part or not spec.match(g9_prefix(r)):
                continue
            c = self.b.cls(r)
            lo += c == ON
            hi += c != OFF
        return lo, hi

    # ---- cap.* / res.* (G6) ---------------------------------------------------------------------------------------------------
    def _g6(self, pos, a, px) -> list[tuple[str, str]]:
        """[(RefDes, far end f)] sorted by RefDes: two pins, both wired, two nets, one end inside the range, one outside."""
        inside, b, out = set(self._scope(pos, a)), self.b, []
        for r in sorted({r for n in inside for r in b.parts_on(n)}, key=sort_key):
            nn = b.two_nets(r)
            if nn and g9_prefix(r) in px and (nn[0] in inside) != (nn[1] in inside):
                out.append((r, nn[1] if nn[0] in inside else nn[0]))
        return out

    def _end_ok(self, f: str, end: str) -> bool:
        return end == "any" or (self.b.is_gnd(f) if end == "gnd" else self.b.is_power(f) and not self.b.is_gnd(f))

    def _count(self, a, pos, px, read, unit):
        net = self._wired(pos)
        self._boundary(net)
        want = ON if a.get("state", "built") == "built" else OFF
        rng = a.get("value")
        lo = hi = 0
        for r, f in self._g6(pos, a, px):
            if not self._end_ok(f, a.get("end", "any")):
                continue
            c, v = self.b.cls(r), read(r)
            if rng is not None and v is not None and not limits.holds("between", v, rng["q"], unit):
                continue
            if c == want and (rng is None or v is not None):
                lo += 1
                hi += 1
            elif c == want or c == UNK:
                hi += 1
        return lo, hi

    def _cap_count(self, a, pos):
        return self._count(a, pos, CAP_PX, self.b.farad, "F")

    def _res_count(self, a, pos):
        return self._count(a, pos, RES_PX, self.b.ohm, "ohm")

    def _total(self, a, pos, px, read, end):
        """The parts of the wanted class with their values, sorted; J08 before J09 (the lower code)."""
        net = self._wired(pos)
        self._boundary(net)
        want = ON if a.get("state", "built") == "built" else OFF
        cand = [r for r, f in self._g6(pos, a, px) if self._end_ok(f, end)]
        use = [(r, read(r)) for r in cand if self.b.cls(r) == want]
        for r, v in use:
            if v is None:
                raise Unknown("J08", f"{r} 的值「{self.b.d.value(r)}」讀不懂")
        unk = [r for r in cand if self.b.cls(r) == UNK]
        if unk:
            raise Unknown("J09", f"候選裡的 {_list(unk)} 上下件不明或標示矛盾{self.b.hint(unk)}")
        return use

    def _cap_total(self, a, pos):
        total = 0.0
        for _r, v in self._total(a, pos, CAP_PX, self.b.farad, "gnd"):
            total += v
        return total

    @staticmethod
    def _parallel(vals) -> float:
        s = 0.0
        for v in vals:
            s += 1 / max(v, 1e-3)
        return 1 / s

    def _res_total(self, a, pos):
        use = self._total(a, pos, RES_PX, self.b.ohm, a.get("end", "any"))
        if not use:
            raise Unknown("J10", "沒有符合條件的電阻可以算並聯值")
        return self._parallel(v for _r, v in use)

    def _rc_time(self, a, pos):
        net = self._wired(pos)
        self._boundary(net)
        b = self.b
        pulls = b.pulls(self._scope(pos, a))
        on = sorted({r for r, _k, _f in pulls if b.cls(r) == ON}, key=sort_key)
        for r in on:
            if b.ohm(r) is None:
                raise Unknown("J08", f"{r} 的值「{b.d.value(r)}」讀不懂")
        unk = {r for r, _k, _f in pulls if b.cls(r) == UNK}
        if unk:
            raise Unknown("J09", f"量測範圍內有上下件不明或矛盾的上拉或下拉（{_list(unk)}）{b.hint(unk)}")
        if b.is_power(net):
            raise Unknown("J11", "位置是電源或地，不算時間常數")
        inner, c = None, None
        try:
            c = self._cap_total({k: v for k, v in a.items() if k in ("across", "state")}, pos)
        except Unknown as e:
            inner = e
        if c == 0:
            raise Unknown("J12", "對地電容是 0")
        if not on:
            raise Unknown("J13", "範圍內沒有確認上件的上拉或下拉")
        if inner is not None:
            raise Unknown("J19", f"它用到的{D.MEASURE_ZH['cap.total']}判不出來：{inner.sentence()}", inner)
        return c * self._parallel(b.ohm(r) for r in on)

    # ---- pin.* (section 5) ---------------------------------------------------------------------------------------------------
    def _pin_name(self, a, pos):
        name = self.b.pin_name(pos.part, pos.pin)
        if name is None:
            raise Unknown("J14", f"{pos.part} 這支腳的腳名不明")
        return name

    def around(self, pos: Pos) -> dict:
        """The six classes of section 5 for the node of the pin, the pin's own part left out."""
        b = self.b
        node = b.node(pos.net)
        inside = node.set
        pulls = [x for x in b.pulls(node.nets) if x[0] != pos.part]
        pull_refs = {r for r, _k, _f in pulls}
        out = {"up": [], "down": [], "unk_pull": set(), "bridge": set(), "unk_other": set(), "other": set()}
        for r, k, f in pulls:
            c = b.cls(r)
            if c == ON:
                out[k].append((r, f))
            elif c == UNK:
                out["unk_pull"].add(r)
        for r in {r for n in node.nets for r in b.parts_on(n)}:
            if r == pos.part or r in pull_refs:
                continue
            c, nn = b.cls(r), b.two_nets(r)
            if nn and not b.is_power(nn[0]) and not b.is_power(nn[1]) and b.series_kind(r):
                continue                                # series part: joins the node or not, never an "other part"
            if b.is_test_point(r):
                continue
            nets = [b.net_of(r, p) for p in b.pins(r)]
            if is_nettie(b.d, r, b.cfg):
                if not (nn and ((nn[0] in inside) != (nn[1] in inside)) and b.is_power(nn[1] if nn[0] in inside else nn[0])):
                    continue
            elif g9_prefix(r) in CAP_PX and len(b.pins(r)) == 2:
                if not [n for n in nets if n is not None and n not in inside and not b.is_power(n)]:
                    continue
                if c != OFF:
                    out["bridge"].add(r)
                continue
            if c == UNK:
                out["unk_other"].add(r)
            elif c == ON:
                out["other"].add(r)
        return out

    def _pin_source(self, a, pos):
        net = self._wired(pos)
        b = self.b
        if b.is_gnd(net):
            raise Unknown("J15", "這支腳直接接地，沒有拉高它的電源")
        if b.is_power(net):
            return net
        self._boundary(net)
        x = self.around(pos)
        if x["unk_pull"]:
            raise Unknown("J09", f"有不明的上拉或下拉（{_list(x['unk_pull'])}）{b.hint(x['unk_pull'])}")
        rails = sorted({f for _r, f in x["up"]}, key=sort_key)
        if len(rails) == 1:
            return rails[0]
        if rails:
            raise Unknown("J16", f"上拉接到兩條以上不同的電源（{'、'.join(rails)}）")
        raise Unknown("J17", f"沒有上拉（節點上{'有' if x['other'] else '沒有'}其他零件）")

    def _pin_level(self, a, pos):
        net, b = pos.net, self.b
        if net is None:
            return "FLOAT"
        if b.is_gnd(net):
            return "L"
        if b.is_power(net):
            return "H"
        self._boundary(net)
        x = self.around(pos)
        if x["unk_pull"]:
            raise Unknown("J09", f"有不明的上拉或下拉（{_list(x['unk_pull'])}）{b.hint(x['unk_pull'])}")
        if x["up"] or x["down"]:
            return "BOTH" if x["up"] and x["down"] else "H" if x["up"] else "L"
        if x["other"]:
            return "DRIVEN"
        if x["unk_other"]:
            raise Unknown("J25", f"節點上沒有上拉、下拉，其他零件只有上下件不明的（{_list(x['unk_other'])}），分不出這支腳有沒有人驅動{b.hint(x['unk_other'])}")
        if x["bridge"]:
            raise Unknown("J26", f"節點上沒有上拉、下拉與其他零件，只經電容（{_list(x['bridge'])}）接到別的訊號，分不出這支腳有沒有人驅動")
        return "FLOAT"

    # ---- part.* ---------------------------------------------------------------------------------------------------------------
    def _part_value(self, a, pos):
        return self.b.d.value(pos.part)

    def _part_ohm(self, a, pos):
        v = self.b.ohm(pos.part)
        if v is None:
            raise Unknown("J08", f"{pos.part} 的值「{self.b.d.value(pos.part)}」讀不懂")
        return v

    def _part_power(self, a, pos):
        b, r = self.b, pos.part
        ps = b.pins(r)
        nets = [b.net_of(r, p) for p in ps]
        why = ("不是剛好兩支腳" if len(ps) != 2 else "有腳沒接線" if None in nets else "兩支腳在同一條 net" if nets[0] == nets[1]
               else "")
        if why:
            raise Unknown("J18", f"{r} {why}")
        try:
            ohm = self._part_ohm(a, pos)
        except Unknown as e:
            raise Unknown("J19", f"它用到的{D.MEASURE_ZH['part.ohm']}判不出來：{e.sentence()}", e) from None
        if ohm == 0:
            return 0.0
        try:
            v = [self._net_level({}, Pos(part=r, pin=p, net=n)) for p, n in zip(ps, nets, strict=True)]
        except Unknown as e:
            raise Unknown("J19", f"它用到的{D.MEASURE_ZH['net.level']}判不出來：{e.sentence()}", e) from None
        dv = v[0] - v[1]
        return 0.0 if limits.same(dv, 0, "V") else dv ** 2 / ohm        # a pull-up without a load: the solver leaves 4e-16 V, no current

    # ---- fact (spec 3.6, contract F02) ---------------------------------------------------------------------------------------
    def fact_candidates(self, name: str, pos: Pos) -> list[int]:
        """Indexes in facts[] of the candidates BEFORE the BOM check (these go into the object hash)."""
        b, out = self.b, []
        value = b.d.value(pos.part)
        pname = b.pin_name(pos.part, pos.pin) if pos.pin is not None else None
        for i, f in enumerate(self.doc.get("facts") or []):
            if i in self.facts_off or f.get("fact") != name or not Spec(f["part"]).match(value):
                continue
            if pos.pin is None:
                if f.get("pin") is not None:
                    continue
            elif f.get("pin") is not None and (pname is None or not Spec(f["pin"]).match(pname)):
                continue
            out.append(i)
        return out

    @staticmethod
    def bom_fields(item) -> list[str]:
        segs = []
        for text in (getattr(item, "desc", None), getattr(item, "spec", None)):
            if isinstance(text, str):
                cur = ""
                for ch in text:
                    if ch in " \t\n\r\u00a0\u3000/:,;()":
                        if cur:
                            segs.append(cur)
                        cur = ""
                    else:
                        cur += ch
                if cur:
                    segs.append(cur)
        return segs

    def _fact(self, a, pos):
        b, name, facts = self.b, a["name"], self.doc.get("facts") or []
        value = b.d.value(pos.part)
        cand = self.fact_candidates(name, pos)
        if not cand:
            pin = f"，腳 {b.pin_name(pos.part, pos.pin)}" if pos.pin is not None and b.pin_name(pos.part, pos.pin) else ""
            raise Unknown("J20", f"查無事實「{name}」（{pos.part} 的值文字「{value}」{pin}）。該怎麼處理見這條規則的說明")
        item = b.d.bom.get(pos.part) if b.d.bom is not None else None
        if item is not None:
            segs = self.bom_fields(item)
            keep = [i for i in cand if any(Spec(facts[i]["part"]).match(s) for s in segs)]
            if not keep:
                raise Unknown("J27", f"事實「{name}」照值文字「{value}」對得到，但 {pos.part} 的 BOM 品名與規格欄（「{item.desc or ''}」"
                                     f"「{item.spec or ''}」）對不上這筆事實的料號樣式，不採用（facts[{'、'.join(map(str, cand))}]）。"
                                     "該怎麼處理見這條規則的說明")
            cand = keep
        vals = [facts[i]["value"]["q"] for i in cand]
        if any(v != vals[0] for v in vals):
            raise Unknown("J21", f"事實「{name}」對到 {len(cand)} 筆而且值不同（facts[{'、'.join(map(str, cand))}]）")
        q = vals[0]
        return (float(q[0]), float(q[1])) if isinstance(q, list) else float(q)
