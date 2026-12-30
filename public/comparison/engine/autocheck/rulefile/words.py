"""The words of a result (coordinator 2026-12-24): what the engine found where a condition looks, and what the rule asks for there, the way
a designer says it: "X 上沒有找到 50 到 62 pF、不上件的對地電容，規則要求至少 1 顆".

Words only. Everything is decided before the engine comes here: no sentence goes into a digest, an object hash or the fingerprint of a
row, so a reply stays with its row whatever these words become (spec 5.5), and a sentence that cannot be built costs the sentence, never
the result (BROKEN).

What a sentence may say: what was measured, with every filter the rule wrote (installed or not, the value range, where the far end goes,
which nets were looked at), so that it is never wider than the check: "沒有找到對地電容" is not true of a net whose 56 pF is installed when
the rule asked for one that is not. It never says why a thing is so or what to do about it; the rule's `help` does that.

The Chinese name of every measure is dictionary.MEASURE_ZH. The names of data sheet values (fact) have none in the file and are shown as
the file writes them; the reasons J01 to J27 are the sentences of spec section 7, written in measure.py."""
from __future__ import annotations

import re
from decimal import ROUND_HALF_EVEN, Decimal

from . import dictionary as D
from . import limits
from .glob import Spec, sort_key, upper
from .measure import Measurer, Pos, Unknown

LEAD = {"when": "前提條件", "expect": "規則要求"}
BROKEN = "這一句說明組不出來"
PULLS = "只算兩腳電阻"           # dictionary G10: an RN array that pulls the pin is no pull here, it is another part on the net
KIND_ZH = {"GND": "地", "RAIL": "電源", "SIGNAL": "一般訊號", "NC": "NC（沒接線）"}
LEVEL_ZH = {"H": "拉高（只有上拉，或直接接電源）", "L": "拉低（只有下拉，或直接接地）", "BOTH": "上拉下拉都有", "FLOAT": "懸空",
            "DRIVEN": "由別的零件驅動"}
ENUM_ZH = {"net.kind": KIND_ZH, "pin.level": LEVEL_ZH}
COUNT_ZH = {"ge": "至少", "le": "至多", "eq": "剛好", "between": "剛好", "ne": "不能是"}
APPLIES_ZH = {"sku": "SKU", "board": "板名", "board_type": "板種", "tag": "版本標籤"}
_SI = {9: "G", 6: "M", 3: "k", 0: "", -3: "m", -6: "u", -9: "n", -12: "p"}


# ---- numbers -----------------------------------------------------------------------------------------------------------------------
def _dec(x, digits: int | None = None) -> Decimal:
    """The number as people wrote it (the shortest text that reads back as the same double), or rounded to `digits` significant ones."""
    d = Decimal(repr(float(x)))
    return d if digits is None or d == 0 else d.quantize(Decimal(1).scaleb(d.adjusted() - digits + 1), rounding=ROUND_HALF_EVEN)


def qty(x, u: str, digits: int | None = None) -> str:
    """5.6e-11 F -> "56 pF", 4700 ohm -> "4.7 kΩ", 0.85 V -> "0.85 V". Without `digits` nothing is rounded: a limit of the rule."""
    d, u = _dec(x, digits), "Ω" if u == "ohm" else u
    if d == 0:
        return f"0 {u}"
    e = 0 if u == "V" and d.adjusted() == -1 else max(-12, min(9, d.adjusted() // 3 * 3))
    return f"{format(d.scaleb(-e).normalize(), 'f')} {_SI[e]}{u}"


def span(q, u: str) -> str:
    """[5e-11, 6.2e-11] F -> "50 到 62 pF"; the unit is said twice only when it differs."""
    lo, hi = qty(q[0], u), qty(q[1], u)
    if q[0] == q[1]:
        return lo
    return f"{lo.split(' ')[0] if q[0] == 0 or lo.split(' ')[1] == hi.split(' ')[1] else lo} 到 {hi}"


def _digits(op: str, x: float, v, measured: bool, u: str) -> int:
    """Digits for a measured value: 4, or as many as it takes for the numbers on the page to compare the way the engine found them.
    3.1349 V must not be written as the "3.135 V" it fell short of. measured: the right side is one too and is rounded with it."""
    want = limits.holds(op, x, v, u)
    for n in range(4, 17):
        lim = [_dec(y, n if measured and op != "between" else None) for y in (v if op == "between" else (v,))]
        if limits.holds(op, _dec(x, n), lim if op == "between" else lim[0], u) == want:
            return n
    return 17


def _alike(op: str, one: tuple, other: tuple, u: str, digits: int) -> bool:
    """Two (value, limit) that compare the same way and read the same on the page."""
    return limits.holds(op, *one, u) is limits.holds(op, *other, u) and all(x == y or _dec(x, digits) == _dec(y, digits) for x, y in zip(one, other, strict=True))


# ---- text --------------------------------------------------------------------------------------------------------------------------
def _j(*bits: str) -> str:
    """Pieces of a sentence put together: a space where Chinese meets Latin text or a number, none beside a full-width mark."""
    def han(c):
        return "\u4e00" <= c <= "\u9fff"

    def latin(c):
        return "!" <= c <= "~" or c == "Ω"
    out = ""
    for s in bits:
        if out and s and (han(out[-1]) and latin(s[0]) or latin(out[-1]) and han(s[0])):
            out += " "
        out += s
    return out


def _or(names) -> str:
    return _j(*[x for zh in names for x in ("或", zh)][1:])


def _some(names, most: int, unit: str) -> str:
    names = list(names)
    return "、".join(names[:most]) + (f" 等 {len(names)} {unit}" if len(names) > most else "")


def _quoted(names, most: int = 8) -> str:
    """「A」、「B」; of a long list the first few and how many there are."""
    return "、".join(f"「{x}」" for x in names[:most]) + (f" 等 {len(names)} 個" if len(names) > most else "")


def _notes(said: list[str]) -> str:
    return f"（{'，'.join(said)}）" if said else ""


def pattern(v) -> str:
    """A pattern position: a text, or {"all", "any", "none"}."""
    if isinstance(v, str):
        return f"符合「{v}」"
    said = []
    if "all" in v:
        said.append(("全部符合" if len(v["all"]) > 1 else "符合") + _quoted(v["all"]))
    if "any" in v:
        said.append(f"符合{_quoted(v['any'])}" + ("其中一個" if len(v["any"]) > 1 else ""))
    if "none" in v:
        said.append(f"不符合{_quoted(v['none'])}")
    return "，而且".join(said)


# ---- several conditions -------------------------------------------------------------------------------------------------------------
def one(seg: str, res, say: tuple[str, str]) -> str:
    """One condition: what was found; what is asked for only stands beside something that does not meet it."""
    return _j(f"{say[0]}，{LEAD[seg]}", say[1]) if res is False else say[0]


def any_of(seg: str, res, said: list[tuple]) -> str:
    """The `any` of a segment as one condition. said: [(True | False | None, (found, asked))]. None of several met: every one of them is
    said with what IT asks for, under a sentence that says one would do; otherwise only the members that make the answer."""
    if res is False and len(said) > 1:
        return (f"{LEAD[seg]}以下 {len(said)} 項至少一項成立，但都不成立："
                + "；".join(_j(f"({i}) {found}，這項要求", asked) for i, (_r, (found, asked)) in enumerate(said, 1)))
    return "；".join(one(seg, r, say) for r, say in said if r is res)


def only(got: list, says: list[str], res) -> str:
    return "；".join(s for r, s in zip(got, says, strict=True) if r is res)


def caught(got: list, says: list[str]) -> str:
    """What is not met first; what is met stands apart, so that nobody reads it as part of the catch."""
    out = "；".join(x for x in (only(got, says, False), only(got, says, None)) if x)
    return out + (f"。其他條件符合：{only(got, says, True)}" if True in got else "")


def not_for(values: dict) -> str:
    """`applies` that does not match: what this compare is, by the names the pages use."""
    return "、".join(_j(APPLIES_ZH[k], f"這次是「{v}」") for k, v in values.items())


def not_given(keys: list) -> str:
    return _j("主程式沒有給", "、".join(APPLIES_ZH[k] for k in keys))


# ---- one condition ------------------------------------------------------------------------------------------------------------------
class Words:
    def __init__(self, board, measurer: Measurer):
        self.b, self.m = board, measurer
        self._pulls: dict[Pos, dict] = {}

    # the three the engine calls: a sentence that breaks says so and nothing else happens
    def leaf(self, c: dict, pos: Pos, env: dict, val, v, right: dict | None, u: str = "", of: list | None = None) -> tuple[str, str]:
        """(what was found, what the rule asks for). val / v: the two sides as measured or written; right: the measure v came from.
        of: for a node, [the net these two are of, the two of the net the result hangs on] (engine._of_node). The first one is named when
        the other would show another number on the page, or would have come out otherwise."""
        try:
            m, op = c["m"], c["op"]
            n = _digits(op, val, v, right is not None, u) if isinstance(val, float) else 4
            net = None if of is None or _alike(op, (val, v), of[1], u, n) else of[0]
            return self._found(c, pos, env, val, u, n, net), self._asked(m, op, v, right, pos, env, u, n, net)
        except Exception as e:  # noqa: BLE001
            return self._broken(c, e, val), "的內容請看規則檔"

    def unknown(self, ref: dict, pos: Pos, env: dict, why: str, at: str) -> str:
        """The frame of spec section 7: which measure cannot be told, the reason with its code, the place in the rule."""
        try:
            name = self._name(ref, pos, env, told=False)
        except Exception as e:  # noqa: BLE001
            name = self._broken(ref, e)
        return _j(name, f"判不出來：{why}（規則位置 {at}）")

    def listed(self, ref: dict, pos: Pos, env: dict, shown: str) -> str:
        try:
            return _j("列出", f"{self._name(ref, pos, env)}：{shown}")
        except Exception as e:  # noqa: BLE001
            return f"列出{self._broken(ref, e)}：{shown}"

    @staticmethod
    def _broken(ref: dict, e: Exception, val=None) -> str:
        return (f"{D.MEASURE_ZH.get(ref.get('m'), ref.get('m'))}" + ("" if val is None else f"是 {val}")
                + f"（{BROKEN}，{type(e).__name__}）")

    # ---- where it looks ----------------------------------------------------------------------------------------------------------
    @staticmethod
    def _args(ref: dict, env: dict) -> dict:
        """The parameters of the measure, {"p": name} of `value` replaced as the engine does before it measures."""
        a = {k: v for k, v in (ref.get("a") or {}).items() if not k.startswith("x_")}
        if isinstance(a.get("value"), dict) and "p" in a["value"]:
            a["value"] = {"q": env["params"][a["value"]["p"]]}
        return a

    def _pin(self, p: Pos) -> str:
        """"EN 腳（U5.4）": the pin by its name with part and number, so nobody has to look the number up."""
        name = self.b.pin_name(p.part, p.pin)
        return f"{name} 腳（{p.part}.{p.pin}）" if name else f"{p.part}.{p.pin}（腳名不明）"

    def _net(self, p: Pos, nets=()) -> str:
        """The net, behind the pin that led to it; with the other nets of the node when the measure looked at them too."""
        if p.net is None:
            return self._pin(p)
        rest = sorted((n for n in nets if n != p.net), key=sort_key)
        more = f"（含經串接零件相連的 {_some(rest, 3, '條')}）" if rest else ""
        return (_j(self._pin(p), "接的", p.net) if p.part else p.net) + more

    def _around(self, p: Pos) -> dict:
        if p not in self._pulls:
            self._pulls[p] = self.m.around(p)
        return self._pulls[p]

    # ---- the filters of a count or a total -----------------------------------------------------------------------------------------
    @staticmethod
    def _filters(m: str, a: dict, nets) -> tuple[list[str], str, list[str]]:
        """(["50 到 62 pF", "不上件", "接到電源"], "電容" | "對地電容" | "電阻", ["只算位號字頭 C、PC 的兩腳件"]). The last are for the reader who
        sees a part there that was not counted (dictionary G6): an RN array, an EC and a feed-through capacitor of three pins are not, and with
        the nets of a whole node a part between two of them has no far end."""
        cap = m.startswith("cap.")
        noun, end = "電容" if cap else "電阻", "gnd" if m == "cap.total" else a.get("end", "any")
        said = [span(a["value"]["q"], D.MEASURES[m]["value_unit"])] if "value" in a else []
        said.append("不上件" if a.get("state") == "ni" else "上件")
        notes = [f"只算位號字頭 {'、'.join(D.CAP_PREFIXES if cap else D.RES_PREFIXES)} 的兩腳件"]
        if end == "gnd" and cap:
            noun = "對地電容"
        elif end != "any":
            said.append("接到地" if end == "gnd" else "接到電源")
        elif len(nets) > 1:
            notes.append("串在這幾條 net 中間的不算")
        return said, noun, notes

    @staticmethod
    def _kinds(a: dict, own: str | None) -> tuple[str, str, list[str]]:
        """("位號字頭是 Q 或 PQ", "零件", notes): the parts net.parts counts, by RefDes prefix; the part the rule looks at is not one of them."""
        v, notes = a.get("prefix", D.DEFAULT_PREFIX), [f"不算 {own} 自己"] if own else []
        names = re.sub(r"[{}]", "", v).split(",") if isinstance(v, str) and re.fullmatch(r"\{[A-Za-z,]+\}|[A-Za-z]+", v) else None
        if v == D.DEFAULT_PREFIX:
            return "", "IC 或 connector", ["只算位號字頭 " + "、".join(names), *notes]
        return _j("位號字頭" + ("是" if names else ""), _or(names) if names else pattern(v)), "零件", notes

    # ---- what a measure is called at a place ---------------------------------------------------------------------------------------
    def _name(self, ref: dict, pos: Pos, env: dict, *, right: bool = False, told: bool = True, of: str | None = None) -> str:
        """"VCC 腳（U5.2）接的 P3V3 的電壓": the measure and the place it is taken at. right: as the thing another one is compared with.
        told False: no value follows, so what was not counted does not matter. of: the net of the node whose voltage it is, when that is
        another one than the net the result hangs on."""
        m, a, zh = ref["m"], self._args(ref, env), D.MEASURE_ZH[ref["m"]]
        if m.startswith("part."):
            return _j(pos.part, "的" + zh)
        if m == "fact":
            zh = f"{zh}「{a['name']}」"
        try:
            p = self.m._move(m, a, pos)
        except Unknown:                                       # J01, J02: the pin the rule names is not there, or there are several
            who = f"{pos.part} 的 {a['pin']} 腳"
            return _j(who, f"接的 {zh}" if m == "net.name" else f"接的 net 的{zh}" if m[:4] in ("net.", "cap.", "res.", "rc.t") else f"的{zh}")
        if m == "fact":
            return _j(self._pin(p) if p.pin else p.part, "的" + zh)
        if m == "pin.name":
            return f"{p.part}.{p.pin} 的{zh}"
        if m in ("pin.source", "pin.level"):
            return f"{self._pin(p)}的{zh}"
        if m == "net.name":
            return (_j(self._pin(p), "接的 net") + ("" if right else " 名稱")) if p.part else _j(p.net, f"的 {zh}")
        if m in ("net.kind", "net.volts", "net.level"):
            if m == "net.level" and p.net is not None and self.b.volts(of or p.net) is not None:
                m, zh = "net.volts", D.MEASURE_ZH["net.volts"]              # it has a voltage of its own: nothing was worked out from resistors
            at = f"{of}（經串接零件跟 {p.net} 相連）" if of else self._net(p)
            return _j(at, "的", zh) + ("（只算上件的兩腳件）" if m == "net.level" and told else "")
        nets = self.m._scope(p, a) if p.net is not None else ()
        at = self._net(p, nets)
        if m == "net.parts":
            by, noun, notes = self._kinds(a, p.part)
            return _j(at, "上的", noun, "顆數") + _notes(["上件", *([by] if by else []), *(notes if told else [])])
        if m == "rc.time":
            return _j(at, "的", f"{zh}（{'不上件' if a.get('state') == 'ni' else '上件'}的對地電容 × 上件的上下拉並聯{'，只算兩腳件' if told else ''}）")
        said, noun, notes = self._filters(m, a, nets)
        return _j(at, "的", noun + {"cap.count": "顆數", "res.count": "顆數", "cap.total": "總容值", "res.total": "並聯值"}[m]) + _notes(said + (notes if told else []))

    # ---- what was found ------------------------------------------------------------------------------------------------------------
    def _found(self, ref: dict, pos: Pos, env: dict, val, u: str, digits: int, of: str | None = None) -> str:
        m, a = ref["m"], self._args(ref, env)
        p = self.m._move(m, a, pos)
        if m == "net.name":
            return _j(self._pin(p), "接的 net 是", val) if p.part else f"net 名稱是 {val}"
        if m == "net.kind":
            return f"{self._pin(p)}沒接線（NC）" if val == "NC" else _j(self._net(p), f"是{KIND_ZH[val]}")
        if m == "pin.source":
            if self.b.is_power(p.net):
                return f"{self._pin(p)}直接接在 {val}"
            return f"{self._pin(p)}上拉到 {val}（{_some((r for r, f in sorted(self._around(p)['up']) if f == val), 6, '顆')}）"
        if m == "pin.level":
            return self._pin(p) + self._level(p, val)
        if m in ("net.parts", "cap.count", "res.count"):
            nets = self.m._scope(p, a)
            if m == "net.parts":
                by, noun, notes = self._kinds(a, p.part)
                said = ["上件", *([by] if by else [])]
            else:
                said, noun, notes = self._filters(m, a, nets)
            which = _j("、".join(said), "的", noun)
            at, (lo, hi) = self._net(p, nets), val
            if hi == 0:
                return _j(at, "上沒有找到", which) + _notes(notes)
            if lo != hi:
                notes.append(f"有零件上下件不明{'或值讀不懂' if 'value' in a else ''}，顆數只確定在這個範圍")
            return _j(at, f"上有 {lo} 顆" if lo == hi else f"上有 {lo} 到 {hi} 顆", which) + _notes(notes)
        name = self._name(ref, pos, env, of=of)
        if isinstance(val, str):
            return _j(name, f"是「{val}」" if val else "是空白")
        return _j(name, "是", qty(val, u, digits))

    def _level(self, p: Pos, val: str) -> str:
        if p.net is None:
            return "沒接線"
        if self.b.is_gnd(p.net):
            return f"直接接地（{p.net}）"
        if self.b.is_power(p.net):
            return f"直接接在 {p.net}（電源）"
        if val == "FLOAT":
            return "懸空（沒找到上件的上拉、下拉，也沒有會驅動它的零件）"
        x = self._around(p)
        if val == "DRIVEN":
            other = sorted(x["other"], key=sort_key)
            return f"沒找到上件的上拉、下拉（{PULLS}），接到別的零件（{_some(other, 3, '顆')}），當成由{'它們' if len(other) > 1 else '它'}驅動"
        up, down = (_some((f"{r} 到 {f}" for r, f in sorted(x[k])), 6, "顆") for k in ("up", "down"))
        if val == "BOTH":
            return f"上件的上拉、下拉都有（上拉 {up}；下拉 {down}）"
        return f"只找到上件的上拉（{up}），沒找到上件的下拉（{PULLS}）" if val == "H" else f"只找到上件的下拉（{down}），沒找到上件的上拉（{PULLS}）"

    # ---- what the rule asks for ----------------------------------------------------------------------------------------------------
    @staticmethod
    def asked_count(op: str, v) -> str:
        if op == "between" and v[0] != v[1]:
            return f"{int(v[0])} 到 {int(v[1])} 顆"
        n = int(v[0] if op == "between" else v)
        return "一顆都不能有" if n == 0 and op in ("eq", "le", "between") else f"{COUNT_ZH[op]} {n} 顆"

    def _asked(self, m: str, op: str, v, right: dict | None, pos: Pos, env: dict, u: str, digits: int, of: str | None = None) -> str:
        ret = D.MEASURES[m]["ret"]
        if ret == "count":
            return self.asked_count(op, v)
        if ret in ("qty", "fact"):
            return self._asked_qty(op, v, right, pos, env, u, digits, of)
        pull, no = m == "pin.source", "不能" if op in ("ne", "not_match") else ""      # pin.source: the rail the pin is on, or is pulled up to
        if right is not None:
            said = ENUM_ZH.get(right["m"], {}).get(v) or (v if right["m"] in D.NET_NAME_MEASURES else f"「{v}」")
            whose = self._name(right, pos, env, right=True)
            return _j(no + "接到或上拉到", f"{whose}（{said}）") if pull else _j(no + "跟", whose, f"相同（{said}）")
        if ret == "enum":
            hit = (lambda k: Spec(v).match(k)) if op in ("match", "not_match") else (lambda k: k in {upper(x) for x in ([v] if isinstance(v, str) else v)})
            names = [zh for k, zh in ENUM_ZH[m].items() if hit(k)]
            if names:
                return _j(no + "是", _or(names))
        if op in ("match", "not_match"):
            return f"{no}接到或上拉到名稱符合樣式「{v}」的電源" if pull else f"{no}符合樣式「{v}」"
        many = list(v) if op == "in" else [v]
        return no + ("接到或上拉到" if pull else "是") + _quoted(many) + ("其中一個" if len(many) > 1 else "")

    def _asked_qty(self, op: str, v, right: dict | None, pos: Pos, env: dict, u: str, digits: int, of: str | None = None) -> str:
        whose = "" if right is None else self._name(right, pos, env, right=True, of=of)
        if op == "between":
            if right is not None:
                return _j("在", f"{whose}（{span(v, u)}）的範圍內")
            return f"剛好是 {span(v, u)}" if v[0] == v[1] else f"在 {span(v, u)} 之間"
        # "至多 -1 uA" can be read as "no more than 1 uA either way": a limit below 0 is said as the comparison it is
        word = ("至少" if op == "ge" else "至多") if v >= 0 else ("大於或等於" if op == "ge" else "小於或等於")
        shown = qty(v, u, None if right is None else digits)
        return f"{word} {shown}" if right is None else _j(word + ("是" if v >= 0 else ""), f"{whose}（{shown}）")
