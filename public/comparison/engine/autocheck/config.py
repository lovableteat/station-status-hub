from __future__ import annotations

import csv
import hashlib
from pathlib import Path

import yaml

DEFAULT = Path(__file__).resolve().parent.parent / "config" / "default.yaml"


def load_config(path: str | Path | None = None, with_datasheet_lib: bool = True) -> dict:
    """with_datasheet_lib=False: for the publisher, which must work while the live compiled file is broken."""
    base = yaml.safe_load(DEFAULT.read_text(encoding="utf-8"))
    notes: list[str] = []
    if path:
        user = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
        _merge(base, user)
        notes = _user_key_rules(base, user)
    h = hashlib.sha1(yaml.safe_dump(base, sort_keys=True).encode())
    lib = (base.get("power_tree", {}) or {}).get("library")      # power_parts.yaml changes the tree's voltages
    if lib:
        lp = Path(lib) if Path(lib).is_absolute() else DEFAULT.parent / lib
        if lp.exists():
            h.update(lp.read_bytes())
    ds = _datasheet_lib(base) if with_datasheet_lib else None  # ds2rule phase 1: compiled datasheet library
    if ds is not None:
        base["_dslib"], raw = ds
        h.update(raw)
    base["_hash"] = h.hexdigest()[:10]
    if notes:
        base["_config_notes"] = notes
    return base


def _datasheet_lib(base: dict) -> tuple[dict, bytes] | None:
    """config datasheet_lib.path -> (compiled library, file bytes); None when there is no file or nothing in it that would
    be used, so an empty library (or seeds that are switched off) leaves the config and its hash as without the file. A
    file that is not whole is not used at all and the compare says so (_dslib_error -> DsFacts.warnings): every page reads
    the config, so raising here would close the whole program. A bad tolerance raises, like any bad value typed in."""
    dl = base.get("datasheet_lib", {}) or {}
    for k in ("a2_rail_tol_pct", "a2_r_tol_pct"):
        v = dl.get(k, 5)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v < 50:
            raise ValueError(f"config datasheet_lib.{k} = {v!r}：要填 0 到 50 之間的數字（百分比，不寫 % 號）")
    rel = dl.get("path")
    if not rel:
        return None
    p = Path(rel) if Path(rel).is_absolute() else DEFAULT.parent / rel
    if not p.is_file():
        return None
    from .dslib.compiled import check
    try:
        raw = p.read_bytes()
        data = check(yaml.safe_load(raw.decode("utf-8")))
    except Exception as e:  # noqa: BLE001
        base["_dslib_error"] = f"{p.name} 讀不進來（{str(e).splitlines()[0][:200]}），請重新 autocheck ds compile"
        return None
    if not (data["parts"] or data["i2c"] or (data["i2c_seed"] and dl.get("seeds_replace_builtin"))):
        return None
    return data, raw


NEW_SWAP_PREFIXES = ["PR", "PL", "PF", "PG", "PC"]


def _user_key_rules(base: dict, user: dict) -> list[str]:
    """v0.5.4: what a custom file WROTE (not what the merge left) decides two things. Returns the notes to show."""
    notes = []
    uc = user.get("capacitor") if isinstance(user.get("capacitor"), dict) else {}
    if "mlcc_derating_factor" in uc and "mlcc_tolerance" not in uc:
        notes.append(f"config {DEFAULT.name} v0.5.4: the custom file sets capacitor.mlcc_derating_factor "
                     f"({uc['mlcc_derating_factor']}) but not mlcc_tolerance, which is now 0 by default; the rating is also "
                     "no longer rounded up to a common rating. Set mlcc_tolerance to keep the old margin.")
        print(notes[-1])
    up = user.get("parts") if isinstance(user.get("parts"), dict) else {}
    if "equiv_swap_prefixes" not in up and "symmetric_prefixes" in up:
        old = [str(x) for x in (up.get("symmetric_prefixes") or [])]
        base["parts"]["equiv_swap_prefixes"] = old + [x for x in NEW_SWAP_PREFIXES if x not in old]
    return notes


def _merge(a: dict, b: dict) -> None:
    for k, v in b.items():
        if isinstance(v, dict) and isinstance(a.get(k), dict):
            _merge(a[k], v)
        else:
            a[k] = v


def load_rail_map(path: str | Path | None) -> dict[str, tuple[float, str]]:
    """CSV columns: net,voltage[,note]. Blank voltage rows are ignored (todo rows)."""
    out: dict[str, tuple[float, str]] = {}
    if not path or not Path(path).exists():
        return out
    with open(path, newline="", encoding="utf-8-sig") as f:
        for row in csv.DictReader(f):
            net = (row.get("net") or "").strip()
            v = (row.get("voltage") or "").strip()
            if net and v:
                out[net] = (float(v), (row.get("note") or "").strip())
    return out
