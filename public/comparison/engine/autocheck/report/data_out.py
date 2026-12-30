"""Machine-readable outputs: findings.json, cap table CSV, rail_map_todo.csv."""
from __future__ import annotations

import csv
import json
from pathlib import Path


def meta(res) -> dict:
    return {
        "tool_version": res.tool_version,
        "rules_version": res.cfg.get("rules_version"),
        "config_hash": res.cfg.get("_hash"),
        **({"datasheet_lib": res.cfg["_dslib"].get("lib_version")} if res.cfg.get("_dslib") else {}),
        "generated": res.generated,
        "a": {"label": res.a.label, "sources": [vars(s) for s in res.a.sources]},
        "b": {"label": res.b.label, "sources": [vars(s) for s in res.b.sources]},
        "warnings": res.warnings,
        # rule fix D04 4.6 (GPT 2026-12-09): the config hash does not show the effective switch, so it is written out
        "input_gate": {"apply_verdict": bool(((getattr(res, "coverage", None) or {}).get("INPUT") or {}).get("applied"))},
    }


def write_json(res, path: Path) -> None:
    payload = {"meta": meta(res), "findings": [_fd(f) for f in res.findings]}
    if getattr(res, "downgrade", None):           # owner 2026-12-11 TP / Coupon / Power switches of this compare
        payload["meta"]["downgrade"] = res.downgrade
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")


def _fd(f) -> dict:
    """to_dict + the tool severity of a grouped finding whose rows ALL went down for TP / Coupon / Power (no key when nothing changed),
    + power_part for a finding about power parts only that the Power switch lists as INFO."""
    d = f.to_dict()
    if getattr(f, "tool_severity", "") and f.tool_severity != f.severity:
        d["tool_severity"] = f.tool_severity
    if getattr(f, "dg_reason", "") == "Power":
        d["power_part"] = True
    return d


def write_csv(rows: list[dict], path: Path, fields: list[str] | None = None) -> None:
    fields = fields or (list(rows[0]) if rows else ["net", "voltage", "note"])
    with open(path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
