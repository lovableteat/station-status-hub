"""Loading and validating a rule file: spec v0.13 section 1.1, the five steps of contract 1.1.

    load(data, env) -> Loaded            raises parse.LoadError (one error, the first by the order of spec 1.1) on "written wrong"

Step 1  parse.py (size, UTF-8, JSON, duplicate keys, depth, numbers), then root / sha256 / format, then the outer keys.
Step 2  every rule has an id and a legal severity, every tune / exception an id; ids and tune keys are not repeated.
Step 3  what is too new, item by item (the known-key table of spec 1.2; values of the listed enumerations; units).
Step 4  what refers to something too new (and F03: a fact name that has a fact with `cond`).
Step 5  every item that is not marked is checked for "written wrong" and its signed.hash; the shared fields of every rule
        (id, rev, severity, replaces) are checked whatever its marks.

The JSON Schema of the spec is not run here: every coded error is checked by program, in the order the spec fixes (spec 1,
"總則"). What the engine cannot know by itself comes in through Env: the built-in rules (for replaces / exceptions) and the
built-in lists that may be tuned. Batch 2 fills Env from the main program; an empty Env treats every old rule id as unknown."""
from __future__ import annotations

import datetime
import re
from dataclasses import dataclass, field

from . import ENGINE_VERSION, hashes
from . import dictionary as D
from .glob import PatternError, compile as compile_pattern, upper as _up
from .parse import LoadError, as_int, parse_bytes

SEVERITIES = ("ERROR", "WARN", "INFO")
OUTER_KEYS = ("format", "version", "min_engine", "changelog", "rules", "tables", "fact_types", "facts", "tune", "exceptions", "sha256")
RULE_KEYS = ("id", "rev", "severity", "replaces", "name", "help", "group", "source", "signed", "target", "applies", "params", "when",
             "expect", "list", "fallback")
RESERVED = ("with", "needs_data", "agg", "variants")
FALLBACK_KEYS = ("target", "applies", "params", "when", "expect", "list", "signed")
FALLBACK_FORBIDDEN = ("id", "rev", "name", "help", "severity", "group", "source", "replaces", "fallback")
SIGNED_KEYS = ("proposed_by", "approved_by", "date", "hash")
TARGET_KEYS = ("kind", "part", "prefix", "pin", "net", "table", "per", "must_have_pin")
TARGET_RESERVED = ("pin_no", "pin_role")
APPLIES_KEYS = ("board", "board_type", "sku", "tag")
PATTERN_KEYS = ("all", "any", "none")
TABLE_KEYS = ("source", "key", "cols", "pin_map", "ignore", "rows", "signed")
FACT_KEYS = ("part", "pin", "fact", "value", "cond", "source", "signed")
TUNE_KEYS = ("id", "key", "add", "remove", "base", "reason", "signed")
EXC_KEYS = ("id", "rule", "rule_rev", "part", "pin", "pin_no", "package", "reason", "signed")

_HEX64 = re.compile(r"[0-9a-f]{64}\Z")
_NAME = re.compile(r"[A-Za-z0-9_.]{1,40}\Z")
_ID = re.compile(r"[A-Za-z0-9_.]{1,64}\Z")
_RULE_ID = re.compile(r"USR_[A-Za-z0-9_.]{1,60}\Z")
_VERSION = re.compile(r"([0-9]{4})\.([0-9]{2})\.([0-9]{2})(-([2-9]|[1-9][0-9]))?\Z")
_DATE = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})\Z")
_TYPE_ZH = {dict: "物件", list: "陣列", str: "文字", bool: "布林", int: "數字", float: "數字", type(None): "null"}


@dataclass
class Env:
    """What this engine knows besides the file. builtin_rules: id -> {"rev": int, "severity": str, "protected": bool}.
    tune_builtin: setting key on the whitelist -> the list built into the program (not the user's settings file, spec 4)."""
    engine_version: int = ENGINE_VERSION
    builtin_rules: dict = field(default_factory=dict)
    tune_builtin: dict = field(default_factory=dict)


@dataclass
class TooNew:
    item: str           # position of the item, as in messages: rules[USR_X], rules[USR_X].fallback, tables[名], facts[3], ...
    code: str
    what: str           # 用到什麼
    applied: bool = False   # tune / exception: the sentence says 沒有套用

    def message(self, engine_version: int) -> str:
        return "%s %s：需要較新的引擎（目前 v%d），因為用到 %s。[%s]" % (self.item, "沒有套用" if self.applied else "沒有執行", engine_version, self.what, self.code)


@dataclass
class Loaded:
    doc: dict
    env: Env
    too_new: list = field(default_factory=list)          # every TooNew, in the order found
    notes: list = field(default_factory=list)            # (code I01..I03, rule id, sentence)
    plan: dict = field(default_factory=dict)             # rule id -> "main" | "fallback" | None (the rule does not run)
    tables_off: set = field(default_factory=set)         # names of tables that are too new
    facts_off: set = field(default_factory=set)          # indexes of facts that are too new
    fact_types_off: set = field(default_factory=set)
    tune_off: set = field(default_factory=set)           # ids of tune entries not applied
    exceptions_off: set = field(default_factory=set)
    data_zones: list = field(default_factory=list)       # outer keys this engine does not know (N09)

    def rule(self, rule_id: str) -> dict:
        return next(r for r in self.doc["rules"] if r["id"] == rule_id)

    def running(self) -> list:
        """(rule, "main" | "fallback") of every rule that runs, in file order."""
        return [(r, self.plan[r["id"]]) for r in self.doc["rules"] if self.plan.get(r["id"])]


def _t(v) -> str:
    return _TYPE_ZH.get(type(v), type(v).__name__)


def _show(v) -> str:
    s = v if isinstance(v, str) else str(v)
    return s if len(s) <= 60 else s[:60] + "…"


def _is_num(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _real(o: dict) -> list:
    """The keys that count (spec 1.1: item counts leave out the x_ explanation keys)."""
    return [k for k in o if not k.startswith("x_")]


def unit_class(u) -> str:
    """known | prefixed | unknown"""
    return "known" if u in D.UNITS else "prefixed" if u in D.PREFIXED_UNITS else "unknown"


class _Bad(Exception):
    """A `too new` finding inside one item (step 3)."""

    def __init__(self, code: str, what: str):
        self.code, self.what = code, what


# ---------------------------------------------------------------------------------------------------------------------------------
# step 3: too new, one item at a time. Each function raises _Bad at the first hit, looking only at values that are present
# and of the right JSON type (spec 1.3).
# ---------------------------------------------------------------------------------------------------------------------------------
def _unknown_keys(o, known, where: str, reserved=()) -> None:
    if not isinstance(o, dict):
        return
    for k in o:
        if k.startswith("x_") or k in known:
            continue
        if k in reserved:
            raise _Bad("N02", "保留欄位「%s」" % k)
        raise _Bad("N01", "不認得的鍵「%s」（位置 %s）" % (_show(k), where))


def _unit_new(u) -> None:
    if isinstance(u, str) and unit_class(u) == "unknown":
        raise _Bad("N05", "不認得的單位「%s」" % _show(u))


def _pattern_new(v, where: str) -> None:
    _unknown_keys(v, PATTERN_KEYS, where)


def _signed_new(o, where: str) -> None:
    if isinstance(o, dict):
        _unknown_keys(o.get("signed"), SIGNED_KEYS, where + ".signed")


def _measure_new(ref: dict, where: str) -> None:
    """A measure reference {m, a} (a leaf's left side, a v, a list)."""
    m = ref.get("m")
    if isinstance(m, str):
        if m in D.NAME_ONLY_MEASURES:
            raise _Bad("N04", "只登記名稱的量測「%s」" % m)
        if m not in D.MEASURES:
            raise _Bad("N04", "不認得的量測「%s」" % _show(m))
    a = ref.get("a")
    if not isinstance(a, dict):
        return
    for k, val in a.items():
        if k.startswith("x_"):
            continue
        if k not in D.CONTRACT_PARAMS:
            raise _Bad("N01", "不認得的鍵「%s」（位置 %s.a）" % (_show(k), where))
        if isinstance(val, dict):                                   # spec 1.2 "量測參數的值是物件"
            own = ("q", "u") if k == "value" else PATTERN_KEYS if k == "prefix" else ()
            _unknown_keys(val, ("p", "col") + own, "%s.a.%s" % (where, k))
            if k == "value":
                _unit_new(val.get("u"))
        elif k in D.PARAM_ENUM and isinstance(val, str) and val not in D.PARAM_ENUM[k]:
            raise _Bad("N03", "不認得的 %s「%s」" % (k, _show(val)))


def _leaf_new(c: dict, where: str) -> None:
    _unknown_keys(c, ("m", "a", "op", "v", "any"), where)           # `any` here is a known, forbidden key (E044, step 5)
    op = c.get("op")
    if isinstance(op, str) and op not in D.OPS:
        raise _Bad("N03", "不認得的 op「%s」" % _show(op))
    _measure_new(c, where)
    v = c.get("v")
    if isinstance(v, dict):
        _unknown_keys(v, ("q", "u", "p", "m", "a", "col"), where + ".v")
        _unit_new(v.get("u"))
        if "m" in v:
            _measure_new(v, where + ".v")
    mdef = D.MEASURES.get(c.get("m")) if isinstance(c.get("m"), str) else None
    if mdef and mdef["ret"] == "enum" and op in ("eq", "ne", "in"):   # D11a
        ok = mdef["values"]
        for x in ([v] if isinstance(v, str) else v if isinstance(v, list) else []):
            if isinstance(x, str) and _up(x) not in ok:
                raise _Bad("N06", "量測「%s」不會回傳「%s」（認得的值：%s）" % (c["m"], _show(x), "、".join(ok)))


def _conds(j: dict):
    """(where suffix, condition) of every condition object of one copy, the `any` wrappers and their children included."""
    for seg in ("when", "expect"):
        if isinstance(j.get(seg), list):
            for i, c in enumerate(j[seg]):
                if isinstance(c, dict):
                    yield "%s[%d]" % (seg, i), c
                    if isinstance(c.get("any"), list):
                        for k, s in enumerate(c["any"]):
                            if isinstance(s, dict):
                                yield "%s[%d].any[%d]" % (seg, i, k), s


def _judge_new(j: dict, where: str) -> None:
    tg = j.get("target")
    if isinstance(tg, dict):
        _unknown_keys(tg, TARGET_KEYS, where + ".target", TARGET_RESERVED)
        for k in ("part", "prefix", "pin", "net"):
            _pattern_new(tg.get(k), "%s.target.%s" % (where, k))
        if isinstance(tg.get("kind"), str) and tg["kind"] not in D.KINDS:
            raise _Bad("N03", "不認得的 kind「%s」" % _show(tg["kind"]))
        if isinstance(tg.get("per"), str) and tg["per"] not in D.PERS:
            raise _Bad("N03", "不認得的 per「%s」" % _show(tg["per"]))
    ap = j.get("applies")
    if isinstance(ap, dict):
        _unknown_keys(ap, APPLIES_KEYS, where + ".applies")
        for k in APPLIES_KEYS:
            _pattern_new(ap.get(k), "%s.applies.%s" % (where, k))
    if isinstance(j.get("params"), dict):
        for name, p in j["params"].items():
            if isinstance(p, dict):
                _unknown_keys(p, ("q", "u", "note"), "%s.params.%s" % (where, _show(name)))
                _unit_new(p.get("u"))
    for sub, c in _conds(j):
        if "any" in c and not any(k in c for k in ("m", "a", "op", "v")):
            _unknown_keys(c, ("any",), "%s.%s" % (where, sub))
        else:
            _leaf_new(c, "%s.%s" % (where, sub))
    if isinstance(j.get("list"), dict):
        _unknown_keys(j["list"], ("m", "a"), where + ".list")
        _measure_new(j["list"], where + ".list")
    _signed_new(j, where)


def _table_new(t: dict, where: str) -> None:
    _unknown_keys(t, TABLE_KEYS, where)
    _signed_new(t, where)
    if isinstance(t.get("cols"), dict):
        for name, c in t["cols"].items():
            if isinstance(c, dict):
                _unknown_keys(c, ("type", "u", "values"), "%s.cols.%s" % (where, _show(name)))
                if isinstance(c.get("type"), str) and c["type"] not in D.COL_TYPES:
                    raise _Bad("N03", "不認得的欄型別「%s」" % _show(c["type"]))
                _unit_new(c.get("u"))


def _fact_new(f: dict, where: str) -> None:
    _unknown_keys(f, FACT_KEYS, where)
    _signed_new(f, where)
    for k in ("part", "pin"):
        _pattern_new(f.get(k), "%s.%s" % (where, k))
    if isinstance(f.get("value"), dict):
        _unknown_keys(f["value"], ("q", "u"), where + ".value")
        _unit_new(f["value"].get("u"))
    if isinstance(f.get("cond"), list):
        for i, c in enumerate(f["cond"]):
            if isinstance(c, dict):
                _unknown_keys(c, ("k", "q", "u"), "%s.cond[%d]" % (where, i))
                _unit_new(c.get("u"))


# ---------------------------------------------------------------------------------------------------------------------------------
# step 5: written wrong. Every check raises LoadError; the order of the checks is the order of the spec.
# ---------------------------------------------------------------------------------------------------------------------------------
def _err(code: str, where: str, reason: str):
    raise LoadError(code, where, reason)


def _need(o: dict, key: str, where: str, typ, type_name: str):
    if key not in o:
        _err("E006", where, "缺必填的鍵「%s」" % key)
    v = o[key]
    if not isinstance(v, typ) or (typ is not bool and isinstance(v, bool)):
        _err("E007", "%s.%s" % (where, key), "「%s」的型別不對：應該是 %s，讀到 %s" % (key, type_name, _t(v)))
    return v


def _text(o: dict, key: str, where: str, most: int, *, required=True, empty_ok=False):
    if key not in o:
        if required:
            _err("E006", where, "缺必填的鍵「%s」" % key)
        return None
    v = o[key]
    if not isinstance(v, str):
        _err("E007", "%s.%s" % (where, key), "「%s」的型別不對：應該是 文字，讀到 %s" % (key, _t(v)))
    if not v and not empty_ok:
        _err("E021", "%s.%s" % (where, key), "「%s」不可以是空的" % key)
    if len(v) > most:
        _err("E008", "%s.%s" % (where, key), "「%s」超過上限或低於下限：%d 字，容許 最多 %d 字" % (key, len(v), most))
    return v


def _date(y: str, m: str, d: str) -> bool:
    try:
        datetime.date(int(y), int(m), int(d))
        return True
    except ValueError:
        return False


def _signed(o: dict, where: str, *, proposer_required: bool) -> dict:
    if "signed" not in o:
        _err("E080", where, "沒有 signed（缺核可紀錄）")
    s = o["signed"]
    if not isinstance(s, dict):
        _err("E007", where + ".signed", "「signed」的型別不對：應該是 物件，讀到 %s" % _t(s))
    w = where + ".signed"
    _text(s, "proposed_by", w, 40, empty_ok=not proposer_required)
    _text(s, "approved_by", w, 40)
    date = _text(s, "date", w, 10)
    m = _DATE.match(date)
    if not m:
        _err("E009", w + ".date", "「date」格式不對：%s，應該像 2026-12-23" % _show(date))
    if not _date(*m.groups()):
        _err("E015", w + ".date", "「date」的日期不存在：%s" % date)
    h = _text(s, "hash", w, 64)
    if not _HEX64.match(h):
        _err("E009", w + ".hash", "「hash」格式不對：%s，應該像 64 個小寫十六進位字元" % _show(h))
    return s


def _hash_ok(o: dict, where: str, computed: str) -> None:
    if o["signed"]["hash"] != computed:
        _err("E081", where + ".signed.hash", "signed.hash 不符（檔內 %s，算出 %s）：內容跟核可時的不一樣" % (o["signed"]["hash"][:8], computed[:8]))


def _pattern_str(s, where: str, key: str, *, exception=False) -> None:
    if not isinstance(s, str):
        _err("E007", where, "「%s」的型別不對：應該是 文字，讀到 %s" % (key, _t(s)))
    if not s:
        _err("E021", where, "「%s」不可以是空的" % key)
    if len(s) > 200:
        _err("E008", where, "「%s」超過上限或低於下限：%d 字，容許 最多 200 字" % (key, len(s)))
    try:
        p = compile_pattern(s)
    except PatternError as e:
        if e.too_many:
            _err("E034", where, "樣式展開超過 256 支：%s" % _show(s))
        _err("E033", where, "樣式不合文法：%s（%s）" % (_show(s), e.why))
    if exception and (p.only_star or p.min_fixed < 3):
        _err("E071", where, "例外的料號樣式不合限制：%s（不可只有 *、每一支至少 3 個固定英數字、要有 all 或 any）" % _show(s))


def _pattern(v, where: str, key: str, *, exception=False) -> None:
    """A pattern position: a string or {"all","any","none"} (D06, D07a)."""
    if isinstance(v, str):
        return _pattern_str(v, where, key, exception=exception)
    if not isinstance(v, dict):
        _err("E007", where, "「%s」的型別不對：應該是 文字或樣式物件，讀到 %s" % (key, _t(v)))
    if not any(k in v for k in PATTERN_KEYS):
        _err("E021", where, "「%s」不可以是空的" % key)
    if exception and "all" not in v and "any" not in v:
        _err("E071", where, "例外的料號樣式不合限制：只寫 none（不可只有 *、每一支至少 3 個固定英數字、要有 all 或 any）")
    for k in PATTERN_KEYS:
        if k not in v:
            continue
        w = "%s.%s" % (where, k)
        if not isinstance(v[k], list):
            _err("E007", w, "「%s」的型別不對：應該是 陣列，讀到 %s" % (k, _t(v[k])))
        if not v[k]:
            _err("E021", w, "「%s」不可以是空的" % k)
        if len(v[k]) > 16:
            _err("E008", w, "「%s」超過上限或低於下限：%d 支，容許 1 到 16 支" % (k, len(v[k])))
        for i, s in enumerate(v[k]):
            _pattern_str(s, "%s[%d]" % (w, i), k, exception=exception and k != "none")


def _name(s, where: str, what: str = "名稱") -> None:
    """A user-given name (D18): parameter, table, column, fact name."""
    if not isinstance(s, str):
        _err("E007", where, "「%s」的型別不對：應該是 文字，讀到 %s" % (what, _t(s)))
    if s.startswith("x_") or not _NAME.match(s):
        _err("E014", where, "名稱「%s」不合規定（只能英數字、底線、點，最多 40 字；不可 x_ 開頭）" % _show(s))


def _unit(u, where: str, want: str | None = None) -> None:
    if not isinstance(u, str):
        _err("E007", where, "「u」的型別不對：應該是 文字，讀到 %s" % _t(u))
    if not u:
        _err("E021", where, "「u」不可以是空的")
    if unit_class(u) == "prefixed":
        _err("E028", where, "單位不可加詞頭：%s，請換成基本單位" % u)
    if want is not None and u != want:
        _err("E027", where, "單位不合：這裡要 %s，寫的是 %s" % (want, _show(u)))


def _quantity(o: dict, where: str, *, want_unit: str | None = None, shape: str | None = None) -> tuple:
    """{q, u}: returns (shape "single" | "range", unit). shape asks for one of the two (E026)."""
    if "q" not in o:
        _err("E006", where, "缺必填的鍵「q」")
    if "u" not in o:
        _err("E006", where, "缺必填的鍵「u」")
    q = o["q"]
    if isinstance(q, list):
        if len(q) != 2 or not all(_is_num(x) for x in q) or q[0] > q[1]:
            _err("E029", where + ".q", "範圍要剛好兩個數而且下限不大於上限：%s" % _show(q))
        got = "range"
    elif _is_num(q):
        got = "single"
    else:
        _err("E007", where + ".q", "「q」的型別不對：應該是 數字或兩個數字的陣列，讀到 %s" % _t(q))
    _unit(o["u"], where + ".u", want_unit)
    if o["u"] == "count":
        for x in (q if isinstance(q, list) else [q]):
            if as_int(x) is None or x < 0:
                _err("E030", where + ".q", "count 只收非負整數：%s" % _show(x))
    if shape and shape != got:
        _err("E026", where, "右邊的寫法不對：要 %s" % ("範圍" if shape == "range" else "單一值"))
    return got, o["u"]


class _Judge:
    """One copy (the rule itself or its fallback) being checked: its params, target kind and table."""

    def __init__(self, j: dict, where: str, doc: dict, loaded: Loaded):
        self.j, self.where, self.doc, self.loaded = j, where, doc, loaded
        self.kind = None
        self.table = None           # the table object of target.table, when it is there and well formed enough to read
        self.params: dict = {}

    def check(self) -> None:
        j, w = self.j, self.where
        self.target()
        if "applies" in j:
            ap = j["applies"]
            if not isinstance(ap, dict):
                _err("E007", w + ".applies", "「applies」的型別不對：應該是 物件，讀到 %s" % _t(ap))
            if not _real(ap):
                _err("E021", w + ".applies", "「applies」不可以是空的")
            for k in APPLIES_KEYS:
                if k in ap:
                    _pattern(ap[k], "%s.applies.%s" % (w, k), k)
        if "params" in j:
            ps = j["params"]
            if not isinstance(ps, dict):
                _err("E007", w + ".params", "「params」的型別不對：應該是 物件，讀到 %s" % _t(ps))
            if len(ps) > 16:
                _err("E008", w + ".params", "「params」超過上限或低於下限：%d 項，容許 最多 16 項" % len(ps))
            for name, p in ps.items():
                pw = "%s.params.%s" % (w, _show(name))
                _name(name, pw, "參數名")
                if not isinstance(p, dict):
                    _err("E007", pw, "「%s」的型別不對：應該是 物件，讀到 %s" % (name, _t(p)))
                _quantity(p, pw)
                _text(p, "note", pw, 200, required=False, empty_ok=True)
            self.params = ps
        for seg in ("when", "expect"):
            if seg in j:
                self.segment(seg)
        if ("expect" in j) == ("list" in j):
            _err("E020", w, "expect 與 list 要剛好寫一個")
        if "list" in j:
            ref = j["list"]
            if not isinstance(ref, dict):
                _err("E007", w + ".list", "「list」的型別不對：應該是 物件，讀到 %s" % _t(ref))
            typ, _u = self.measure(ref, w + ".list")
            if typ not in ("qty", "count"):
                _err("E041", w + ".list", "list 只收回傳單一數值或顆數的量測")

    # -- target (2.1) --------------------------------------------------------------------------------------------------------------
    def target(self) -> None:
        j, w = self.j, self.where + ".target"
        tg = _need(j, "target", self.where, dict, "物件")
        kind = _need(tg, "kind", w, str, "文字")
        self.kind = kind
        allowed = {"pin": ("part", "prefix", "pin", "table", "must_have_pin"), "part": ("part", "prefix"), "net": ("net", "per")}[kind]
        for k in TARGET_KEYS[1:]:
            if k in tg and k not in allowed:
                _err("E035", "%s.%s" % (w, k), "target 的「%s」不能用在 kind:%s" % (k, kind))
        if kind in ("pin", "part") and "part" not in tg and "prefix" not in tg:
            _err("E036" if kind == "pin" else "E045", w, "kind:pin 要寫 part 或 prefix 至少一個，而且 pin 與 table 剛好寫一個" if kind == "pin"
                 else "kind:part 要寫 part 或 prefix 至少一個；kind:net 要寫 net")
        if kind == "pin" and ("pin" in tg) == ("table" in tg):
            _err("E036", w, "kind:pin 要寫 part 或 prefix 至少一個，而且 pin 與 table 剛好寫一個")
        if kind == "net" and "net" not in tg:
            _err("E045", w, "kind:part 要寫 part 或 prefix 至少一個；kind:net 要寫 net")
        for k in ("part", "prefix", "pin", "net"):
            if k in tg:
                _pattern(tg[k], "%s.%s" % (w, k), k)
        if "table" in tg:
            name = tg["table"]
            if isinstance(name, str) and name.startswith("x_"):
                _err("E032", w + ".table", "不可引用 x_ 開頭的表「%s」" % _show(name))
            _name(name, w + ".table", "table")
            tables = self.doc.get("tables") or {}
            if name not in tables:
                _err("E031", w + ".table", "引用了不存在的 表「%s」" % name)
            self.table = tables[name]
            if "must_have_pin" in tg:
                _err("E037", w + ".must_have_pin", "用 table 時不可寫 must_have_pin")
        if "per" in tg and not isinstance(tg["per"], str):
            _err("E007", w + ".per", "「per」的型別不對：應該是 文字，讀到 %s" % _t(tg["per"]))
        if "must_have_pin" in tg and not isinstance(tg["must_have_pin"], bool):
            _err("E007", w + ".must_have_pin", "「must_have_pin」的型別不對：應該是 布林，讀到 %s" % _t(tg["must_have_pin"]))

    # -- when / expect (2.2, D01, D02) ---------------------------------------------------------------------------------------------
    def segment(self, seg: str) -> None:
        w = "%s.%s" % (self.where, seg)
        arr = self.j[seg]
        if not isinstance(arr, list):
            _err("E007", w, "「%s」的型別不對：應該是 陣列，讀到 %s" % (seg, _t(arr)))
        if seg == "expect" and not arr:
            _err("E021", w, "「expect」不可以是空的")
        if len(arr) > 4 or sum(1 for c in arr if isinstance(c, dict) and "any" in c) > 1:
            _err("E022", w, "條件超過上限：一段最多 4 項、any 最多 1 個且內含 1 到 4 個")
        for i, c in enumerate(arr):
            cw = "%s[%d]" % (w, i)
            if not isinstance(c, dict):
                _err("E007", cw, "條件的型別不對：應該是 物件，讀到 %s" % _t(c))
            if "any" in c:
                if any(k in c for k in ("m", "a", "op", "v")):
                    _err("E044", cw, "any 的條件不可同時寫 m、a、op、v；any 裡面不可再放 any")
                sub = c["any"]
                if not isinstance(sub, list):
                    _err("E007", cw + ".any", "「any」的型別不對：應該是 陣列，讀到 %s" % _t(sub))
                if not sub:
                    _err("E021", cw + ".any", "「any」不可以是空的")
                if len(sub) > 4:
                    _err("E022", cw + ".any", "條件超過上限：一段最多 4 項、any 最多 1 個且內含 1 到 4 個")
                for k, s in enumerate(sub):
                    sw = "%s.any[%d]" % (cw, k)
                    if not isinstance(s, dict):
                        _err("E007", sw, "條件的型別不對：應該是 物件，讀到 %s" % _t(s))
                    if "any" in s:
                        _err("E044", sw, "any 的條件不可同時寫 m、a、op、v；any 裡面不可再放 any")
                    self.leaf(s, sw)
            else:
                self.leaf(c, cw)

    # -- a measure reference: returns (type, unit). type: text | enum | qty | count | range (a range fact) -----------------------------
    def measure(self, ref: dict, where: str) -> tuple:
        m = _need(ref, "m", where, str, "文字")
        mdef = D.MEASURES[m]
        a = ref.get("a", {})
        if not isinstance(a, dict):
            _err("E007", where + ".a", "「a」的型別不對：應該是 物件，讀到 %s" % _t(a))
        if len(_real(a)) > 8:
            _err("E008", where + ".a", "「a」超過上限或低於下限：%d 項，容許 最多 8 項" % len(_real(a)))
        for k, val in a.items():
            if k.startswith("x_"):
                continue
            aw = "%s.a.%s" % (where, k)
            if isinstance(val, dict):                                # E032 first, then E040, then E024 (spec 1.1, point 3)
                for rk in ("p", "col"):
                    if isinstance(val.get(rk), str) and val[rk].startswith("x_"):
                        _err("E032", aw, "不可引用 x_ 開頭的%s「%s」" % ("參數" if rk == "p" else "欄", _show(val[rk])))
                if "col" in val and (m, k) not in D.COL_ALLOWED:
                    _err("E040", aw, "量測「%s」的參數「%s」不可寫 col" % (m, k))
                if "p" in val and (m, k) not in D.P_ALLOWED:
                    _err("E040", aw, "量測「%s」的參數「%s」不可寫 p" % (m, k))
            if k != "pin" and k not in mdef["params"]:
                _err("E040", aw, "量測「%s」不收參數「%s」（契約有這個參數，但不是給這個量測的）" % (m, k))
            if k == "pin":
                if self.kind == "net":
                    _err("E038", aw, "參數 pin 不能用在 kind:net")
                self._plain_text(val, aw, k)
            elif k in D.PARAM_ENUM:
                self._plain_text(val, aw, k)
            elif k == "prefix":
                _pattern(val, aw, k)
            elif k == "name":
                self._plain_text(val, aw, k)
                if val.startswith("x_"):
                    _err("E032", aw, "不可引用 x_ 開頭的事實名「%s」" % _show(val))
                if val not in (self.doc.get("fact_types") or {}):
                    _err("E031", aw, "引用了不存在的 事實名「%s」" % _show(val))
            elif k == "value":
                self._value_param(val, aw, mdef["value_unit"])
        if m == "fact" and "name" not in a:
            _err("E006", where + ".a", "缺必填的鍵「name」")
        have = D.has(self.kind, "pin" in a)
        for n in mdef["needs"]:
            if n not in have:
                _err("E039", where, "量測「%s」不能用在這個對象（%s）" % (m, {"net": "沒有 net", "pin": "沒有腳", "part": "沒有零件", "pin_or_net": "沒有腳"}[n]))
        if mdef["ret"] == "fact":
            ft = self.doc["fact_types"][a["name"]]
            if not isinstance(ft, dict):
                return "qty", None
            return ("range" if ft.get("type") == "range" else "qty"), ft.get("u")
        return mdef["ret"], mdef.get("u")

    def _plain_text(self, val, where: str, key: str) -> None:
        if not isinstance(val, str):
            _err("E007", where, "「%s」的型別不對：應該是 文字，讀到 %s" % (key, _t(val)))
        if not val:
            _err("E021", where, "「%s」不可以是空的" % key)

    def _value_param(self, val, where: str, unit: str) -> None:
        """The `value` parameter of cap.count / res.count: a range {q,u}, or {p} (D15)."""
        if not isinstance(val, dict):
            _err("E007", where, "「value」的型別不對：應該是 物件，讀到 %s" % _t(val))
        if "p" in val and ("q" in val or "u" in val):
            _err("E024", where, "「a.value」的鍵搭配不對：p 不可跟 %s 一起寫" % ("q" if "q" in val else "u"))
        if "p" in val:
            p = self._param(val["p"], where)
            _quantity(p, "%s.params.%s" % (self.where, val["p"]), want_unit=unit)
            if not isinstance(p["q"], list):
                _err("E029", where, "範圍要剛好兩個數而且下限不大於上限：%s" % _show(p["q"]))
            return
        if "q" not in val:
            _err("E046", where, "「a.value」要寫 q 加 u、p 其中一種，現在一種都沒有")
        _quantity(val, where, want_unit=unit)
        if not isinstance(val["q"], list):
            _err("E029", where + ".q", "範圍要剛好兩個數而且下限不大於上限：%s" % _show(val["q"]))

    def _param(self, name, where: str) -> dict:
        if isinstance(name, str) and name.startswith("x_"):
            _err("E032", where, "不可引用 x_ 開頭的參數「%s」" % _show(name))
        _name(name, where + ".p", "p")
        if name not in self.params:
            _err("E031", where, "引用了不存在的 參數「%s」" % name)
        return self.params[name]

    # -- one leaf condition: the type table of D12 / D14 ----------------------------------------------------------------------------
    def leaf(self, c: dict, where: str) -> None:
        for k in ("m", "op", "v"):
            if k not in c:
                _err("E006", where, "缺必填的鍵「%s」" % k)
        lt, lu = self.measure(c, where)
        op, v, m = c["op"], c["v"], c["m"]
        if not isinstance(op, str):
            _err("E007", where + ".op", "「op」的型別不對：應該是 文字，讀到 %s" % _t(op))
        ops = {"text": ("eq", "ne", "in", "match", "not_match"), "enum": ("eq", "ne", "in", "match", "not_match"),
               "qty": ("ge", "le", "between"), "count": ("eq", "ne", "ge", "le", "between"), "range": ()}[lt]
        ret_zh = {"text": "文字", "enum": "列舉", "qty": "物理量", "count": "顆數", "range": "範圍"}[lt]
        if op not in ops:
            _err("E025", where + ".op", "「%s」不能用在回傳 %s 的量測「%s」" % (op, ret_zh, m))
        vw = where + ".v"
        textual = lt in ("text", "enum")
        want_shape = "range" if op == "between" else "single"

        def mismatch(right: str):
            _err("E047", vw, "「%s」左右兩邊型別不相容：左邊「%s」回傳 %s，右邊是 %s" % (op, m, ret_zh, right))

        def shape(need: str):
            _err("E026", vw, "「%s」右邊的寫法不對：要 %s" % (op, need))

        if isinstance(v, str):
            if len(v) > 200:
                _err("E008", vw, "「v」超過上限或低於下限：%d 字，容許 最多 200 字" % len(v))
            if not textual:
                mismatch("文字")
            if op == "in":
                shape("集合")
            if op in ("match", "not_match"):
                _pattern_str(v, vw, "v")
            return
        if isinstance(v, list):
            if op in ("match", "not_match"):
                _err("E043", vw, "match、not_match 的右邊只收文字或 pattern 欄")
            if not textual:
                mismatch("文字陣列")
            if op != "in":
                shape("單一值")
            if not v:
                _err("E021", vw, "「v」不可以是空的")
            if len(v) > 64:
                _err("E008", vw, "「v」超過上限或低於下限：%d 個，容許 1 到 64 個" % len(v))
            for i, x in enumerate(v):
                if not isinstance(x, str):
                    _err("E007", "%s[%d]" % (vw, i), "「v」的型別不對：應該是 文字，讀到 %s" % _t(x))
                if not x or len(x) > 64:
                    _err("E021" if not x else "E008", "%s[%d]" % (vw, i), "「v」不可以是空的" if not x else "「v」超過上限或低於下限：%d 字，容許 1 到 64 字" % len(x))
            return
        if not isinstance(v, dict):
            _err("E007", vw, "「v」的型別不對：應該是 文字、文字陣列或物件，讀到 %s" % _t(v))
        for rk in ("p", "col"):
            if isinstance(v.get(rk), str) and v[rk].startswith("x_"):
                _err("E032", vw, "不可引用 x_ 開頭的%s「%s」" % ("參數" if rk == "p" else "欄", _show(v[rk])))
        forms = [f for f, keys in (("q", ("q", "u")), ("p", ("p",)), ("m", ("m", "a")), ("col", ("col",))) if any(k in v for k in keys)]
        ident = [k for k in ("q", "p", "m", "col") if k in v]
        if len(forms) > 1:
            _err("E024", vw, "「v」的鍵搭配不對：%s 不可跟 %s 一起寫" % (_real(v)[0], _real(v)[1]))
        if not ident:
            _err("E046", vw, "「v」要寫 q 加 u、p、m、col 其中一種，現在一種都沒有")
        if "q" in v or "p" in v:
            if op in ("match", "not_match"):
                _err("E043", vw, "match、not_match 的右邊只收文字或 pattern 欄")
            if textual:
                mismatch("帶單位的數值")
            if "p" in v:
                p = self._param(v["p"], vw)
                pw = "%s.params.%s" % (self.where, v["p"])
                got, _u = _quantity(p, pw, want_unit=lu)
                if got != want_shape:
                    shape("範圍" if want_shape == "range" else "單一值")
            else:
                _quantity(v, vw, want_unit=lu, shape=want_shape)
            return
        if "m" in v:
            if op in ("match", "not_match"):
                _err("E043", vw, "match、not_match 的右邊只收文字或 pattern 欄")
            rt, ru = self.measure(v, vw)
            if self._same(c, v):
                _err("E023", where, "條件左右兩邊是同一個量測、同一個對象")
            if textual:
                if rt not in ("text", "enum"):
                    mismatch({"qty": "物理量", "count": "顆數", "range": "範圍"}[rt])
                if op not in ("eq", "ne"):
                    shape("集合" if op == "in" else "樣式")
            elif lt == "count":
                mismatch("量測")
            else:
                if rt in ("text", "enum", "count"):
                    mismatch({"text": "文字", "enum": "列舉", "count": "顆數"}[rt])
                if (rt == "range") != (op == "between"):
                    shape("範圍" if op == "between" else "單一值")
                if ru != lu:
                    _err("E027", vw, "單位不合：這裡要 %s，寫的是 %s" % (lu, ru))
            return
        # {col}
        name = v["col"]
        _name(name, vw + ".col", "col")
        t = self.table
        cols = t.get("cols") if isinstance(t, dict) and isinstance(t.get("cols"), dict) else None
        if t is None or (cols is not None and name not in cols):
            _err("E031", vw, "引用了不存在的 欄「%s」" % name)
        col = cols.get(name) if cols is not None else None
        ctype = col.get("type") if isinstance(col, dict) else None
        if ctype not in D.COL_TYPES:
            return                                               # the table itself is wrong; its own error follows in file order
        if lt == "enum":
            if not ((op == "in" and ctype == "enum") or (op in ("match", "not_match") and ctype == "pattern")):
                _err("E042", vw, "列舉量測跟表格欄只能用 in 配 enum 欄，或 match、not_match 配 pattern 欄")
        elif lt == "text":
            if op in ("match", "not_match") and ctype != "pattern":
                _err("E043", vw, "match、not_match 的右邊只收文字或 pattern 欄")
            if ctype == "range":
                mismatch("範圍欄")
            if {"eq": "text", "ne": "text", "in": "enum", "match": "pattern", "not_match": "pattern"}[op] != ctype:
                shape({"eq": "單一值", "ne": "單一值", "in": "集合", "match": "樣式", "not_match": "樣式"}[op])
        elif lt == "count":
            mismatch("表格欄")
        else:
            if ctype != "range":
                mismatch("%s 欄" % ctype)
            if op != "between":
                shape("單一值")
            if col.get("u") != lu:
                _err("E027", vw, "單位不合：這裡要 %s，寫的是 %s" % (lu, col.get("u")))

    @staticmethod
    def _same(left: dict, right: dict) -> bool:
        """D04: same measure and, defaults filled in, the same parameters."""
        if left.get("m") != right.get("m"):
            return False
        def full(ref):
            a = {k: v for k, v in (ref.get("a") or {}).items() if not k.startswith("x_")}
            for k in D.MEASURES[ref["m"]]["params"]:
                if k in D.PARAM_DEFAULT:
                    a.setdefault(k, D.PARAM_DEFAULT[k])
            return hashes.strip(a)
        return full(left) == full(right)


def _check_shared(r: dict, where: str, env: Env) -> None:
    """The shared fields of a rule (contract 1.1): checked whatever its marks."""
    if not _RULE_ID.match(r["id"]):
        _err("E009", where + ".id", "「id」格式不對：%s，應該像 USR_NAME_1（USR_ 加 1 到 60 個英數字、底線、點）" % _show(r["id"]))
    if "rev" not in r:
        _err("E006", where, "缺必填的鍵「rev」")
    rev = as_int(r["rev"])
    if rev is None:
        _err("E007", where + ".rev", "「rev」的型別不對：應該是 整數，讀到 %s" % _t(r["rev"]))
    if rev < 1:
        _err("E008", where + ".rev", "「rev」超過上限或低於下限：%s，容許 至少 1" % rev)
    if "replaces" in r:
        rp, w = r["replaces"], where + ".replaces"
        if not isinstance(rp, list):
            _err("E007", w, "「replaces」的型別不對：應該是 陣列，讀到 %s" % _t(rp))
        if not rp:
            _err("E021", w, "「replaces」不可以是空的")
        for i, x in enumerate(rp):
            if not isinstance(x, str):
                _err("E007", "%s[%d]" % (w, i), "「replaces」的型別不對：應該是 文字，讀到 %s" % _t(x))
            if not _ID.match(x):
                _err("E009", "%s[%d]" % (w, i), "「replaces」格式不對：%s，應該像 DECOUPLE_MISSING" % _show(x))
        if len(set(rp)) > 4:
            _err("E008", w, "「replaces」超過上限或低於下限：%d 個，容許 1 到 4 個" % len(set(rp)))
        for i, x in enumerate(rp):
            if env.builtin_rules.get(x, {}).get("protected"):
                _err("E074", "%s[%d]" % (w, i), "取代指向受保護的規則「%s」" % x)


def _check_rule_main(r: dict, where: str, doc: dict, loaded: Loaded) -> None:
    _text(r, "name", where, 80)
    _text(r, "help", where, 600)
    _text(r, "group", where, 40, required=False)
    _text(r, "source", where, 200)
    _signed(r, where, proposer_required=True)
    _Judge(r, where, doc, loaded).check()
    if "fallback" in r and not isinstance(r["fallback"], dict):
        _err("E007", where + ".fallback", "「fallback」的型別不對：應該是 物件，讀到 %s" % _t(r["fallback"]))
    _hash_ok(r, where, hashes.rule_hash(r, doc))


def _check_fallback(r: dict, where: str, doc: dict, loaded: Loaded) -> None:
    fb, w = r["fallback"], where + ".fallback"
    for k in fb:
        if k in FALLBACK_FORBIDDEN:
            _err("E073", "%s.%s" % (w, k), "簡化版裡不可寫「%s」（它沿用外層的；簡化版只准一層）" % k)
    _Judge(fb, w, doc, loaded).check()
    _signed(fb, w, proposer_required=True)
    _hash_ok(fb, w, hashes.fallback_hash(r, doc))


def _check_table(name: str, t: dict, doc: dict) -> None:
    w = "tables[%s]" % _show(name)
    _name(name, w, "表名")
    _text(t, "source", w, 200)
    key = _need(t, "key", w, str, "文字")
    _name(key, w + ".key", "key")
    cols = _need(t, "cols", w, dict, "物件")
    if len(cols) > 32:
        _err("E008", w + ".cols", "「cols」超過上限或低於下限：%d 欄，容許 最多 32 欄" % len(cols))
    for cn, c in cols.items():
        cw = "%s.cols.%s" % (w, _show(cn))
        _name(cn, cw, "欄名")
        if not isinstance(c, dict):
            _err("E007", cw, "「%s」的型別不對：應該是 物件，讀到 %s" % (cn, _t(c)))
        ctype = _need(c, "type", cw, str, "文字")
        bad = None
        if ctype == "enum":
            bad = "enum 欄要寫 values" if "values" not in c else "enum 欄不可寫 u" if "u" in c else None
        elif ctype == "range":
            bad = "range 欄要寫 u" if "u" not in c else "range 欄不可寫 values" if "values" in c else None
        elif "u" in c or "values" in c:
            bad = "%s 欄不可寫 %s" % (ctype, "u" if "u" in c else "values")
        if bad:
            _err("E056", cw, "表「%s」的欄「%s」：%s" % (name, cn, bad))
        if ctype == "range":
            _unit(c["u"], cw + ".u")
        if ctype == "enum":
            vals = c["values"]
            if not isinstance(vals, list):
                _err("E007", cw + ".values", "「values」的型別不對：應該是 陣列，讀到 %s" % _t(vals))
            if not vals or len(vals) > 64:
                _err("E021" if not vals else "E008", cw + ".values", "「values」不可以是空的" if not vals else "「values」超過上限或低於下限：%d 個，容許 1 到 64 個" % len(vals))
            for x in vals:
                if not isinstance(x, str):
                    _err("E007", cw + ".values", "「values」的型別不對：應該是 文字，讀到 %s" % _t(x))
                if not x or len(x) > 64:
                    _err("E021" if not x else "E008", cw + ".values", "「values」不可以是空的" if not x else "「values」超過上限或低於下限：%d 字，容許 1 到 64 字" % len(x))
    pin_map = t.get("pin_map", {})
    if not isinstance(pin_map, dict):
        _err("E007", w + ".pin_map", "「pin_map」的型別不對：應該是 物件，讀到 %s" % _t(pin_map))
    if len(pin_map) > 2000:
        _err("E008", w + ".pin_map", "「pin_map」超過上限或低於下限：%d 項，容許 最多 2000 項" % len(pin_map))
    for k, v in pin_map.items():
        for x in (k, v):
            if not isinstance(x, str):
                _err("E007", "%s.pin_map.%s" % (w, _show(k)), "「pin_map」的型別不對：應該是 文字，讀到 %s" % _t(x))
            if not x or len(x) > 16:
                _err("E021" if not x else "E008", "%s.pin_map.%s" % (w, _show(k)), "腳號不可以是空的" if not x else "腳號超過上限或低於下限：%d 字，容許 1 到 16 字" % len(x))
    ignore = t.get("ignore", [])
    if not isinstance(ignore, list):
        _err("E007", w + ".ignore", "「ignore」的型別不對：應該是 陣列，讀到 %s" % _t(ignore))
    if len(ignore) > 2000:
        _err("E008", w + ".ignore", "「ignore」超過上限或低於下限：%d 項，容許 最多 2000 項" % len(ignore))
    for x in ignore:
        if not isinstance(x, str):
            _err("E007", w + ".ignore", "「ignore」的型別不對：應該是 文字，讀到 %s" % _t(x))
        if not x or len(x) > 16:
            _err("E021" if not x else "E008", w + ".ignore", "腳號不可以是空的" if not x else "腳號超過上限或低於下限：%d 字，容許 1 到 16 字" % len(x))
    rows = _need(t, "rows", w, list, "陣列")
    if not rows:
        _err("E021", w + ".rows", "「rows」不可以是空的")
    if len(rows) > 2000:
        _err("E008", w + ".rows", "「rows」超過上限或低於下限：%d 列，容許 最多 2000 列" % len(rows))
    seen: dict = {}
    for n, row in enumerate(rows):
        if not isinstance(row, dict):
            _err("E007", "%s.rows[#%d]" % (w, n), "列的型別不對：應該是 物件，讀到 %s" % _t(row))
        if key not in row:
            _err("E006", "%s.rows[#%d]" % (w, n), "缺必填的鍵「%s」" % key)
        pin = row[key]
        if not isinstance(pin, str):
            _err("E007", "%s.rows[#%d].%s" % (w, n, key), "「%s」的型別不對：應該是 文字，讀到 %s" % (key, _t(pin)))
        rw = "%s.rows[%s]" % (w, _show(pin))
        if not pin:
            _err("E021", "%s.rows[#%d].%s" % (w, n, key), "「%s」不可以是空的" % key)
        if len(pin) > 16:
            _err("E008", rw, "「%s」超過上限或低於下限：%d 字，容許 1 到 16 字" % (key, len(pin)))
        if pin in seen:
            _err("E050", rw, "表「%s」的 key 欄「%s」重複" % (name, pin))
        seen[pin] = n
        if pin_map.get(pin, pin) in ignore:
            _err("E054", rw, "表「%s」的腳「%s」同時在列裡與 ignore" % (name, pin))
        for cn in cols:
            if cn not in row and cn != key:
                _err("E051", rw, "表「%s」第 %s 列缺欄「%s」；不檢查請寫 null" % (name, pin, cn))
        for k in row:
            if k != key and k not in cols and not k.startswith("x_"):
                _err("E055", "%s.%s" % (rw, _show(k)), "表「%s」第 %s 列有沒宣告的欄「%s」（宣告的欄：%s）" % (name, pin, _show(k), "、".join(cols) or "無"))
        for cn, c in cols.items():
            if cn == key or row[cn] is None:
                continue
            cell, ctype, cw = row[cn], c["type"], "%s.%s" % (rw, cn)
            ok = True
            if ctype == "text":
                ok = isinstance(cell, str) and 1 <= len(cell) <= 200
            elif ctype == "pattern":
                if not isinstance(cell, str) or not cell:
                    ok = False
                else:
                    _pattern_str(cell, cw, cn)
            elif ctype == "range":
                ok = isinstance(cell, list) and len(cell) == 2 and all(_is_num(x) for x in cell)
                if ok and cell[0] > cell[1]:
                    _err("E029", cw, "範圍要剛好兩個數而且下限不大於上限：%s" % _show(cell))
            elif ctype == "enum":
                ok = isinstance(cell, list) and 1 <= len(cell) <= 64 and all(isinstance(x, str) for x in cell)
                if ok:
                    declared = {_up(x) for x in c["values"]}
                    for x in cell:
                        if _up(x) not in declared:
                            _err("E052", cw, "表「%s」的格子跟欄型別不合，或 enum 值「%s」沒在表頭宣告" % (name, _show(x)))
            if not ok:
                _err("E052", cw, "表「%s」的格子跟欄型別不合，或 enum 值「%s」沒在表頭宣告" % (name, _show(cell)))
    sym: dict = {}
    for spec_pin in list(seen) + [k for k in pin_map if k not in seen]:
        s = pin_map.get(spec_pin, spec_pin)
        if s in sym:
            _err("E053", w, "表「%s」有兩個規格腳「%s」「%s」對到同一支符號腳「%s」（沒列在 pin_map、原號沿用的也算）" % (name, sym[s], spec_pin, s))
        sym[s] = spec_pin
    _signed(t, w, proposer_required=False)
    _hash_ok(t, w, hashes.table_signed(t))


def _check_fact_type(name: str, ft: dict) -> None:
    w = "fact_types[%s]" % _show(name)
    _name(name, w, "事實名")
    _need(ft, "type", w, str, "文字")
    if "u" not in ft:
        _err("E006", w, "缺必填的鍵「u」")
    _unit(ft["u"], w + ".u")


def _check_fact(i: int, f: dict, doc: dict) -> None:
    w = "facts[%d]" % i
    if "part" not in f:
        _err("E006", w, "缺必填的鍵「part」")
    _pattern(f["part"], w + ".part", "part")
    if "pin" in f:
        _pattern(f["pin"], w + ".pin", "pin")
    name = _need(f, "fact", w, str, "文字")
    _name(name, w + ".fact", "fact")
    ft = (doc.get("fact_types") or {}).get(name)
    if not isinstance(ft, dict):
        _err("E060", w + ".fact", "事實用了沒宣告的名字「%s」，或值的形狀、單位跟宣告不同" % name)
    val = _need(f, "value", w, dict, "物件")
    got, u = _quantity(val, w + ".value")
    if u != ft.get("u") or got != ("range" if ft.get("type") == "range" else "single"):
        _err("E060", w + ".value", "事實用了沒宣告的名字「%s」，或值的形狀、單位跟宣告不同" % name)
    if "cond" in f:
        cond = f["cond"]
        if not isinstance(cond, list):
            _err("E007", w + ".cond", "「cond」的型別不對：應該是 陣列，讀到 %s" % _t(cond))
        if not cond or len(cond) > 4:
            _err("E021" if not cond else "E008", w + ".cond", "「cond」不可以是空的" if not cond else "「cond」超過上限或低於下限：%d 項，容許 1 到 4 項" % len(cond))
        for k, c in enumerate(cond):
            cw = "%s.cond[%d]" % (w, k)
            if not isinstance(c, dict):
                _err("E007", cw, "「cond」的型別不對：應該是 物件，讀到 %s" % _t(c))
            if "k" not in c:
                _err("E006", cw, "缺必填的鍵「k」")
            _name(c["k"], cw + ".k", "k")
            _quantity(c, cw)
    _text(f, "source", w, 200)
    _signed(f, w, proposer_required=False)
    _hash_ok(f, w, hashes.fact_signed(f, doc["fact_types"]))


def _tokens(o: dict, key: str, where: str) -> list:
    v = o.get(key, [])
    if not isinstance(v, list):
        _err("E007", "%s.%s" % (where, key), "「%s」的型別不對：應該是 陣列，讀到 %s" % (key, _t(v)))
    if len(v) > 200:
        _err("E008", "%s.%s" % (where, key), "「%s」超過上限或低於下限：%d 個，容許 最多 200 個" % (key, len(v)))
    for x in v:
        if not isinstance(x, str):
            _err("E007", "%s.%s" % (where, key), "「%s」的型別不對：應該是 文字，讀到 %s" % (key, _t(x)))
        if not x or len(x) > 64:
            _err("E021" if not x else "E008", "%s.%s" % (where, key), "「%s」不可以是空的" % key if not x else "「%s」超過上限或低於下限：%d 字，容許 1 到 64 字" % (key, len(x)))
    return v


def _check_tune(t: dict) -> None:
    w = "tune[%s]" % _show(t["id"])
    if not _ID.match(t["id"]):
        _err("E009", w + ".id", "「id」格式不對：%s，應該像 TUNE_1" % _show(t["id"]))
    _need(t, "key", w, str, "文字")
    add, remove = _tokens(t, "add", w), _tokens(t, "remove", w)
    if not add and not remove:
        _err("E070", w, "微調的 add 與 remove 都是空的，或同一個值「」同時在兩邊")
    both = [x for x in add if x in remove]
    if both:
        _err("E070", w, "微調的 add 與 remove 都是空的，或同一個值「%s」同時在兩邊" % _show(both[0]))
    base = _need(t, "base", w, str, "文字")
    if not _HEX64.match(base):
        _err("E009", w + ".base", "「base」格式不對：%s，應該像 64 個小寫十六進位字元" % _show(base))
    _text(t, "reason", w, 300)
    _signed(t, w, proposer_required=False)
    _hash_ok(t, w, hashes.tune_hash(t))


def _check_exception(e: dict, env: Env) -> None:
    w = "exceptions[%s]" % _show(e["id"])
    if not _ID.match(e["id"]):
        _err("E009", w + ".id", "「id」格式不對：%s，應該像 EXC_1" % _show(e["id"]))
    rule = _need(e, "rule", w, str, "文字")
    if not _ID.match(rule):
        _err("E009", w + ".rule", "「rule」格式不對：%s，應該像 DECOUPLE_MISSING" % _show(rule))
    if "rule_rev" not in e:
        _err("E006", w, "缺必填的鍵「rule_rev」")
    rr = as_int(e["rule_rev"])
    if rr is None:
        _err("E007", w + ".rule_rev", "「rule_rev」的型別不對：應該是 整數，讀到 %s" % _t(e["rule_rev"]))
    if rr < 1:
        _err("E008", w + ".rule_rev", "「rule_rev」超過上限或低於下限：%s，容許 至少 1" % rr)
    if "part" not in e:
        _err("E006", w, "缺必填的鍵「part」")
    _pattern(e["part"], w + ".part", "part", exception=True)
    if "pin" in e:
        _pattern(e["pin"], w + ".pin", "pin")
    if "pin_no" in e:
        _text(e, "pin_no", w, 16)
    _text(e, "reason", w, 300)
    b = env.builtin_rules.get(rule, {})
    if b.get("protected") or b.get("severity") == "ERROR":
        _err("E072", w + ".rule", "例外指向受保護或 ERROR 等級的規則「%s」" % rule)
    _signed(e, w, proposer_required=False)
    _hash_ok(e, w, hashes.exception_hash(e))


# ---------------------------------------------------------------------------------------------------------------------------------
def _head(doc) -> None:
    """Rows 1-3 and 1-4 of spec 1.1."""
    if not isinstance(doc, dict):
        _err("E007", "整檔", "最外層的型別不對：應該是 物件，讀到 %s" % _t(doc))
    if "sha256" not in doc:
        _err("E006", "整檔", "缺必填的鍵「sha256」")
    sha = doc["sha256"]
    if not isinstance(sha, str):
        _err("E007", "sha256", "「sha256」的型別不對：應該是 文字，讀到 %s" % _t(sha))
    if not _HEX64.match(sha):
        _err("E009", "sha256", "「sha256」格式不對：%s，應該像 64 個小寫十六進位字元" % _show(sha))
    computed = hashes.file_hash(doc)
    if computed != sha:
        _err("E004", "sha256", "整檔 sha256 不符（檔內 %s，算出 %s），檔案可能被改過或壞掉" % (sha[:8], computed[:8]))
    if "format" not in doc:
        _err("E006", "整檔", "缺必填的鍵「format」")
    fmt = as_int(doc["format"])
    if fmt is None:
        _err("E007", "format", "「format」的型別不對：應該是 整數，讀到 %s" % _t(doc["format"]))
    if fmt != 1:
        _err("E005", "format", "不認得的 format %s，這版引擎只認 1" % fmt)
    # 1-4, in the key order of spec 1.2
    ver = _text(doc, "version", "整檔", 13)
    m = _VERSION.match(ver)
    if not m:
        _err("E009", "version", "「version」格式不對：%s，應該像 2026.12.18 或 2026.12.18-2" % _show(ver))
    if not _date(*m.groups()[:3]):
        _err("E015", "version", "「version」的日期不存在：%s" % ver)
    if "min_engine" in doc:
        me = as_int(doc["min_engine"])
        if me is None:
            _err("E007", "min_engine", "「min_engine」的型別不對：應該是 整數，讀到 %s" % _t(doc["min_engine"]))
        if me < 1:
            _err("E008", "min_engine", "「min_engine」超過上限或低於下限：%s，容許 至少 1" % me)
    _text(doc, "changelog", "整檔", 4000, required=False, empty_ok=True)
    for key, typ, most, required in (("rules", list, 2000, True), ("tables", dict, 200, False), ("fact_types", dict, 500, False),
                                     ("facts", list, 20000, False), ("tune", list, 200, False), ("exceptions", list, 500, False)):
        if key not in doc:
            if required:
                _err("E006", "整檔", "缺必填的鍵「%s」" % key)
            continue
        v = doc[key]
        if not isinstance(v, typ):
            _err("E007", key, "「%s」的型別不對：應該是 %s，讀到 %s" % (key, "陣列" if typ is list else "物件", _t(v)))
        if len(v) > most:
            _err("E008", key, "「%s」超過上限或低於下限：%d 筆，容許 最多 %d 筆" % (key, len(v), most))
        if typ is dict:
            for name, item in v.items():
                if not name or name.startswith("x_"):
                    _err("E014", "%s[%s]" % (key, _show(name)), "名稱「%s」不合規定（只能英數字、底線、點，最多 40 字；不可 x_ 開頭）" % _show(name))
                if not isinstance(item, dict):
                    _err("E007", "%s[%s]" % (key, _show(name)), "「%s」的型別不對：應該是 物件，讀到 %s" % (_show(name), _t(item)))
        elif key == "facts":
            for i, item in enumerate(v):
                if not isinstance(item, dict):
                    _err("E007", "facts[%d]" % i, "事實的型別不對：應該是 物件，讀到 %s" % _t(item))
        if key == "facts" and v and "fact_types" not in doc:
            _err("E061", "facts", "facts 不是空的，但沒有 fact_types")


def _ids(doc: dict) -> None:
    """Step 2."""
    where_of: dict = {}
    for key in ("rules", "tune", "exceptions"):
        for i, item in enumerate(doc.get(key, [])):
            w = "%s[%d]" % (key, i)
            if not isinstance(item, dict):
                _err("E007", w, "「%s」的項目型別不對：應該是 物件，讀到 %s" % (key, _t(item)))
            if "id" not in item:
                _err("E006", w, "缺必填的鍵「id」")
            if not isinstance(item["id"], str):
                _err("E007", w, "「id」的型別不對：應該是 文字，讀到 %s" % _t(item["id"]))
            if not item["id"]:
                _err("E021", w, "「id」不可以是空的")
            if key == "rules":
                sev = item.get("severity", None)
                if "severity" not in item or not isinstance(sev, str) or sev not in SEVERITIES:
                    _err("E011", "rules[%s]" % _show(item["id"]), "severity 只能是 ERROR、WARN、INFO，讀到「%s」" % ("沒有寫" if "severity" not in item else _show(sev)))
    for key in ("rules", "tune", "exceptions"):
        for i, item in enumerate(doc.get(key, [])):
            w = "%s[%d]" % (key, i)
            if item["id"] in where_of:
                _err("E012", w, "id「%s」重複：%s、%s" % (_show(item["id"]), where_of[item["id"]], w))
            where_of[item["id"]] = w
    keys: dict = {}
    for t in doc.get("tune", []):
        k = t.get("key")
        if isinstance(k, str):
            if k in keys:
                _err("E013", "tune[%s]" % _show(t["id"]), "兩筆微調改同一個 key「%s」：%s、%s" % (_show(k), keys[k], t["id"]))
            keys[k] = t["id"]


def _fact_names(j: dict) -> list:
    out = []
    refs = [c for _, c in _conds(j) if "any" not in c or any(k in c for k in ("m", "op", "v"))]
    refs += [c["v"] for c in refs if isinstance(c.get("v"), dict)]
    if isinstance(j.get("list"), dict):
        refs.append(j["list"])
    for ref in refs:
        if ref.get("m") == "fact" and isinstance(ref.get("a"), dict) and isinstance(ref["a"].get("name"), str):
            out.append(ref["a"]["name"])
    return out


def load(data: bytes, env: Env | None = None) -> Loaded:
    env = env or Env()
    doc = parse_bytes(data)
    _head(doc)
    _ids(doc)
    L = Loaded(doc, env)
    tables, fact_types, facts = doc.get("tables") or {}, doc.get("fact_types") or {}, doc.get("facts") or []

    def mark(item: str, bad: _Bad, applied=False) -> TooNew:
        t = TooNew(item, bad.code, bad.what, applied)
        L.too_new.append(t)
        return t

    # ---- step 3 -----------------------------------------------------------------------------------------------------------------
    for k in doc:
        if k not in OUTER_KEYS and not k.startswith("x_"):
            L.data_zones.append(k)
            mark("資料區「%s」" % _show(k), _Bad("N09", "不認得的資料區「%s」" % _show(k)))
    main_bad: dict = {}
    fb_bad: dict = {}
    for r in doc["rules"]:
        w = "rules[%s]" % r["id"]
        try:
            _unknown_keys(r, RULE_KEYS, w, RESERVED)
            _judge_new(r, w)
        except _Bad as b:
            main_bad[r["id"]] = b
        fb = r.get("fallback")
        if isinstance(fb, dict):
            try:
                _unknown_keys(fb, FALLBACK_KEYS + FALLBACK_FORBIDDEN, w + ".fallback", RESERVED)
                _judge_new(fb, w + ".fallback")
            except _Bad as b:
                fb_bad[r["id"]] = b
    table_bad: dict = {}
    for name, t in tables.items():
        try:
            _table_new(t, "tables[%s]" % _show(name))
        except _Bad as b:
            table_bad[name] = b
    # table header `values` against the enum measure that reads the column with `in` (spec 1.3, D11a)
    for r in doc["rules"]:
        for j in (r, r.get("fallback")):
            if not isinstance(j, dict) or not isinstance(j.get("target"), dict):
                continue
            tn = j["target"].get("table")
            t = tables.get(tn) if isinstance(tn, str) else None
            if not isinstance(t, dict) or tn in table_bad or not isinstance(t.get("cols"), dict):
                continue
            for _, c in _conds(j):
                mdef = D.MEASURES.get(c.get("m")) if isinstance(c.get("m"), str) else None
                v = c.get("v")
                if mdef and mdef["ret"] == "enum" and c.get("op") == "in" and isinstance(v, dict) and isinstance(v.get("col"), str):
                    col = t["cols"].get(v["col"])
                    if isinstance(col, dict) and col.get("type") == "enum" and isinstance(col.get("values"), list):
                        for x in col["values"]:
                            if isinstance(x, str) and _up(x) not in mdef["values"] and tn not in table_bad:
                                table_bad[tn] = _Bad("N06", "量測「%s」不會回傳「%s」（認得的值：%s）；表 %s 的欄 %s" % (c["m"], _show(x), "、".join(mdef["values"]), tn, v["col"]))
    ft_bad: dict = {}
    for name, ft in fact_types.items():
        try:
            _unknown_keys(ft, ("type", "u"), "fact_types[%s]" % _show(name))
            if isinstance(ft.get("type"), str) and ft["type"] not in D.FACT_TYPES:
                raise _Bad("N03", "不認得的事實型別「%s」" % _show(ft["type"]))
            _unit_new(ft.get("u"))
        except _Bad as b:
            ft_bad[name] = b
    fact_bad: dict = {}
    for i, f in enumerate(facts):
        try:
            _fact_new(f, "facts[%d]" % i)
            if isinstance(f.get("fact"), str) and f["fact"] in ft_bad:
                raise _Bad("N08", "它引用的 事實名宣告「%s」需要較新的引擎：%s" % (_show(f["fact"]), ft_bad[f["fact"]].what))
        except _Bad as b:
            fact_bad[i] = b
    for t in doc.get("tune", []):
        try:
            _unknown_keys(t, TUNE_KEYS, "tune[%s]" % t["id"])
            _signed_new(t, "tune[%s]" % t["id"])
            key = t.get("key")
            if isinstance(key, str):
                if key not in env.tune_builtin:
                    raise _Bad("N10", "微調的設定鍵「%s」不在這版引擎的清單；內建規則照原設定跑" % _show(key))
                base = t.get("base")
                if isinstance(base, str) and _HEX64.match(base) and base != hashes.base_hash(key, env.tune_builtin[key]):
                    raise _Bad("N10", "微調的設定鍵「%s」的 base 跟這版引擎的內建原值對不上；內建規則照原設定跑" % _show(key))
        except _Bad as b:
            L.tune_off.add(t["id"])
            mark("tune[%s]" % t["id"], b, applied=True)
    for e in doc.get("exceptions", []):
        try:
            _unknown_keys(e, EXC_KEYS, "exceptions[%s]" % e["id"])
            _signed_new(e, "exceptions[%s]" % e["id"])
            for k in ("part", "pin", "package"):
                _pattern_new(e.get(k), "exceptions[%s].%s" % (e["id"], k))
            rule = e.get("rule")
            if isinstance(rule, str):
                b = env.builtin_rules.get(rule)
                if b is None:
                    raise _Bad("N11", "例外指到的規則「%s」這版引擎沒有" % _show(rule))
                rr = as_int(e.get("rule_rev"))
                if rr is not None and rr != b.get("rev"):
                    raise _Bad("N11", "例外指到的規則「%s」語意版本不同（例外寫 %s，引擎是 %s）" % (rule, rr, b.get("rev")))
            if "package" in e:
                raise _Bad("N11", "例外用到封裝（package），這版引擎讀不到封裝")
        except _Bad as b:
            L.exceptions_off.add(e["id"])
            mark("exceptions[%s]" % e["id"], b, applied=True)
    for name, b in table_bad.items():
        L.tables_off.add(name)
        mark("tables[%s]" % _show(name), b)
    for name, b in ft_bad.items():
        L.fact_types_off.add(name)
        mark("fact_types[%s]" % _show(name), b)
    for i, b in fact_bad.items():
        L.facts_off.add(i)
        mark("facts[%d]" % i, b)

    # ---- step 4: what refers to something too new; F03 ---------------------------------------------------------------------------
    def passed_on(j: dict) -> _Bad | None:
        tg = j.get("target")
        tn = tg.get("table") if isinstance(tg, dict) else None
        if isinstance(tn, str) and tn in table_bad:
            return _Bad("N08", "它引用的 表「%s」需要較新的引擎：%s" % (_show(tn), table_bad[tn].what))
        for name in _fact_names(j):
            if name in ft_bad:
                return _Bad("N08", "它引用的 事實名宣告「%s」需要較新的引擎：%s" % (_show(name), ft_bad[name].what))
            for i, f in enumerate(facts):
                if f.get("fact") == name and i in fact_bad:
                    return _Bad("N08", "它引用的 事實「facts[%d]」需要較新的引擎：%s" % (i, fact_bad[i].what))
            if any(f.get("fact") == name and "cond" in f for f in facts):
                return _Bad("N07", "事實「%s」帶有條件（cond），這版引擎還不會選條件" % _show(name))
        return None

    for r in doc["rules"]:
        rid = r["id"]
        if rid not in main_bad:
            b = passed_on(r)
            if b:
                main_bad[rid] = b
        if isinstance(r.get("fallback"), dict) and rid not in fb_bad:
            b = passed_on(r["fallback"])
            if b:
                fb_bad[rid] = b

    # ---- the four cases of contract 1.1, decided at load time ----------------------------------------------------------------------
    for r in doc["rules"]:
        rid, has_fb = r["id"], isinstance(r.get("fallback"), dict)
        mb, fbb = main_bad.get(rid), fb_bad.get(rid)
        if not mb:
            L.plan[rid] = "main"
            if has_fb and fbb:
                L.too_new.append(TooNew("rules[%s].fallback" % rid, fbb.code, fbb.what))
                L.notes.append(("I02", rid, "%s 的簡化版需要較新的引擎（目前 v%d），因為用到 %s；正式版照常執行。" % (rid, env.engine_version, fbb.what)))
        elif has_fb and not fbb:
            L.plan[rid] = "fallback"
            L.too_new.append(TooNew("rules[%s]" % rid, mb.code, mb.what))
            L.notes.append(("I01", rid, "%s 改用簡化版執行，因為正式版用到 %s。" % (rid, mb.what)))
        else:
            L.plan[rid] = None
            L.too_new.append(TooNew("rules[%s]" % rid, mb.code, mb.what))
            if has_fb:
                L.too_new.append(TooNew("rules[%s].fallback" % rid, fbb.code, fbb.what))

    # ---- step 5, in file order: rules, tables, fact_types, facts, tune, exceptions ------------------------------------------------
    for r in doc["rules"]:
        rid, w = r["id"], "rules[%s]" % r["id"]
        _check_shared(r, w, env)
        if rid not in main_bad:
            _check_rule_main(r, w, doc, L)
        if "fallback" in r:
            if not isinstance(r["fallback"], dict):
                _err("E007", w + ".fallback", "「fallback」的型別不對：應該是 物件，讀到 %s" % _t(r["fallback"]))
            if rid not in fb_bad:
                _check_fallback(r, w, doc, L)
        for x in dict.fromkeys(r.get("replaces", [])):
            if x not in env.builtin_rules:
                L.notes.append(("I03", rid, "%s 的取代對象「%s」這版引擎沒有。" % (rid, x)))
    for name, t in tables.items():
        if name not in table_bad:
            _check_table(name, t, doc)
    for name, ft in fact_types.items():
        if name not in ft_bad:
            _check_fact_type(name, ft)
    for i, f in enumerate(facts):
        if i not in fact_bad:
            _check_fact(i, f, doc)
    for t in doc.get("tune", []):
        if t["id"] not in L.tune_off:
            _check_tune(t)
    for e in doc.get("exceptions", []):
        if e["id"] not in L.exceptions_off:
            _check_exception(e, env)
    return L
