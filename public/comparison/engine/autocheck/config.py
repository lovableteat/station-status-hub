from __future__ import annotations

import csv
import hashlib
from pathlib import Path

import yaml

DEFAULT = Path(__file__).resolve().parent.parent / "config" / "default.yaml"


def load_config(path: str | Path | None = None) -> dict:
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
    base["_hash"] = h.hexdigest()[:10]
    if notes:
        base["_config_notes"] = notes
    return base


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
