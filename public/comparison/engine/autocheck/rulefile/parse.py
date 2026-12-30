"""Step 1 of loading (spec 1.1, rows 1-1 and 1-2): size, UTF-8, strict JSON in one pass.

One pass finds, each with its offset in the file: a duplicate key at one level (E003), a string with a lone surrogate (E001),
a value deeper than 32 levels (E002), a number that is not finite or underflows to 0 (E010), an integer field that is not an
integer or is beyond 2**53-1 (E010, spec 1.4, fixed paths). The first of them by position is the error. Objects keep the key
order of the file (the order of errors depends on it, spec 1.1).

Known deviation: when the text is not JSON at all (a syntax error) the integer-field check of the part before the error is not
done, since it needs the finished tree; the file is refused either way, with E001 instead of E010."""
from __future__ import annotations

import math
import re

MAX_BYTES = 8 * 1024 * 1024
MAX_DEPTH = 32
MAX_INT = 9007199254740991
_HARD_DEPTH = 200                       # the parser recurses; far past the limit it stops instead of going on

_WS = " \t\n\r"
_NUM = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_ESC = {'"': '"', "\\": "\\", "/": "/", "b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t"}


class LoadError(Exception):
    """A whole-file refusal: code E0xx, the position inside the file as the spec writes it, the reason text."""

    def __init__(self, code: str, where: str, reason: str):
        self.code, self.where, self.reason = code, where, reason
        super().__init__(self.message)

    @property
    def message(self) -> str:
        return "規則檔沒有載入，沿用原本的版本。" + self.what

    @property
    def what(self) -> str:
        """Code, position and reason alone, for a sentence that says itself what happens now: `message` is worded by the spec (section 7) for
        the import of a file while another one is in use, and there may be none (QA 2026-12-23 S-15)."""
        return "[%s] 位置：%s。%s" % (self.code, self.where, self.reason)


class _Stop(Exception):
    pass


class _Parser:
    def __init__(self, text: str):
        self.s, self.i, self.n = text, 0, len(text)
        self.found: list[tuple[int, str, str]] = []          # (offset, code, reason) of what does not stop the parse
        self.nums: dict[tuple, tuple[int, str]] = {}         # path -> (offset, the text as written) of numbers on integer paths

    def note(self, at: int, code: str, reason: str) -> None:
        self.found.append((at, code, reason))

    def fail(self, at: int, why: str):
        self.note(at, "E001", "不是合法的 JSON：%s（第 %d 個字元）" % (why, at + 1))
        raise _Stop

    def ws(self) -> None:
        s, n, i = self.s, self.n, self.i
        while i < n and s[i] in _WS:
            i += 1
        self.i = i

    def value(self, depth: int, path: tuple):
        self.ws()
        if self.i >= self.n:
            self.fail(self.i, "內容提早結束")
        at = self.i
        if depth > MAX_DEPTH:
            self.note(at, "E002", "巢狀超過 32 層")
            if depth > _HARD_DEPTH:
                raise _Stop
        c = self.s[at]
        if c == "{":
            return self.obj(depth, path)
        if c == "[":
            return self.arr(depth, path)
        if c == '"':
            return self.string()
        for word, val in (("true", True), ("false", False), ("null", None)):
            if self.s.startswith(word, at):
                self.i = at + len(word)
                return val
        m = _NUM.match(self.s, at)
        if not m:
            self.fail(at, "這裡不是合法的值")
        self.i = m.end()
        return self.num(m.group(), at, path)

    def num(self, raw: str, at: int, path: tuple):
        isint = not any(ch in raw for ch in ".eE")
        try:
            f = float(raw)
        except (ValueError, OverflowError):
            f = math.inf
        if math.isinf(f) or math.isnan(f):
            self.note(at, "E010", "數字「%s」不合：不是有限值" % raw[:60])
            return 0
        if f == 0 and any(ch in "123456789" for ch in re.split("[eE]", raw)[0]):
            self.note(at, "E010", "數字「%s」不合：太小變成 0" % raw[:60])
        if path and (path[-1] in ("q", "rev", "rule_rev", "format", "min_engine") or (len(path) > 1 and path[-2] == "q")):
            self.nums[path] = (at, raw)
        return int(raw) if isint else f

    def string(self) -> str:
        s, at = self.s, self.i
        i, out, lone = at + 1, [], False
        while True:
            if i >= self.n:
                self.fail(at, "字串沒有結束")
            c = s[i]
            if c == '"':
                break
            if c == "\\":
                e = s[i + 1:i + 2]
                if e == "u":
                    h = s[i + 2:i + 6]
                    if len(h) != 4 or not re.fullmatch("[0-9a-fA-F]{4}", h):
                        self.fail(i, "\\u 後面要四個十六進位字元")
                    cp, i = int(h, 16), i + 6
                    if 0xD800 <= cp <= 0xDBFF and s[i:i + 2] == "\\u" and re.fullmatch("[dD][c-fC-F][0-9a-fA-F]{2}", s[i + 2:i + 6] or "x"):
                        cp = 0x10000 + ((cp - 0xD800) << 10) + (int(s[i + 2:i + 6], 16) - 0xDC00)
                        i += 6
                    elif 0xD800 <= cp <= 0xDFFF:
                        lone = True
                    out.append(chr(cp))
                    continue
                if e not in _ESC:
                    self.fail(i, "不認得的跳脫字元")
                out.append(_ESC[e])
                i += 2
                continue
            if c < " ":
                self.fail(i, "字串裡有沒跳脫的控制字元")
            if 0xD800 <= ord(c) <= 0xDFFF:
                lone = True
            out.append(c)
            i += 1
        self.i = i + 1
        if lone:
            self.note(at, "E001", "不是合法的 JSON：字串含不成對的代理字元（第 %d 個字元）" % (at + 1))
        return "".join(out)

    def obj(self, depth: int, path: tuple) -> dict:
        out: dict = {}
        self.i += 1
        self.ws()
        if self.s[self.i:self.i + 1] == "}":
            self.i += 1
            return out
        while True:
            self.ws()
            if self.s[self.i:self.i + 1] != '"':
                self.fail(self.i, "這裡要一個鍵")
            kat = self.i
            k = self.string()
            if k in out:
                self.note(kat, "E003", "同一層的鍵「%s」重複" % k[:60])
            self.ws()
            if self.s[self.i:self.i + 1] != ":":
                self.fail(self.i, "鍵後面要冒號")
            self.i += 1
            out[k] = self.value(depth + 1, path + (k,))
            self.ws()
            c = self.s[self.i:self.i + 1]
            self.i += 1
            if c == "}":
                return out
            if c != ",":
                self.fail(self.i - 1, "這裡要逗號或 }")

    def arr(self, depth: int, path: tuple) -> list:
        out: list = []
        self.i += 1
        self.ws()
        if self.s[self.i:self.i + 1] == "]":
            self.i += 1
            return out
        while True:
            out.append(self.value(depth + 1, path + (len(out),)))
            self.ws()
            c = self.s[self.i:self.i + 1]
            self.i += 1
            if c == "]":
                return out
            if c != ",":
                self.fail(self.i - 1, "這裡要逗號或 ]")


def _int_paths(doc) -> list[tuple]:
    """Spec 1.4: the fixed paths of the integer fields, whatever the item turns out to be later."""
    out: list[tuple] = []
    if not isinstance(doc, dict):
        return out
    out += [("format",), ("min_engine",)]

    def qu(o, path):
        if isinstance(o, dict) and o.get("u") == "count" and "q" in o:
            if isinstance(o["q"], list):
                out.extend(path + ("q", i) for i in range(len(o["q"])))
            else:
                out.append(path + ("q",))

    def ref(o, path):                                       # a measure reference {m, a}: the a.value of cap.count / res.count
        if isinstance(o, dict) and o.get("m") in ("cap.count", "res.count") and isinstance(o.get("a"), dict):
            qu(o["a"].get("value"), path + ("a", "value"))

    def cond(c, path):
        if isinstance(c, dict):
            qu(c.get("v"), path + ("v",))
            ref(c, path)
            ref(c.get("v"), path + ("v",))

    def judge(j, path):
        if not isinstance(j, dict):
            return
        if isinstance(j.get("params"), dict):
            for name, p in j["params"].items():
                qu(p, path + ("params", name))
        for seg in ("when", "expect"):
            if isinstance(j.get(seg), list):
                for i, c in enumerate(j[seg]):
                    cond(c, path + (seg, i))
                    if isinstance(c, dict) and isinstance(c.get("any"), list):
                        for k, s in enumerate(c["any"]):
                            cond(s, path + (seg, i, "any", k))
        ref(j.get("list"), path + ("list",))

    if isinstance(doc.get("rules"), list):
        for i, r in enumerate(doc["rules"]):
            out.append(("rules", i, "rev"))
            judge(r, ("rules", i))
            if isinstance(r, dict):
                judge(r.get("fallback"), ("rules", i, "fallback"))
    if isinstance(doc.get("exceptions"), list):
        out.extend(("exceptions", i, "rule_rev") for i in range(len(doc["exceptions"])))
    if isinstance(doc.get("facts"), list):
        for i, f in enumerate(doc["facts"]):
            if isinstance(f, dict):
                qu(f.get("value"), ("facts", i, "value"))
                if isinstance(f.get("cond"), list):
                    for j, c in enumerate(f["cond"]):
                        qu(c, ("facts", i, "cond", j))
    return out


def _get(doc, path):
    for k in path:
        if isinstance(doc, dict) and isinstance(k, str) and k in doc:
            doc = doc[k]
        elif isinstance(doc, list) and isinstance(k, int) and k < len(doc):
            doc = doc[k]
        else:
            return None
    return doc


def as_int(x):
    """A JSON number that is an integer (1.0 counts as 1), else None. bool is not a number."""
    if isinstance(x, bool) or not isinstance(x, (int, float)):
        return None
    if isinstance(x, float):
        return int(x) if x.is_integer() else None
    return x


def parse_bytes(data: bytes):
    """Rows 1-1 and 1-2. Returns the parsed document; raises LoadError with the first error by position."""
    if len(data) > MAX_BYTES:
        raise LoadError("E002", "整檔", "檔案超過 8 MiB")
    if data[:3] == b"\xef\xbb\xbf":
        raise LoadError("E002", "整檔", "有 BOM 字頭")
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        raise LoadError("E002", "整檔", "不是 UTF-8") from None
    p = _Parser(text)
    doc, done = None, False
    try:
        doc = p.value(1, ())
        p.ws()
        if p.i < p.n:
            p.fail(p.i, "值後面還有多餘的內容")
        done = True
    except _Stop:
        pass
    except RecursionError:
        p.note(p.i, "E002", "巢狀超過 32 層")
    if done:
        for path in _int_paths(doc):
            v = _get(doc, path)
            if path in p.nums and not isinstance(v, bool) and isinstance(v, (int, float)):
                at, raw = p.nums[path]
                if as_int(v) is None:
                    p.note(at, "E010", "數字「%s」不合：這裡要整數" % raw[:60])
                elif abs(as_int(v)) > MAX_INT:
                    p.note(at, "E010", "數字「%s」不合：整數超過 9007199254740991" % raw[:60])
    if p.found:
        at, code, reason = min(p.found, key=lambda t: t[0])
        raise LoadError(code, "第 %d 個字元" % (at + 1), reason)
    return doc
