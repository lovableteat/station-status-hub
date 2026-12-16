"""v0.5.1 DC07: what the compare read out of the input files and how it treated them (input recognition summary).

build() runs once, at compare time; its result goes to Result.coverage["INPUT_NOTES"] and, unchanged, to the run snapshot.
Pages that open an old compare print the stored lines and never work them out again. No finding comes from here, so the
counts stay visible when a rule (CAP_RATING_CONFLICT) is switched off in the Rule pool."""
from __future__ import annotations

import re

from ..model import Design, natkey
from ..values import parse_cap
from .drc import pcb_conductors


def _zero_twin(name: str, pin: str) -> bool:
    """VDD#A01 on pin A1: the same pin number but for leading zeros. Not cut by base_pin_name, listed here."""
    suf = name.rpartition("#")[2].upper() if "#" in name else ""
    z = lambda s: re.sub(r"(?<!\d)0+(?=\d)", "", s)  # noqa: E731
    return bool(suf) and suf != pin.upper() and z(suf) == z(pin.upper())


def _props(cfg: dict) -> list:
    p = (cfg.get("dnp") or {}).get("dsn_property") or []
    return [p] if isinstance(p, str) else list(p)


def sku_open(s: dict) -> bool:
    """The DSN decides what is built, SKU columns mark parts not installed, and none of those columns was applied."""
    return s["dsn_decides"] and any(s["sku"].values()) and not s["sku_used"]


def side(d: Design, cfg: dict, cap_rows: list[dict]) -> dict:
    cut = quoted = 0
    twins = []
    for k, n in d.pin_name.items():
        if d.base_pin_name(k) != n:
            cut += 1
        elif len(n) > 2 and n[0] == n[-1] == "\\" and n[1:-1].upper().endswith(f"#{k[1]}".upper()):
            quoted += 1
        elif _zero_twin(n, k[1]):
            twins.append(f"{k[0]}.{k[1]} {n}")
    pc = [r for r in d.parts if re.match(r"PC\d", r)]
    vals = {"NI", "NOPOP"} | {str(v).strip().upper() for v in (cfg.get("dnp") or {}).get("dsn_values", [])}
    sku: dict[str, int] = {}
    for p in d.dsn_props.values():
        for k, v in p.items():
            if k.upper().startswith("SKU_"):
                sku[k] = sku.get(k, 0) + (str(v or "").strip().upper() in vals)
    return {"label": d.label, "bom": d.bom_format if d.bom is not None else None, "dsn": bool(d.dsn_props),
            "dsn_decides": d.bom is None or d.ni_applies,      # an OrCAD BOM lists every placed part: the DSN marks still decide
            "cap_dsn": sum(1 for c in cap_rows if c["耐壓來源"].startswith("DSN ")),
            "cap_open": sum(1 for c in cap_rows if c["採用值"] == "未定"),
            "cap_conflict": sum(1 for c in cap_rows if c["衝突狀態"]),
            "pins_cut": cut, "pins_quoted": quoted, "pins_zero": sorted(twins, key=natkey),
            "pc": len(pc), "pc_unread": sum(1 for r in pc if parse_cap(d.value(r))[0] is None),
            "sku": dict(sorted(sku.items())),
            "sku_used": sorted(k for k in sku if k.upper() in {str(p).upper() for p in _props(cfg)}), "conductors": pcb_conductors(d, cfg)}


def lines(n: dict) -> list[str]:
    """Display lines (Traditional Chinese), one summary per side."""
    out = [f"電源區電容（PC 開頭）納入去耦證據：{'開' if n['pc_on'] else '關'}"]
    for s in (n["A"], n["B"]):
        sku = "、".join(f"{k} {v} 顆 NI" for k, v in s["sku"].items() if v)
        t = [f"BOM：{s['bom'] or '沒有'}"]
        if not s["dsn"]:
            t.append("沒有 DSN 零件屬性")
        t.append(f"電容耐壓由 DSN 補上 {s['cap_dsn']} 顆")
        t.append(f"耐壓來源衝突 {s['cap_conflict']} 顆，其中未定 {s['cap_open']} 顆（未定 = 沒有檢查，不是通過）")
        t.append(f"腳名去掉「#自己腳號」後比對角色 {s['pins_cut']} 支")
        if s["pins_zero"]:
            t.append(f"後綴只差前導零、沒有去掉 {len(s['pins_zero'])} 支：{'、'.join(s['pins_zero'][:10])}")
        if s["pc"]:
            t.append(f"PC 電容 {s['pc']} 顆，容值讀不出、不當去耦證據 {s['pc_unread']} 顆")
        t.append(f"SKU 欄位：{sku + ('（上件判斷有用 ' + '、'.join(s['sku_used']) + '）' if s['sku_used'] else '（這次沒有套用）') if sku else '有欄位、沒有標 NI' if s['sku'] else '沒有'}")
        for c in s["conductors"]:
            t.append(f"金手指 {c['refdes']} 視為電氣上存在（零件類型 {c['part_type']}；{c['third']}），上件狀態仍是不上件")
        out.append(f"{s['label']}：" + "；".join(t) + "。")
    return out


def alerts(n: dict) -> list[str]:
    """Warnings of the summary, printed in front of it (backup QA 2026-12-15): what makes findings wrong or missing."""
    out = []
    who = [s["label"] for s in (n["A"], n["B"]) if sku_open(s)]
    if who:
        out.append(f"未指定 SKU 組態（{'、'.join(who)}）：這塊板有 SKU 欄標了不上件的零件，但這次沒有指定組態，二擇一的零件全部當成上件，"
                   "雙上拉等檢查可能誤報，請依實際組態確認。")
    for s in (n["A"], n["B"]):
        if s["pins_quoted"]:
            out.append(f"腳名含反斜線（{s['label']}）：{s['pins_quoted']} 支腳名含反斜線，電源與地腳角色可能未辨識，去耦與懸空檢查不完整。")
    return out


def build(a: Design, b: Design, cfg: dict, rows_a: list[dict], rows_b: list[dict]) -> dict:
    n = {"pc_on": bool((cfg.get("netrules") or {}).get("decouple_pc", True)), "A": side(a, cfg, rows_a), "B": side(b, cfg, rows_b)}
    n["alerts"] = alerts(n)
    n["sku_alert"] = next((x for x in n["alerts"] if x.startswith("未指定 SKU")), "")      # the box on top of the review page
    n["lines"] = n["alerts"] + lines(n)
    return n
