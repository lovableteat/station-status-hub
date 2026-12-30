"""Cell text -> values. Every parser returns (value, error); error "" = fine. Never guesses: text it cannot read
is an error for the validator, not a default."""
from __future__ import annotations

import math
import re

_RANGE = re.compile(r"^([A-Z]*)(\d+)\s*-\s*([A-Z]*)(\d+)$", re.IGNORECASE)
_NUM = r"[-+]?\d+(?:\.\d+)?"
_V = re.compile(rf"^({_NUM})\s*(mV|V)?$", re.IGNORECASE)
_VR = re.compile(rf"^({_NUM})\s*(mV|V)?\s*[~～]\s*({_NUM})\s*(mV|V)$", re.IGNORECASE)
_I = re.compile(rf"^(IOL|IOH|IO|I)\s*=\s*({_NUM})\s*([µμu]A|mA|A)$", re.IGNORECASE)
_ADDR = re.compile(r"^0x([0-9A-F]{1,2})$", re.IGNORECASE)


def pin_set(text: str) -> tuple[list[str], str]:
    """'1-8' / 'A1-A8,B1-B8' / '1-16,EP' / '1,2,3' -> pin numbers as text, in order."""
    out: list[str] = []
    t = (text or "").strip()
    if not t:
        return [], "空白"
    for part in re.split(r"\s*[,，;]\s*", t):
        if not part:
            continue
        m = _RANGE.match(part)
        if m:
            p1, a, p2, b = m.group(1), int(m.group(2)), m.group(3), int(m.group(4))
            if p1.upper() != p2.upper() or b < a:
                return [], f"範圍看不懂：{part}"
            out += [f"{p1}{i}" for i in range(a, b + 1)]
        elif re.fullmatch(r"[A-Z]*\d+[A-Z]?|EP|EPAD|PAD|TAB", part, re.IGNORECASE):
            out.append(part)
        else:
            return [], f"腳號看不懂：{part}"
    dup = sorted({x for x in out if out.count(x) > 1})
    if dup:
        return [], f"腳號重複：{', '.join(dup)}"
    return out, ""


def names(text: str) -> list[str]:
    return [x.strip() for x in re.split(r"[,，;、]", text or "") if x.strip()]


def volt(text: str) -> tuple[float | None, str]:
    m = _V.match((text or "").strip())
    if not m:
        return None, f"電壓看不懂：{text!r}"
    v = float(m.group(1))
    return (v / 1000 if (m.group(2) or "").lower() == "mv" else v), ""


def volt_range(text: str) -> tuple[tuple[float, float] | None, str]:
    """'2.8~5.5V' -> (2.8, 5.5)."""
    m = _VR.match((text or "").strip())
    if not m:
        return None, f"電壓範圍要寫成 1.65~5.5V（現在 {text!r}）"
    k = lambda u: 1e-3 if (u or m.group(4)).lower() == "mv" else 1.0
    lo, hi = float(m.group(1)) * k(m.group(2)), float(m.group(3)) * k(m.group(4))
    if lo > hi:
        return None, f"電壓範圍下限大於上限：{text!r}"
    return (lo, hi), ""


def vcc_cond(text: str) -> tuple[tuple[float, float] | None, str]:
    """PARAM VCC條件: '' (any) | '3.0V' (a single test voltage) | '1.65~5.5V'. None + '' = no condition."""
    t = (text or "").strip()
    if not t:
        return None, ""
    if "~" in t or "～" in t:
        return volt_range(t)
    v, e = volt(t)
    return (None, e) if e else ((v, v), "")


def current(text: str) -> tuple[tuple[str, float] | None, str]:
    """'IOL=16mA' -> ('IOL', 0.016). Empty = no condition. Other condition text -> error only when it names a
    current the rules need (IOL); free text such as 'VI或VO=5.5V' stays text (returned as None, no error)."""
    t = (text or "").strip()
    if not t:
        return None, ""
    m = _I.match(t)
    if not m:
        if re.match(r"^\s*IOL", t, re.IGNORECASE):
            return None, f"IOL 條件要寫成 IOL=16mA（現在 {text!r}）"
        return None, ""
    k = {"ua": 1e-6, "ma": 1e-3, "a": 1.0}[re.sub("[µμ]", "u", m.group(3).lower())]      # U+00B5 and Greek U+03BC
    return (m.group(1).upper(), float(m.group(2)) * k), ""


def number(text: str) -> tuple[float | None, str]:
    t = (text or "").strip()
    if not t:
        return None, ""
    try:
        v = float(t)
    except ValueError:
        return None, f"數值看不懂：{text!r}"
    return (v, "") if math.isfinite(v) else (None, f"數值看不懂：{text!r}")


_RATIO = re.compile(r"^\s*(0?\.\d+)\s*[x×*]?\s*VCC\s*$", re.IGNORECASE)


def vcc_ratio(text: str) -> float | None:
    """'0.35×VCC' -> 0.35 (VIL / VIH columns; datasheets give these limits as a share of the supply)."""
    m = _RATIO.match(text or "")
    return float(m.group(1)) if m else None


def addr7(text: str) -> tuple[int | None, str]:
    m = _ADDR.match((text or "").strip())
    if not m:
        return None, f"位址要寫 0x50 這種 7-bit 十六進位（現在 {text!r}）"
    v = int(m.group(1), 16)
    if v > 0x7F:
        return None, f"{text} 超過 7-bit（0x7F）；8-bit 寫法請除以 2"
    return v, ""


def addr_set(text: str) -> tuple[list[int], str]:
    out = []
    for x in names(text):
        v, e = addr7(x)
        if e:
            return [], e
        out.append(v)
    if not out:
        return [], "同時占用集合空白"
    if len(set(out)) != len(out):
        return [], "同時占用集合有重複位址"
    return out, ""


def addr_pins(text: str) -> tuple[list[list[str]], str]:
    """'A2,A1,A0' (MSB first); alternatives of one bit with '|': 'E2|A2,E1|A1,E0|A0'."""
    out = [[y.strip() for y in x.split("|") if y.strip()] for x in names(text)]
    if not out or any(not x for x in out):
        return [], "位址腳空白"
    flat = [y.upper() for x in out for y in x]
    if len(set(flat)) != len(flat):
        return [], "位址腳重複"
    return out, ""


_BASE = re.compile(r"^0x([0-9A-F]{1,2})\s*\+\s*\(([^)]*)\)$", re.IGNORECASE)


def addr_map(text: str, npins: int, pins: list[list[str]] | None = None) -> tuple[dict, str]:
    """PIN_DECODE map. '0x48 + (A2 A1 A0)' -> {'base': 0x48}; 'Z Z Z=0x40; Z Z 0=0x41' -> {'table': {...}}.
    pins (addr_pins): the names in the formula must be the address pins in the same order, or MSB and LSB swap."""
    t = (text or "").strip()
    m = _BASE.match(t)
    if m:
        base = int(m.group(1), 16)
        got = [x.upper() for x in re.split(r"[\s,]+", m.group(2).strip()) if x]
        if pins is not None and (len(got) != len(pins) or any(x not in [y.upper() for y in a] for x, a in zip(got, pins))):
            return {}, f"{t}：括號裡的腳跟位址腳欄 {' '.join(a[0] for a in pins)} 不同（順序要 MSB 先）"
        if base + (1 << npins) - 1 > 0x7F:
            return {}, f"{t}：最大位址超過 0x7F"
        return {"base": base}, ""
    tab: dict[str, int] = {}
    for item in re.split(r"\s*[;；\n]\s*", t):
        if not item:
            continue
        if "=" not in item:
            return {}, f"位址表項目要寫成「狀態=0x40」：{item!r}"
        k, v = item.rsplit("=", 1)
        states = k.split()
        if len(states) != npins:
            return {}, f"{item!r}：狀態數 {len(states)} 跟位址腳數 {npins} 不同"
        if any(s not in ("0", "1", "Z", "SDA", "SCL") for s in states):
            return {}, f"{item!r}：狀態只能是 0 / 1 / Z / SDA / SCL"
        a, e = addr7(v)
        if e:
            return {}, e
        key = " ".join(states)
        if key in tab:
            return {}, f"位址表狀態重複：{key}"
        tab[key] = a
    if not tab:
        return {}, "位址表空白"
    return {"table": tab}, ""


def kind_port(text: str) -> tuple[dict, str]:
    """'device' | 'mux; channel_sda=...; channel_scl=...' | 'buffer; side_sda=...; side_scl=...' | 'passive; side_...' (a passive
    level translator such as PCA9306: no address, the capacitance of one side loads the other)."""
    t = (text or "").strip() or "device"
    parts = [x.strip() for x in t.split(";") if x.strip()] or [""]
    kind = parts[0]
    if kind not in ("device", "mux", "buffer", "passive"):
        return {}, f"kind 只能是 device / mux / buffer / passive（現在 {kind!r}）"
    out: dict = {"kind": kind}
    for p in parts[1:]:
        if "=" not in p:
            return {}, f"kind/port 項目要寫成 key=regex：{p!r}"
        k, v = p.split("=", 1)
        k = k.strip()
        if k not in ("channel_sda", "channel_scl", "side_sda", "side_scl"):
            return {}, f"kind/port 不認得 {k!r}"
        try:
            rx = re.compile(v.strip())
        except re.error as x:
            return {}, f"{k} regex 錯：{x}"
        if rx.groups != 1:
            return {}, f"{k} regex 要剛好一個群組（通道／側編號）"
        out[k] = v.strip()
    need = {"mux": ("channel_sda", "channel_scl"), "buffer": ("side_sda", "side_scl"),
            "passive": ("side_sda", "side_scl")}.get(kind, ())
    miss = [k for k in need if k not in out]
    if miss:
        return {}, f"{kind} 要寫 {', '.join(miss)}"
    return out, ""


# one condition only: a closed bracket, or @ and one word ('400@1.8V', '400 @ VCC≥2.5V'); '1000@3.3V 400' is two rows
_FMAX = re.compile(r"^(\d+)\s*(?:kHz)?\s*([(（][^()（）@,，]*[)）]|@\s*[^\s()（）@/／,，]+)?$", re.IGNORECASE)


def fmax(text: str) -> tuple[int | None, str]:
    """'400' or '400 (1.7~3.6V)；1000 (VCC≥2.5V)': the smallest of the condition rows = what every condition allows."""
    t = (text or "").strip()
    if not t:
        return None, ""
    vals = []
    for seg in re.split(r"\s*[;；]\s*", t):
        m = _FMAX.match(seg)
        # no other frequency in the condition ('1 (MHz)'), nothing below the 10 kHz an SMBus clock starts at
        if not m or int(m.group(1)) < 10 or "hz" in (m.group(2) or "").lower():
            return None, f"fmax 看不懂：{text!r}，要寫整數 kHz（1 MHz 寫 1000；分條件寫 400 (1.7~3.6V)；1000 (VCC≥2.5V)）"
        vals.append(int(m.group(1)))
    return min(vals), ""
