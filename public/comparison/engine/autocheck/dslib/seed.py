"""Built-in I2C library (config/i2c_devices.yaml, 38 entries) -> seed rows of the library (design §4.2, P0-1).

Seeds are part_id S0001.. in file order (first match wins, so order is kept), 簽核狀態 內建沿用 (or 內建未驗證 for
`verified: false`), 取得狀態 人工填, no RD name. Their hash is written at import: editing a seed makes it
失效待重簽, it then needs a real RD signature like any datasheet row.
Acceptance: compile(seed-only library).i2c_seed is the same library as the yaml, entry by entry (same_library()).
"""
from __future__ import annotations

from pathlib import Path

import yaml

from .compiled import same_rx, same_text
from .convert import empty_doc, sheet
from .schema import SEED_OK, SEED_UNVERIFIED
from .sign import seed_hash

SEED_CATEGORY = "內建I2C庫"


def _states_text(e: dict) -> str:
    if e.get("base") is not None:
        names = [x if isinstance(x, str) else x[0] for x in e.get("addr_pins") or []]
        return f"0x{int(e['base']):02X} + ({' '.join(names)})"
    tab = e.get("table")
    if isinstance(tab, dict):
        return "; ".join(f"{k}=0x{int(v):02X}" for k, v in tab.items())
    return ""


def _kind_text(e: dict) -> str:
    k = e.get("kind", "device")
    extra = [f"{x}={e[x]}" for x in ("channel_sda", "channel_scl", "side_sda", "side_scl") if e.get(x)]
    return "; ".join([k] + extra) if extra or k != "device" else ("device" if "kind" in e else "")


def seed_rows(lib_path: str | Path) -> tuple[list[dict], list[dict]]:
    data = yaml.safe_load(Path(lib_path).read_text(encoding="utf-8")) or {}
    parts, i2c = [], []
    for n, e in enumerate(data.get("devices") or [], 1):
        pid = f"S{n:04d}"
        sig = SEED_UNVERIFIED if e.get("verified") is False else SEED_OK
        status = {"取得狀態": "人工填", "簽核狀態": sig, "適用性": "適用"}
        parts.append({"part_id": pid, "mpn_regex(已簽核才用)": str(e["mpn"]), "類別": SEED_CATEGORY,
                      "datasheet 名稱/版次": str(e["name"]), "URL或檔案SHA": str(e.get("src") or ""), **status})
        pins = ",".join(x if isinstance(x, str) else "|".join(x) for x in e.get("addr_pins") or [])
        if e.get("fixed") is not None:
            mode, states = "FIXED_SINGLE", f"0x{int(e['fixed']):02X}"
        elif not pins and e.get("kind") in ("buffer", "passive"):
            mode, states = "NO_ADDR", ""
        else:
            mode, states = "PIN_DECODE", _states_text(e)
        row = {"part_id": pid, "模式": mode, "位址腳(MSB先)": pins, "狀態→7-bit位址": states,
               "可否懸空": ("是" if e["float_ok"] else "否") if "float_ok" in e else "",
               "懸空視為": str(e.get("float_as") or ""), "fmax_kHz(條件)": str(e.get("fmax_khz") or ""),
               "kind/port": _kind_text(e), "名稱": str(e["name"]), **status}
        i2c.append({k: v for k, v in row.items() if v != ""})
        parts[-1] = {k: v for k, v in parts[-1].items() if v != ""}
    return parts, i2c


def seed_doc(lib_path: str | Path, doc: dict | None = None) -> dict:
    """Add the seeds to `doc` (a blank library when None). Existing S-rows are replaced."""
    doc = doc or empty_doc()
    parts, i2c = seed_rows(lib_path)
    for name, rows in (("PART", parts), ("I2C", i2c)):
        cur = sheet(doc, name)
        keep = [r for r in cur if not (r.get("part_id") or "").startswith("S")]
        cur[:] = rows + keep
    seed_hash(doc)
    return doc


def seed_drift(compiled_seeds: list[dict], lib_path: str | Path) -> tuple[list[str], list[str]]:
    """(differences between the compiled seeds and the built-in file, built-in entries without a valid seed)."""
    data = (yaml.safe_load(Path(lib_path).read_text(encoding="utf-8")) or {}).get("devices") or []
    seeds, base = {same_text(e["name"]): e for e in compiled_seeds}, {same_text(e["name"]): e for e in data}
    diffs = [f"內建檔沒有「{e['name']}」" for n, e in seeds.items() if n not in base]
    for n, e in base.items():
        if n in seeds:
            diffs += [f"「{e['name']}」{x.split(': ', 1)[-1]}" for x in same_library([e], [seeds[n]])]
    return diffs, [str(e["name"]) for n, e in base.items() if n not in seeds]


def _norm(x):
    if isinstance(x, str):
        return same_text(x)
    if isinstance(x, (list, tuple)):
        return [_norm(v) for v in x]
    return {_norm(k): _norm(v) for k, v in x.items()} if isinstance(x, dict) else x


def same_library(a: list[dict], b: list[dict]) -> list[str]:
    """Entry-by-entry semantic compare of two I2C libraries, as the engine loads them. [] = same. Case and blanks do not
    count (P2-3), values do: 0x48 and 72, 400 and '400' are the same number once loaded."""
    from ..checks.i2c_map import _entry
    diffs = []
    if len(a) != len(b):
        diffs.append(f"筆數不同 {len(a)} vs {len(b)}")
    for i, (x, y) in enumerate(zip(a, b), 1):
        ex, ey = _entry(x, "內建"), _entry(y, "內建")
        for f in ("name", "addr_pins", "float_ok", "table", "base", "fmax", "kind", "verified", "src", "float_as", "fixed"):
            if _norm(getattr(ex, f)) != _norm(getattr(ey, f)):
                diffs.append(f"第 {i} 筆 {ex.name}: {f} {getattr(ex, f)!r} vs {getattr(ey, f)!r}")
        if same_rx(ex.rx.pattern) != same_rx(ey.rx.pattern):
            diffs.append(f"第 {i} 筆 {ex.name}: mpn {ex.rx.pattern!r} vs {ey.rx.pattern!r}")
        for k in ("channel_sda", "channel_scl", "side_sda", "side_scl", "occupies"):
            if _norm(x.get(k)) != _norm(y.get(k)):
                diffs.append(f"第 {i} 筆 {ex.name}: {k} {x.get(k)!r} vs {y.get(k)!r}")
    return diffs
