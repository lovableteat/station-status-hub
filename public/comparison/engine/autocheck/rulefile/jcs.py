"""RFC 8785 (JCS) canonical JSON and the SHA-256 over it. Own implementation: no third-party package goes into the portable build.

3.2.2.2 strings escape only control characters, backslash and the double quote; 3.2.2.3 numbers as ECMAScript Number::toString;
3.2.3 keys sorted by UTF-16 code units; 3.2.4 output UTF-8. A string with a lone surrogate cannot be canonicalised (ValueError)."""
from __future__ import annotations

import hashlib
import math

_ESC = {0x08: "\\b", 0x09: "\\t", 0x0A: "\\n", 0x0C: "\\f", 0x0D: "\\r", 0x22: '\\"', 0x5C: "\\\\"}


def _string(s: str) -> str:
    out = ['"']
    for ch in s:
        c = ord(ch)
        if c in _ESC:
            out.append(_ESC[c])
        elif c < 0x20:
            out.append("\\u%04x" % c)
        elif 0xD800 <= c <= 0xDFFF:
            raise ValueError("lone surrogate in a string")
        else:
            out.append(ch)
    out.append('"')
    return "".join(out)


def number(x) -> str:
    """ECMAScript Number::toString of the double nearest to x."""
    if isinstance(x, bool):
        raise TypeError("bool is not a number")
    f = float(x)                                   # OverflowError for an int beyond the doubles: the loader rejects those first
    if math.isnan(f) or math.isinf(f):
        raise ValueError("NaN or infinity")
    if f == 0:
        return "0"
    sign = "-" if f < 0 else ""
    r = repr(abs(f))                               # shortest digits that round-trip, as ECMAScript asks
    if "e" in r:
        mant, exp = r.split("e")
        e10 = int(exp)
    else:
        mant, e10 = r, 0
    ip, _, fp = mant.partition(".")
    digits = (ip + fp).lstrip("0")
    n = len(ip) + e10 if ip.strip("0") else e10 - (len(fp) - len(fp.lstrip("0")))    # value = 0.digits * 10**n
    digits = digits.rstrip("0") or "0"
    k = len(digits)
    if k <= n <= 21:
        return sign + digits + "0" * (n - k)
    if 0 < n <= 21:
        return sign + digits[:n] + "." + digits[n:]
    if -6 < n <= 0:
        return sign + "0." + "0" * (-n) + digits
    e = n - 1
    body = digits if k == 1 else digits[0] + "." + digits[1:]
    return sign + body + "e" + ("+" if e >= 0 else "-") + str(abs(e))


def _utf16_key(k: str) -> bytes:
    return k.encode("utf-16-be", "surrogatepass")


def dumps(o) -> str:
    if o is None:
        return "null"
    if o is True:
        return "true"
    if o is False:
        return "false"
    if isinstance(o, str):
        return _string(o)
    if isinstance(o, (int, float)):
        return number(o)
    if isinstance(o, (list, tuple)):
        return "[" + ",".join(dumps(v) for v in o) + "]"
    if isinstance(o, dict):
        return "{" + ",".join(_string(k) + ":" + dumps(o[k]) for k in sorted(o, key=_utf16_key)) + "}"
    raise TypeError("not a JSON value: %r" % type(o).__name__)


def H(o) -> str:
    """Spec 5: SHA-256 of the canonical bytes, 64 lowercase hex characters."""
    return hashlib.sha256(dumps(o).encode("utf-8")).hexdigest()
