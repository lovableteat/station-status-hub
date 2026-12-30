"""The pattern language of the contract (D05 to D08): `*`, `?`, `[set]`, `{a,b}`; whole string, ASCII case-insensitive.

compile() raises PatternError for anything outside the grammar (D07a) and for more than 256 expansions (D08)."""
from __future__ import annotations

import re
from functools import lru_cache

MAX_EXPAND = 256


class PatternError(ValueError):
    def __init__(self, why: str, too_many: bool = False):
        super().__init__(why)
        self.why, self.too_many = why, too_many


def upper(s: str) -> str:
    """D05a: only ASCII a-z become A-Z."""
    return "".join(chr(ord(c) - 32) if "a" <= c <= "z" else c for c in s)


def _cls(a: str) -> str:
    return "d" if a.isascii() and a.isdigit() else "u" if "A" <= a <= "Z" else "l" if "a" <= a <= "z" else ""


def _set(p: str, i: int) -> tuple[str, int]:
    """p[i] is '['. Returns the regex of the set and the index after ']'."""
    j = p.find("]", i + 1)
    if j < 0:
        raise PatternError("[ 沒有閉合")
    body = p[i + 1:j]
    if not body:
        raise PatternError("空的 []")
    if body[0] in "!^":
        raise PatternError("集合沒有否定寫法")
    out, k = [], 0
    while k < len(body):
        a = body[k]
        if k + 2 < len(body) and body[k + 1] == "-":
            b = body[k + 2]
            if not _cls(a) or _cls(a) != _cls(b) or a > b:
                raise PatternError("範圍「%s-%s」兩端不同類或反向" % (a, b))
            for lo, hi in ((upper(a), upper(b)),) if _cls(a) == "d" else ((upper(a), upper(b)), (a.lower(), b.lower())):
                out.append("%s-%s" % (lo, hi))
            k += 3
        else:
            for ch in {upper(a), a.lower() if "A" <= a <= "Z" else a}:
                out.append(re.escape(ch))
            k += 1
    return "[" + "".join(out) + "]", j + 1


def _plain(p: str, in_brace: bool) -> tuple[str, int]:
    """Regex of a piece without braces; second value = fixed ASCII alphanumerics written out (D08, for exceptions)."""
    out, i, fixed = [], 0, 0
    while i < len(p):
        c = p[i]
        if c == "*":
            out.append(".*")
        elif c == "?":
            out.append(".")
        elif c == "[":
            rx, i = _set(p, i)
            out.append(rx)
            continue
        elif c == "{":
            raise PatternError("巢狀大括號" if in_brace else "{ 沒有閉合")
        else:
            out.append("[%s%s]" % (c.upper(), c.lower()) if c.isascii() and c.isalpha() else re.escape(c))
            fixed += c.isascii() and c.isalnum()
        i += 1
    return "".join(out), fixed


def _split(p: str) -> list:
    """Top level: literal pieces and brace groups, in order. A group is a list of options."""
    parts, i, start = [], 0, 0
    while i < len(p):
        c = p[i]
        if c == "[":
            j = p.find("]", i + 1)
            if j < 0:
                raise PatternError("[ 沒有閉合")
            i = j + 1
        elif c == "{":
            parts.append(p[start:i])
            opts, k, s0 = [], i + 1, i + 1
            while True:
                if k >= len(p):
                    raise PatternError("{ 沒有閉合")
                d = p[k]
                if d == "[":
                    j = p.find("]", k + 1)
                    if j < 0:
                        raise PatternError("[ 沒有閉合")
                    k = j + 1
                    continue
                if d == "{":
                    raise PatternError("巢狀大括號")
                if d in ",}":
                    opts.append(p[s0:k])
                    s0 = k + 1
                    if d == "}":
                        break
                k += 1
            parts.append(opts)
            i = start = k + 1
        else:
            i += 1
    parts.append(p[start:])
    return parts


class Pattern:
    def __init__(self, text: str):
        self.text = text
        parts = _split(text)
        count = 1
        for x in parts:
            if isinstance(x, list):
                count *= len(x)
                if count > MAX_EXPAND:
                    raise PatternError("展開超過 256 支", too_many=True)
        self.expansions = count
        rx, lo = [], 0
        for x in parts:
            if isinstance(x, list):
                got = [_plain(o, True) for o in x]
                rx.append("(?:" + "|".join(g[0] for g in got) + ")")
                lo += min(g[1] for g in got)
            else:
                r, f = _plain(x, False)
                rx.append(r)
                lo += f
        self.min_fixed = lo                                   # the fewest fixed alphanumerics of any expansion
        self.only_star = text.strip("*") == ""
        self._rx = re.compile("".join(rx), re.DOTALL)

    def match(self, s: str) -> bool:
        return self._rx.fullmatch(s) is not None


@lru_cache(maxsize=4096)
def compile(text: str) -> Pattern:
    return Pattern(text)


class Spec:
    """A pattern position of the file: one string, or {"all": [...], "any": [...], "none": [...]} (D06)."""

    def __init__(self, v):
        if isinstance(v, str):
            self.all, self.any, self.none = [compile(v)], None, None
        else:
            get = lambda k: [compile(t) for t in v[k]] if k in v else None
            self.all, self.any, self.none = get("all"), get("any"), get("none")

    def match(self, s: str) -> bool:
        if self.all is not None and not all(p.match(s) for p in self.all):
            return False
        if self.any is not None and not any(p.match(s) for p in self.any):
            return False
        return not (self.none is not None and any(p.match(s) for p in self.none))


def sort_key(name: str):
    """D09 / spec 6: ASCII-uppercased name by code point, then the name itself by code point."""
    return (upper(name), name)
