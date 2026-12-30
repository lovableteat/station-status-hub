"""Runs the rules of a loaded rule file on one board: objects (contract 2.1, 2.1a), three-valued conditions (2.2, D03, D14a,
D20, T03), the order of T03a, whole-part results, the one summary sentence per rule, and for every row of result the five
things of spec 5.5 (object hash, state, reason kind of a whole-part result, result digest, result text).

Order of evaluation, fixed so that the digest does not depend on it: every condition of `when` is evaluated; `expect` (or
`list`) only when `when` holds or counts as left out; inside one segment nothing is short-circuited, inside `any` neither. Inside one condition the left side comes first: when it
cannot be told the right side is not measured. An `any` whose members are all skipped (null cells) is not there at all."""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal

from . import dictionary as D
from . import hashes, limits, words
from .board import OFF, UNK, Board, g9_prefix
from .glob import Spec, sort_key, upper
from .loader import Loaded
from .measure import Measurer, PerNet, Pos, Unknown

_NONE = object()
HIT, OK, UNDET, NA, UNCHECKED, LISTED = "抓到", "沒問題", "無法判定", "不適用", "未檢查", "已列出"
W_OFF, W_NOPIN, W_UNK = "不上件", "缺腳", "上下件不明或矛盾"
SKIP = "skip"
NET_NAME = ("net.name", "pin.source")


def round6(x: float) -> float:
    """Spec 5.5: 6 significant digits, decimal arithmetic, half up; 0 stays 0. The decimal taken is the shortest text that
    reads back as the same double (what a person sees), not the binary expansion."""
    if x == 0:
        return 0
    d = Decimal(repr(float(x)))
    q = Decimal(1).scaleb(d.adjusted() - 5)
    y = float(d.quantize(q, rounding=ROUND_HALF_UP))
    return int(y) if y == int(y) and abs(y) < 1e15 else y


def _at_key(at: str):
    seg = {"when": 0, "expect": 1, "list": 2}[at.split("[")[0]]
    nums = [int(x.split("]")[0]) for x in at.split("[")[1:]]
    return (seg, nums[0] if nums else 0, 0 if len(nums) < 2 else 1, nums[1] if len(nums) > 1 else 0)


def digest(items: list) -> list:
    """The result digest in its one order (by `at`): [{"at", "val", "j"}], J19 with "in"."""
    return sorted(items, key=lambda x: _at_key(x["at"]))


def show(v, u: str = "") -> str:
    """A listed number, dictionary section 6: 4 significant digits, half to even on the exact value, base unit."""
    if isinstance(v, tuple):
        return f"{v[0]} count" if v[0] == v[1] else f"{v[0]} 到 {v[1]} count"
    if isinstance(v, str):
        return v
    if v == 0:
        return f"0 {u}".strip()
    d = Decimal(float(v))
    s = d.quantize(Decimal(1).scaleb(d.adjusted() - 3))
    text = f"{s:.3e}" if abs(d.adjusted()) > 5 else format(s, "f")
    return f"{text} {u}".strip()


@dataclass
class Result:
    rule: str
    run: str                    # "main" | "fallback"
    kind: str                   # "pin" | "row" | "part" | "net" | "whole"
    key: tuple                  # identity inside the rule: ("pin", U7, 3) / ("row", U7, "A1") / ("part", U7) / ("net", N) / ("whole", U7)
    state: str
    reason: str = ""            # whole-part results only: W_OFF / W_NOPIN / W_UNK
    sub: str = ""               # W_UNK only: which row of G5 said unknown ("2a" "4" "6" "6a"), or "conservative" (QA 2026-12-23 P2-a)
    digest: list = field(default_factory=list)
    text: str = ""
    hash: str = ""
    nets: tuple = ()            # per node: the other net names of the node
    note: str = ""              # "BOM 未列，依線路圖" ...


@dataclass
class RuleRun:
    rule: str
    run: str
    row: str                    # row of the summary table of 2.1a: "0a" "0b" "1" "2" "3" "4" "5"
    summary: str
    results: list = field(default_factory=list)
    notes: list = field(default_factory=list)
    skipped: int = 0            # must_have_pin false: parts without the pin
    extra_pins: list = field(default_factory=list)      # T06: (RefDes, symbol pin) the table neither lists nor ignores
    objects: int = 0
    checked: int = 0

    def counts(self) -> dict:
        out: dict = {}
        for r in self.results:
            out[r.state] = out.get(r.state, 0) + 1
        return out


class Engine:
    def __init__(self, loaded: Loaded, board: Board, applies: dict | None = None):
        """applies: what the main program knows of this compare: board, board_type, sku, tag; None or absent = not given."""
        self.loaded, self.doc, self.b = loaded, loaded.doc, board
        self.m = Measurer(board, loaded.doc, loaded.facts_off)
        self.w = words.Words(board, self.m)
        self.ctx = applies or {}

    def run(self) -> list[RuleRun]:
        return [self.run_rule(r, which) for r, which in self.loaded.running()]

    # ---- one condition -----------------------------------------------------------------------------------------------------
    def _measure(self, ref: dict, pos: Pos, at: str, env: dict | None = None):
        """(value, None) or (None, Unknown); `at` is only for the sentence. A measure parameter written {"p": name} (D15:
        only `value` of cap.count / res.count may be) is replaced by the rule's parameter before the measure sees it."""
        a = ref.get("a")
        if a and env is not None and any(isinstance(v, dict) and "p" in v for v in a.values()):
            a = {k: {"q": env["params"][v["p"]]} if isinstance(v, dict) and "p" in v else v for k, v in a.items()}
        try:
            return self.m.value(ref["m"], a, pos), None
        except Unknown as e:
            return None, e

    @staticmethod
    def _entry(at, val, e: Unknown | None = None, code: str | None = None, right=_NONE, side: str = "") -> dict:
        """right: the value of the right side when it is a measure too (spec 5.5, "rv"): without it a reference that changed
        (the net of the VCCB pin renamed, the state unchanged) would not show in the digest (review 2026-12-23)."""
        def norm(v):
            return list(v) if isinstance(v, tuple) else round6(v) if isinstance(v, float) else v

        out = {"at": at, "val": None if (e or code) else norm(val), "j": e.code if e else code}
        if e is not None and e.inner is not None:
            out["in"] = e.inner.code
        if right is not _NONE and not (e or code):
            out["rv"] = norm(right)
        if side:        # the RIGHT side could not be measured: without it "EN unknown" and "VCCB unknown" of the same code read the same (QA 2026-12-23 P2-b)
            out["side"] = side
        return out

    def _leaf(self, c: dict, pos: Pos, env: dict, at: str):
        """(True | False | None | SKIP, digest entry or None, (what was found, what the rule asks for))."""
        v, op, m = c["v"], c["op"], c["m"]
        ret = D.MEASURES[m]["ret"] if m != "fact" else "fact"
        right_m = None
        if isinstance(v, dict) and "col" in v:
            v = env["row"][v["col"]]
            if v is None:
                return SKIP, None, None
        elif isinstance(v, dict) and "p" in v:
            v = env["params"][v["p"]]
        elif isinstance(v, dict) and "m" in v:
            right_m = v
        left, e = self._measure(c, pos, at, env)
        if e is not None:
            return None, self._entry(at, None, e), (self.w.unknown(c, pos, env, e.sentence(), f"{at}.L"), "")
        if right_m is not None:
            v, e = self._measure(right_m, pos, at, env)
            if e is not None:
                return None, self._entry(at, None, e, side="R"), (self.w.unknown(right_m, pos, env, e.sentence(), f"{at}.R"), "")
        elif isinstance(v, dict):
            v = v["q"]
        u = D.MEASURES[m].get("u", "") if m != "fact" else (self.doc.get("fact_types") or {}).get(c["a"]["name"], {}).get("u", "")
        ok = of = None
        if isinstance(left, PerNet) or isinstance(v, PerNet):
            ok, left, v, *of = self._of_node(op, left, v, u, pos.net, not at.startswith("when"))
        rv = v if right_m is not None else _NONE
        if isinstance(left, tuple) and ret == "count":
            lo, hi = left
            res = self._count(op, lo, hi, v)
            if res is None:
                txt = f"顆數在 {lo} 到 {hi} 之間，「{self.w.asked_count(op, v)}」判不出來。[J22]"
                return None, self._entry(at, None, code="J22"), (self.w.unknown(c, pos, env, txt, f"{at}.L"), "")
            return res, self._entry(at, left, right=rv), self.w.leaf(c, pos, env, left, v, right_m)
        if isinstance(left, str):
            exact = right_m is not None and m in NET_NAME and right_m["m"] in NET_NAME and op in ("eq", "ne")
            norm = (lambda s: s) if exact else upper
            if op in ("eq", "ne"):
                res = (norm(left) == norm(v)) == (op == "eq")
            elif op == "in":
                res = upper(left) in {upper(x) for x in v}
            else:
                res = Spec(v).match(left) == (op == "match")
            return res, self._entry(at, left, right=rv), self.w.leaf(c, pos, env, left, v, right_m)
        ok = limits.holds(op, left, v, u) if ok is None else ok
        return ok, self._entry(at, float(left), right=rv), self.w.leaf(c, pos, env, float(left), v, right_m, u, of)

    @staticmethod
    def _of_node(op, left, v, u: str, here: str, every: bool) -> tuple:
        """A node whose nets count as one point: (does it hold, left side, right side, net) by the net that decides (limits.pick), and
        (left side, right side) of `here`, the net the result hangs on."""
        nets = list(left if isinstance(left, PerNet) else v)
        pairs = [tuple(side[n] if isinstance(side, PerNet) else side for side in (left, v)) for n in nets]
        ok, k = limits.pick(op, pairs, u, every)
        return ok, *pairs[k], nets[k], pairs[nets.index(here)]

    @staticmethod
    def _count(op, lo, hi, v):
        """D14a."""
        def ge(x):
            return True if lo >= x else False if hi < x else None

        def le(x):
            return True if hi <= x else False if lo > x else None

        if op == "ge":
            return ge(v)
        if op == "le":
            return le(v)
        if op in ("eq", "ne"):
            eq = True if lo == hi == v else False if (v < lo or v > hi) else None
            return eq if op == "eq" or eq is None else not eq
        a, b = ge(v[0]), le(v[1])
        return True if a and b else False if (a is False or b is False) else None

    def _segment(self, conds: list, pos: Pos, env: dict, seg: str):
        """(list of True / False / None of the conditions not skipped, digest entries, one sentence for each of that list)."""
        got, items, says = [], [], []
        for i, c in enumerate(conds):
            if "any" in c:
                sub, said = [], []
                for k, s in enumerate(c["any"]):
                    r, it, say = self._leaf(s, pos, env, f"{seg}[{i}].any[{k}]")
                    if r is SKIP:
                        continue
                    sub.append(r)
                    items.append(it)
                    said.append((r, say))
                if sub:
                    got.append(True if True in sub else None if None in sub else False)
                    says.append(words.any_of(seg, got[-1], said))
                continue
            r, it, say = self._leaf(c, pos, env, f"{seg}[{i}]")
            if r is SKIP:
                continue
            got.append(r)
            items.append(it)
            says.append(words.one(seg, r, say))
        return got, items, says

    def judge(self, j: dict, pos: Pos, env: dict):
        """T03a rows 3 to 8 (and `list`) for one object: (state, digest, text)."""
        got, items, says = self._segment(j.get("when") or [], pos, env, "when")
        if False in got:
            return NA, digest(items), "前提不成立：" + words.only(got, says, False)
        if None in got:
            return UNDET, digest(items), words.only(got, says, None)
        if "list" in j:
            ref = j["list"]
            val, e = self._measure(ref, pos, "list", env)
            val, code = val[pos.net] if isinstance(val, PerNet) else val, None
            if e is None and isinstance(val, tuple) and val[0] != val[1]:
                code = "J23"
                txt = self.w.unknown(ref, pos, env, f"顆數在 {val[0]} 到 {val[1]} 之間，列不出單一數值。[J23]", "list")
            elif e is not None:
                txt = self.w.unknown(ref, pos, env, e.sentence(), "list")
            items.append(self._entry("list", val, e, code))
            if e is not None or code:
                return UNDET, digest(items), txt
            u = D.MEASURES[ref["m"]].get("u", "") if ref["m"] != "fact" else self.doc["fact_types"][ref["a"]["name"]]["u"]
            return LISTED, digest(items), self.w.listed(ref, pos, env, show(val, u))
        got, it2, say2 = self._segment(j["expect"], pos, env, "expect")
        items += it2
        if not got:
            return UNCHECKED, digest(items), "表在這一列沒有給可以比的值"
        if False in got:
            return HIT, digest(items), words.caught(got, say2)
        if None in got:
            return UNDET, digest(items), words.only(got, say2, None)
        return OK, digest(items), "；".join(say2)

    # ---- one rule -------------------------------------------------------------------------------------------------------------
    def _candidates(self, j: dict, pos: Pos) -> dict:
        out = {}
        leaf = dict(hashes.leaves(j))
        for path, name in hashes.fact_refs(j):
            if path == "list":
                a = j["list"].get("a") or {}
            else:
                c = leaf[path[:-2]]
                a = (c.get("a") if path.endswith(".L") else c["v"].get("a")) or {}
            try:
                p = self.m._move("fact", {k: v for k, v in a.items() if not k.startswith("x_")}, pos)
                out[path] = self.m.fact_candidates(name, p)
            except Unknown:
                out[path] = []
        return out

    def run_rule(self, r: dict, which: str) -> RuleRun:
        j = r if which == "main" else r["fallback"]
        b, t = self.b, j["target"]
        out = RuleRun(r["id"], which, "", "")
        if which == "fallback":
            out.notes.append("用簡化版")
        # 0a / 0b: applies
        ap = {k: v for k, v in (j.get("applies") or {}).items() if not k.startswith("x_")}
        miss = {k: self.ctx[k] for k, v in ap.items() if self.ctx.get(k) is not None and not Spec(v).match(self.ctx[k])}
        if miss:
            out.row, out.summary = "0a", f"不適用：不在這條規則的適用範圍（{words.not_for(miss)}）"
            return out
        lack = [k for k in ap if self.ctx.get(k) is None]
        if lack:
            out.row, out.summary = "0b", f"無法判定：不知道適不適用（{words.not_given(lack)}）"
            return out
        env = {"params": {k: v["q"] for k, v in (j.get("params") or {}).items()}, "row": None}

        def add(kind, key, state, dg=(), text="", reason="", row_key=None, pos=None, nets=(), note="", sub=""):
            whole = kind == "whole"
            h = hashes.object_hash(r, self.doc, which, row_key=row_key, whole_part=whole,
                                   candidates=None if whole or pos is None else self._candidates(j, pos))
            out.results.append(Result(r["id"], which, kind, key, state, reason, sub, list(dg), text, h, tuple(nets), note))

        if t["kind"] == "net":
            spec = Spec(t["net"])
            hit = sorted((n for n in b.nets() if spec.match(n)), key=sort_key)
            if not hit:
                out.row, out.summary = "1", "無法判定：找不到對象（板上沒有符合的零件或 net）"
                return out
            if t.get("per") == "node":
                seen, objs = set(), []
                for n in hit:                           # hit is sorted: the first net of a node is the one the result hangs on
                    node = b.node(n)
                    if id(node) not in seen:
                        seen.add(id(node))
                        objs.append((n, tuple(x for x in node.nets if x != n)))
            else:
                objs = [(n, ()) for n in hit]
            for n, rest in objs:
                pos = Pos(net=n, node=t.get("per") == "node")
                st, dg, tx = self.judge(j, pos, env)
                add("net", ("net", n), st, dg, tx, pos=pos, nets=rest)
        else:
            self._parts(r, j, t, env, out, add)
            if out.row:
                return out
        out.objects = sum(1 for x in out.results if x.kind != "whole" or x.reason == W_UNK)
        out.checked = sum(1 for x in out.results if x.state in (HIT, OK))
        c = "、".join(f"{k} {v} 筆" for k, v in out.counts().items())
        if out.objects == 0:
            if out.row != "2":
                out.row = "3"
                out.summary = ("無法判定：找不到對象（有符合而且沒被略過的零件，但這些零件全部不上件）" if out.skipped
                               else "無法判定：找不到對象（有符合的零件，但全部不上件）")
        elif "expect" in j and out.checked == 0:
            out.row, out.summary = "4", f"沒有任何有效檢查（{c}）"
        else:
            out.row, out.summary = "5", c
        return out

    def _parts(self, r, j, t, env, out: RuleRun, add) -> None:
        b = self.b
        ps = Spec(t["part"]) if "part" in t else None
        px = Spec(t["prefix"]) if "prefix" in t else None
        parts = sorted((x for x in b.d.parts if (ps is None or ps.match(b.d.value(x))) and (px is None or px.match(g9_prefix(x)))),
                       key=sort_key)
        if not parts:
            out.row, out.summary = "1", "無法判定：找不到對象（板上沒有符合的零件或 net）"
            return
        by_pin = t["kind"] == "pin" and "pin" in t
        must = t.get("must_have_pin", True)
        pin_spec = Spec(t["pin"]) if by_pin else None
        table = self.doc["tables"][t["table"]] if "table" in t else None
        on_n = lacking = 0
        for x in parts:
            pins = []
            if by_pin and b.has_def(x):
                pins = [p for p in b.pins(x) if pin_spec.match(b.pin_name(x, p))]
            if by_pin and not must and not pins:
                out.skipped += 1
                continue
            c = b.cls(x)
            if c == OFF:
                add("whole", ("whole", x), NA, text=f"{x} 不上件", reason=W_OFF)
                continue
            if c == UNK:
                why = "（契約與主程式上件狀態的答案不同，保守當成不明）" if x in b.conservative else b.hint([x])
                add("whole", ("whole", x), UNDET, text=f"{x} 上下件不明或標示矛盾{why}", reason=W_UNK,
                    sub="conservative" if x in b.conservative else b.row(x))
                continue
            on_n += 1
            note = b.note(x)
            if t["kind"] == "part":
                pos = Pos(part=x)
                st, dg, tx = self.judge(j, pos, env)
                add("part", ("part", x), st, dg, tx, pos=pos, note=note)
            elif by_pin:
                if not pins:
                    lacking += 1
                    add("whole", ("whole", x), UNDET, text=f"{x} 沒有要看的腳", reason=W_NOPIN)
                    continue
                for p in pins:
                    pos = Pos(part=x, pin=p, net=b.net_of(x, p))
                    st, dg, tx = self.judge(j, pos, env)
                    add("pin", ("pin", x, p), st, dg, tx, pos=pos, note=note)
            else:
                pm, key = table.get("pin_map") or {}, table["key"]
                have, used = set(b.pins(x)), set()
                for row in table["rows"]:
                    sym = pm.get(row[key], row[key])
                    used.add(sym)
                    if sym not in have:
                        add("row", ("row", x, row[key]), UNDET, text=f"表有腳號 {row[key]} 這一列，{x} 的符號沒有這個腳號",
                            row_key=row[key], pos=Pos(part=x), note=note)
                        continue
                    pos = Pos(part=x, pin=sym, net=b.net_of(x, sym))
                    st, dg, tx = self.judge(j, pos, {**env, "row": row})
                    add("row", ("row", x, row[key]), st, dg, tx, row_key=row[key], pos=pos, note=note)
                ign = set(table.get("ignore") or [])
                out.extra_pins += [(x, p) for p in b.pins(x) if p not in used and p not in ign]
        if by_pin and not must and out.skipped:
            out.notes.append(f"沒有這支腳而略過 {out.skipped} 顆")
        if by_pin and must and on_n and lacking == on_n:
            if not any(x.reason == W_UNK for x in out.results):
                out.row, out.summary = "2", "無法判定：找不到對象（有零件，但找不到要看的腳）"
            else:
                out.notes.append(f"確認上件 {on_n} 顆全部沒有這支腳")
        if by_pin and not must and out.skipped == len(parts):
            out.row, out.summary = "2", "無法判定：找不到對象（有零件，但找不到要看的腳）"
