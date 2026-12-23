"""v0.5.1 DC07: what the compare read out of the input files and how it treated them (input recognition summary).

build() runs once, at compare time; its result goes to Result.coverage["INPUT_NOTES"] and, unchanged, to the run snapshot.
Pages that open an old compare print the stored lines and never work them out again. No finding comes from here, so the
counts stay visible when a rule (CAP_RATING_CONFLICT) is switched off in the Rule pool."""
from __future__ import annotations

import re
from collections import Counter

from .. import stuffing
from ..model import Design, natkey
from ..values import parse_cap
from .drc import pcb_conductors


def _zero_twin(name: str, pin: str) -> bool:
    """VDD#A01 on pin A1: the same pin number but for leading zeros. Not cut by base_pin_name, listed here."""
    suf = name.rpartition("#")[2].upper() if "#" in name else ""
    z = lambda s: re.sub(r"(?<!\d)0+(?=\d)", "", s)  # noqa: E731
    return bool(suf) and suf != pin.upper() and z(suf) == z(pin.upper())


def needs_sku(s: dict) -> bool:
    """The DSN decides what is built, SKU columns mark parts not installed, and no column was chosen."""
    return s["dsn_decides"] and any(s["sku"].values()) and not s["sku_used"]


def power_names(d: Design, cfg: dict) -> dict[str, int]:
    """backup QA 2026-12-16 (P2): letter group -> number of parts of this board whose RefDes counts as a power part. Another company may
    name a fuse PTC1 or a photodiode PD1: the reader has to see what was taken."""
    rx = ((cfg.get("compare") or {}).get("power_parts") or {}).get("refdes_regex")
    try:
        hit = [r for r in d.parts if rx and re.match(rx, r)]
    except re.error:
        return {}
    return dict(sorted(Counter(re.match(r"[A-Z]+|.", r)[0] for r in hit).items(), key=lambda x: (-x[1], x[0])))


def side(d: Design, cfg: dict, cap_rows: list[dict]) -> dict:
    # v0.5.4: the parser restores '\NAME\' pin names (Design.pin_unquoted); the suffix count follows the same switch
    # the role matching reads (power_tree.strip_duplicate_pin_suffix): switched off, a kept suffix is not counted as cut
    strip = bool((cfg.get("power_tree") or {}).get("strip_duplicate_pin_suffix", True))
    cut = 0
    twins = []
    for k, n in d.pin_name.items():
        if strip and d.base_pin_name(k) != n:
            cut += 1
        elif _zero_twin(n, k[1]):
            twins.append(f"{k[0]}.{k[1]} {n}")
    quoted = len(d.pin_unquoted)
    pc = [r for r in d.parts if re.match(r"PC\d", r)]
    return {"label": d.label, "bom": d.bom_format if d.bom is not None else None, "dsn": bool(d.dsn_props),
            "dsn_decides": d.bom is None or d.ni_applies,      # an OrCAD BOM lists every placed part: the DSN marks still decide
            "cap_dsn": sum(1 for c in cap_rows if c["耐壓來源"].startswith("DSN ")),
            "cap_open": sum(1 for c in cap_rows if c["採用值"] == "未定"),
            "cap_conflict": sum(1 for c in cap_rows if c["衝突狀態"]),
            "pins_cut": cut, "pins_quoted": quoted, "pins_zero": sorted(twins, key=natkey),
            "pc": len(pc), "pc_unread": sum(1 for r in pc if parse_cap(d.value(r))[0] is None),
            "sku": {c: n["ni"] for c, n in d.sku_cols.items()}, "sku_used": [d.sku] if d.sku else [], "sku_how": d.sku_how,
            "sku_why": d.sku_why, "sku_open": list(d.sku_open), "not_built": len(d.ni) if d.ni_applies else None,
            "conflict": {r: list(x) for r, x in sorted(d.mark_conflict.items(), key=lambda y: natkey(y[0]))} if d.ni_applies else {},
            "unknown": dict(sorted(d.marks_unknown.items())), "growth": stuffing.growth(d, cfg),
            "value_marks": stuffing.value_marks(d, cfg), "conductors": pcb_conductors(d, cfg),
            "power": power_names(d, cfg)}


def _some(xs: list, n: int = 10) -> str:
    return "、".join(xs[:n]) + (f" 等 {len(xs)} 顆" if len(xs) > n else "")


def sku_text(s: dict) -> str:
    """What the SKU columns of one side did in this compare (one clause of its summary line)."""
    if not s["sku"]:
        return "沒有"
    marks = "、".join(f"{k} {v} 顆" for k, v in s["sku"].items() if v)
    t = f"{marks}標不上件" if marks else "有欄位、沒有標不上件"
    if not s["sku_used"]:
        return t + ("（未指定，沒有參與上件判定）" if s["dsn_decides"] else "（未指定，上件依 BOM）")
    c, how = s["sku_used"][0], stuffing.HOW[s["sku_how"]]
    return t + (f"（上件判定用 {c}，{how}）" if s["dsn_decides"] else f"（上件依 BOM，{c} 只做交叉比對，{how}）")


OPTION_MARK = " SKU option, not fitted in "          # drc.option_note: how a stored review row shows that it is one of these


def pc_line(on: bool) -> str:
    return f"電源區電容（PC 開頭）納入去耦證據：{'開' if on else '關'}"


def lines(n: dict) -> list[str]:
    """Display lines (Traditional Chinese), one summary per side."""
    out = [pc_line(n["pc_on"])]
    for s in (n["A"], n["B"]):
        t = [f"BOM：{s['bom'] or '沒有'}"]
        if not s["dsn"]:
            t.append("沒有 DSN 零件屬性")
        t.append(f"電容耐壓由 DSN 補上 {s['cap_dsn']} 顆")
        t.append(f"耐壓來源衝突 {s['cap_conflict']} 顆，其中未定 {s['cap_open']} 顆（未定 = 沒有檢查，不是通過）")
        if s["pins_quoted"]:
            t.append(f"腳名外包反斜線 {s['pins_quoted']} 支，已還原本名後比對")
        t.append(f"腳名去掉「#自己腳號」後比對角色 {s['pins_cut']} 支")
        if s["pins_zero"]:
            t.append(f"後綴只差前導零、沒有去掉 {len(s['pins_zero'])} 支：{'、'.join(s['pins_zero'][:10])}")
        if s["pc"]:
            t.append(f"PC 電容 {s['pc']} 顆，容值讀不出、不當去耦證據 {s['pc_unread']} 顆")
        if s.get("power"):
            t.append(f"位號算電源件 {sum(s['power'].values())} 顆：" + "、".join(f"{k} {v}" for k, v in s["power"].items()))
        t.append(f"SKU 欄位：{sku_text(s)}")
        if s["sku_open"]:
            t.append(f"{s['sku_used'][0]} 缺屬性或文字認不得 {len(s['sku_open'])} 顆：{_some([x['refdes'] for x in s['sku_open']])}")
        if s["conflict"]:
            t.append(f"上件標示互相矛盾 {len(s['conflict'])} 顆：{_some(list(s['conflict']))}")
        if s["unknown"]:
            t.append("認不得的上件標記，照上件處理：" + "、".join(f"{k} {v} 顆" for k, v in s["unknown"].items()))
        if vm := s.get("value_marks"):
            t.append(f"零件值寫著不上件、上件標記沒有這樣標 {len(vm)} 顆，照標記當成上件：{'、'.join(vm)}")      # all of them: the box cuts the list
        g = s["growth"]
        if g["added"] or g["removed"]:
            t.append("不上件寫法清單跟內建的不同：" + "；".join(x for x in (
                f"多了 {'、'.join(g['added'])}" if g["added"] else "", f"少了 {'、'.join(g['removed'])}" if g["removed"] else "") if x)
                + f"；標不上件 {g['now']} 顆，內建清單是 {g['default']} 顆"
                + (f"，多的是 {_some(g['more'])}" if g["more"] else "") + (f"，少的是 {_some(g['less'])}" if g["less"] else ""))
        for c in s["conductors"]:
            t.append(f"金手指 {c['refdes']} 視為電氣上存在（零件類型 {c['part_type']}；{c['third']}），上件狀態仍是不上件")
        out.append(f"{s['label']}：" + "；".join(t) + "。")
    return out


def option(findings: list) -> dict:
    """Pins that float only because SKU option resistors are not fitted (drc.option_note), read from the findings of B."""
    out = {"connector": [], "ic": []}
    for f in findings:
        if f.rule == "FLOATING_AFTER_DNP" and (f.evidence or {}).get("sku_option"):
            out[f.evidence["sku_option_pin"]] += f.pins
    return {k: sorted(v, key=natkey) for k, v in out.items()}


def option_line(n: dict) -> str:
    """The INFO rows spec R7 wants counted and listed on their own. '' when there is nothing of the kind."""
    o = n.get("option") or {}
    if not o.get("connector") and not o.get("ic"):
        return ""
    c, i = o["connector"], o["ic"]
    return (f"{n['B']['label']} 只因為選配電阻沒上件而懸空的腳：連接器腳 {len(c)} 支，已降為 INFO" + (f"（{'、'.join(c)}）" if c else "")
            + f"；IC 腳 {len(i)} 支，維持 WARN 並附說明。")


def boxes(n: dict) -> list[dict]:
    """The boxes on top of the review page, the Excel statistics and the PDF report: what the install state of this compare rests on.
    [{"level": warning | info, "title", "text"}]; wording of the mockups the owner approved on 2026-12-15."""
    out, sides = [], (("A", n["A"]), ("B", n["B"]))
    who = [f"{x} 版" for x, s in sides if needs_sku(s)]
    if who:
        out.append({"level": "warning", "title": f"尚未指定 SKU 上件組合（{'、'.join(who)}）",
                    "text": "本次 SKU 欄位未參與上件判定，可能產生實際產品不存在的上下拉衝突、去耦或連接性結果。"
                            "本報告不代表任何特定 SKU 的實際上件狀態。"})
    state = " ／ ".join(f"{x} 版 {s['sku_used'][0] if s['sku_used'] else '未指定'}" for x, s in sides)
    dsn = [(x, s) for x, s in sides if s["sku_open"] and s["dsn_decides"]]
    if dsn:
        out.append({"level": "warning", "title": f"上件組合：{state}",
                    "text": "、".join(f"{x} 版 {len(s['sku_open'])} 顆" for x, s in dsn) + "零件的上件狀態未確認，已依預設上件處理。"
                            "本次結果不是該 SKU 的正式上件審查結論。"})
    bom = [(x, s) for x, s in sides if s["sku_open"] and not s["dsn_decides"]]
    if bom:
        out.append({"level": "warning", "title": f"上件組合：{state}",
                    "text": "；".join(f"{x} 版實際上件依 BOM 判定，{len(s['sku_open'])} 顆零件讀不到 {s['sku_used'][0]}，無法完整核對這個上件組合"
                                      for x, s in bom) + "。"})
    bad = [(x, s) for x, s in sides if s["conflict"]]
    if bad:
        w = n.get("worst") or {}
        part = w.get("complete") is False                  # said by the title too: this box is what page, Excel, PDF and command line share
        out.append({"level": "warning", "title": ("檢查不完整，" if part else "") + "上件標示互相矛盾："
                                                 + "、".join(f"{x} 版 {len(s['conflict'])} 顆" for x, s in bad),
                    "text": "沒有公司 BOM 可以判斷，這些零件每條規則各取最壞的情況。"
                            + (f"矛盾的零件太多，沒有逐一試過每一種上件組合（{w['combinations']:,} 種只試了 {w['tried']} 種），"
                               "可能還有沒列出來的問題，不能當成全部檢查過。" if part else "")
                            + "本次結果不是正式上件審查結論，請先改正線路圖上的標示再重跑。"})
    # backup QA 2026-12-16 (Q4 a): the drawing says two things about these parts; next to the first box when no SKU is chosen (Codex round 4)
    vm = [(x, s["value_marks"]) for x, s in sides if s.get("value_marks")]
    if vm:
        same = len(vm) == 2 and vm[0][1] == vm[1][1]
        out.append({"level": "warning", "title": "零件值寫不上件，上件欄位沒有標不上件：" + "、".join(f"{x} 版 {len(v)} 顆" for x, v in vm),
                    "text": "照欄位當成上件，請確認是否真的上件："
                            + (_some(vm[0][1]) if same else "；".join(f"{x} 版 {_some(v, 6)}" for x, v in vm))
                            + ("。全部位號在「輸入辨識摘要」。" if any(len(v) > (10 if same else 6) for _x, v in vm) else "。")})
    a, b = (s["sku_used"][0] if s["sku_used"] else "" for _x, s in sides)
    if a != b and (a or n["B"]["sku"]) and (b or n["A"]["sku"]):
        out.append({"level": "info", "title": f"A 版 {a or '未指定'}、B 版 {b or '未指定'}", "text": "比對結果同時含改版與 SKU 差異。"})
    return out


def alerts(n: dict) -> list[str]:
    """Warnings of the summary, printed in front of it (backup QA 2026-12-15): what makes findings wrong or missing."""
    # v0.5.4: pin names wrapped in backslashes are restored by the parser, so they are no longer a warning; their number is
    # one clause of the side's own line (lines())
    return [f"{x['title']}：{x['text']}" for x in n["boxes"]]


def add_option(n: dict, findings: list) -> None:
    """option() from the findings that ask for a reply (no power parts, after the profile filter), so the line counts what the reader finds in the list."""
    n["option"] = option(findings)
    if line := option_line(n):
        n["lines"].insert(len(n["alerts"]), line)


def build(a: Design, b: Design, cfg: dict, rows_a: list[dict], rows_b: list[dict]) -> dict:
    n = {"pc_on": bool((cfg.get("netrules") or {}).get("decouple_pc", True)), "A": side(a, cfg, rows_a), "B": side(b, cfg, rows_b),
         "option": {}, "worst": stuffing.tried((a, b)), "ni_list": list(stuffing.not_populated(cfg))}
    n["boxes"] = boxes(n)
    n["sku_alert"] = "；".join(f"{x['title']}：{x['text']}" for x in n["boxes"])     # the key a v0.5.1 reader of this snapshot looks at
    n["alerts"] = alerts(n)
    n["lines"] = n["alerts"] + lines(n)
    return n
