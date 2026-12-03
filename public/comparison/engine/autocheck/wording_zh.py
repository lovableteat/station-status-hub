"""RD-readable Chinese wording of a tracking row (DISPLAY LAYER ONLY, owner decision 2026-12-03).

Why: RD could not read the tool-generated 說明 / 細節 ("net SNN_EXAMPLE_00 has only one pin ...", "named as an intentional
no-connect"). The Finding / TrackRow text is NOT changed (regression rule: title / detail stay identical, waiver keys
too); this module only renders another text for the Excel 追蹤表 and the web reply page.

Wording rules (owner + ChatGPT review 2026-12-03, docs/autocheck_wording_all_rules_20261203.md):
  說明 = 【行動標籤】which part / pin / net, what was seen. One line.
  細節 = basis -> possible cause or risk -> what to confirm -> when it can be closed. Lists come after.
  A tool guess is written as a guess (net-name prefix, pin name), never as a fact.
  RefDes / pin name / net name stay as written; everything else Chinese. Pin = "U28 第 3 腳（EN_1）".
  Tags: 請修改 = enough evidence, 請確認 = the tool cannot decide, 備查 = no reply needed. Tag != severity.

render(row) never raises: a rule without a handler, or a title the handler does not recognise, falls back to the
original text. Handlers parse the tool's own f-string titles, so a title change in a check must be mirrored here
(tests/test_wording_zh.py guards the real-data rules).
"""
from __future__ import annotations

import re

FIX, ASK, FYI = "請修改", "請確認", "備查"
RAW_HEAD = "工具明細："


def _pin(p: str, name: str = "") -> str:
    """'U28.3' + 'EN_1' -> 'U28 第 3 腳（EN_1）'."""
    ref, _, num = p.partition(".")
    name = (name or "").strip()
    return f"{ref} 第 {num} 腳" + (f"（{name}）" if name and name != num else "")


def _pins_txt(s: str) -> str:
    """'F9.1 (1), R579.2 (2)' -> 'F9 第 1 腳、R579 第 2 腳'."""
    out = []
    for m in re.finditer(r"([A-Za-z_]+\d+[A-Za-z0-9_]*\.[A-Za-z0-9_]+)(?:\s*\(([^)]*)\))?", s):
        out.append(_pin(m.group(1), m.group(2) or ""))
    return "、".join(out)


def _raw(detail: str) -> str:
    return f"\n{RAW_HEAD}{detail}" if detail else ""


def _group_ref(r, n, default: str) -> str:
    """Grouped finding (main page / PDF report list one row per group): 'C693 等 14 顆', never just 'C693'."""
    refs = list(getattr(r, "refdes", []) or [])
    if not refs:
        return default
    # a tracking row (Excel / review page) is one part of the group: refdes has one entry, keep the single name
    return f"{refs[0]} 等 {n} 顆" if n and int(n) > 1 and len(refs) > 1 else refs[0]


# I2C / control-signal texts are Chinese already but keep tool words (owner 2026-12-03 round 2: RD wording)
VOCAB = [("上件前要補 strap", "上件前要補位址設定電阻"), ("只列 strap 狀態", "只列出位址腳的接法"),
         ("庫裡還沒有位址表", "工具的位址資料還沒有這顆料"), ("料號不在 I2C 庫", "工具的 I2C 位址資料沒有這個料號"),
         ("strap", "位址設定腳"), ("segment", "段"), ("pull-up", "上拉電阻"), ("pull-down", "下拉電阻")]


def _vocab(s: str) -> str:
    for a, b in VOCAB:
        s = s.replace(a, b)
    return s


# --------------------------------------------------------------------------------------------- handlers
# each: (row) -> (tag, title, detail) or None

def _single_pin_net(r):
    m = re.fullmatch(r"net (\S+) has only one pin \((\S+?)\.(\S+) ?(.*)\)", r.title)
    if not m:
        return None
    net, ref, num, name = m.groups()
    pin = _pin(f"{ref}.{num}", name)
    if r.detail.startswith("named as an intentional"):
        return (ASK, f"{pin}沒有接到其他零件腳。",
                f"net 名 {net} 或腳名依命名慣例推測為刻意空接（這是推測）。請確認原廠規格允許這支腳空接，符合就不用修改。")
    return (ASK, f"{pin}所在的 {net} 只接了這一支腳。",
            "這條線上沒有別的零件腳。常見原因：漏畫線、net 名打錯、跨頁名字不一致；也可能是刻意空接。"
            "請確認是否漏接；刻意不接請把 net 名改成 SNN_ 或 NC_ 開頭。")


def _floating_after_dnp(r):
    m = re.fullmatch(r"(\S+?)\.(\S+) \((.*)\) floats in this build: every other part on (\S+) is DNP", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    d = re.match(r"DNP on this net: (.*?)\. Confirm", r.detail)
    dnp = d.group(1).replace(", ", "、") if d else ""
    return (ASK, f"{_pin(f'{ref}.{num}', name)}在這個 build 是空接的。",
            f"這支腳所在的 {net} 上，其他零件" + (f"（{dnp}）" if dnp else "") + "都不上件，所以這個 build 它在板上沒接任何東西。"
            "請查 datasheet 這支腳能不能空接（有些腳有內部上下拉）；不能空接的話，外部的上下拉電阻要改成上件。")


def _auto_net_name(r):
    m = re.fullmatch(r"unnamed net (\S+) \(tool-generated name\)", r.title)
    if not m:
        return None
    d = re.match(r"pins: (.*?)\. Usually", r.detail)
    pins = _pins_txt(d.group(1)) if d else ""
    return (FYI, (f"{pins}之間的線" if pins else "這條線") + f"沒有取名（OrCAD 自動命名 {m.group(1)}）。",
            "沒有 net 名本身不是電氣錯誤。若舊版這條線有名字、新版才變成沒名字，請確認不是 net 名被誤刪或斷線。")


def _cap_only_net(r):
    m = re.fullmatch(r"net (\S+) connects only capacitors \((\d+)\): no source, no load", r.title)
    if not m:
        return None
    d = re.match(r"pins: (.*?)( \(all DNP\))?\. A rail", r.detail)
    return (FYI, f"{m.group(1)} 這條線上只有 {m.group(2)} 顆電容，沒有電源、IC 或連接器。",
            "濾波電容單獨掛在電源符號上、電源在別頁或別板時會出現這種情況（2026-10-27 owner 裁定列提示）。"
            "請確認這條線的電源來源確實存在、net 名沒有打錯。"
            + (f"\n電容腳：{_pins_txt(d.group(1))}" + ("（全部不上件）" if d.group(2) else "") if d else ""))


def _two_pin_shorted(r):
    m = re.fullmatch(r"(\S+) both pins on (\S+?)( \(DNP\))?", r.title)
    if not m:
        return None
    ref, net, dnp = m.groups()
    return (ASK if dnp else FIX, f"{ref} 的兩支腳都接在 {net}，等於被自己短路" + ("（這顆不上件）。" if dnp else "。"),
            "兩腳接同一條線，兩端沒有電位差，這顆零件不起作用。請確認是刻意旁路，還是其中一邊的 net 名打錯。")


def _similar_net_names(r):
    m = re.fullmatch(r"near-identical net names: (.*)", r.title)
    if not m:
        return None
    names = m.group(1).split(" / ")
    return (ASK, "、".join(names) + " 這幾條線的名字只差大小寫或底線。",
            "線路上它們是不同的線，彼此沒有相連。如果原意是同一條，請統一名字；確實是不同的線就不用改。")


def _ground_island(r):
    m = re.fullmatch(r"ground net (\S+) has no stuffed connection to (\S+)", r.title)
    if not m:
        return None
    net, main = m.groups()
    d = re.match(r"(\d+) pins; active pins: (.*?)\. No stuffed", r.detail)
    act = ""
    if d and d.group(2) != "-":
        act = "、".join(_pin(x.split("(")[0], x.partition("(")[2].rstrip(")")) for x in d.group(2).split(", "))
    return (ASK, f"{net} 這塊地在本板沒有接到主 {main}。",
            f"{net} 上" + (f"共 {d.group(1)} 支腳" if d else "") + (f"（IC 腳：{act}）" if act else "")
            + f"，本板沒有任何上件的 0R、net-tie、bead 或 fuse 把它接到 {main}。"
            "請確認兩個地是否在 IC 內部、對板或其他方式相連，或本來就該隔離；都不是的話這塊地是浮的，要補 0R 或 net-tie。")


def _bom_netlist_mismatch(r):
    m = re.fullmatch(r"(\S+) netlist (.+?) vs BOM (.+?) \((.+)\)", r.title)
    if not m:
        return None
    ref, nl, bom, why = m.groups()
    b = re.search(r"BOM row (\d+): (\S+) ?(.*?)(?: \| (.*?))?(?: \| alternates (.*))?$", r.detail.strip().rstrip("|").strip())
    row_txt = ""
    if b:
        desc = " ".join(x for x in (b.group(3), b.group(4)) if x and x.strip()).strip(" |")
        row_txt = f"BOM 第 {b.group(1)} 列：{b.group(2)}" + (f"（{desc}）" if desc else "")
        if b.group(5):
            row_txt += f"，替代料 {b.group(5)}"
        row_txt += "。"
    if why.startswith("symbol MPN not in BOM"):
        return (ASK, f"{ref} 線路圖上寫的 {nl} 不是料號，工具沒辦法跟 BOM 的料 {bom} 比對。",
                f"線路圖符號只寫了 {nl}（推測是圖庫通稱，不是製造商料號），所以工具無法確認 BOM 上的料就是這個符號。"
                "這不代表用錯料。" + row_txt + "請確認 BOM 這顆料的規格、腳位、封裝與線路圖符號一致，一致就可以結案。")
    kind = {"inductance": "電感值", "capacitance": "電容值", "resistance": "電阻值", "voltage": "耐壓",
            "type": "零件種類"}.get(why, why)
    return (ASK, f"{ref} 線路圖寫 {nl}，BOM 的料是 {bom}，兩邊不一樣（{kind}）。",
            row_txt + "請確認實際要用哪一個，再把另一份文件改成一致（也可能是兩份文件版本不同）。")


def _bom_mpn_not_found(r):
    m = re.fullmatch(r"(\S+) symbol MPN (\S+) not among BOM main/alternates", r.title)
    if not m:
        return None
    d = re.match(r"BOM main (\S+): (.*)", r.detail)
    return (ASK, f"{m.group(1)} 線路圖上寫 {m.group(2)}，但 BOM 的主料和替代料都不是這顆。",
            (f"BOM 主料：{d.group(1)}（{d.group(2).replace(' | ', '，')}）。" if d else "")
            + "可能是線路圖符號沿用舊料號。請確認 BOM 實際的料在功能、電氣規格、腳位與封裝上都與符號相容。")


def _bom_value_mismatch(r):
    m = re.fullmatch(r"(\S+) schematic (.+?) vs BOM (.+?)(?: \(([a-z/]+)\))?", r.title)
    if not m:
        return None
    ref, val, desc, bad = m.groups()
    bad = (bad or "").replace("capacitance", "容值").replace("voltage", "耐壓").replace("/", "、")
    return (ASK, f"{ref} 線路圖寫 {val}，BOM 的料是 {desc}" + (f"（{bad}不同）。" if bad else "。"),
            "請確認實際上件的值，再把另一份文件改成一致（也可能是兩份文件版本不同）。" + _raw(r.detail))


def _bom_ref_not_in_netlist(r):
    m = re.fullmatch(r"(\S+) is in BOM \((.+)\) but not in the netlist", r.title)
    if not m:
        return None
    return (ASK, f"BOM 列了 {m.group(1)}（{m.group(2)}），但這次讀到的線路圖資料裡沒有這顆。",
            "BOM 和線路圖可能不是同一版，或位置號打錯。請確認後修正其中一份。" + _raw(r.detail))


def _bom_ni_conflict(r):
    m = re.fullmatch(r"(\S+) marked (\S+?)=(\S+) on the schematic but listed in the BOM \((.+)\)", r.title)
    if m:
        return (ASK, f"{m.group(1)} 線路圖上標不上件（{m.group(3)}），但 BOM 有列這顆（{m.group(4)}）。",
                "兩份文件對要不要上件說法不同。工具目前以 BOM 為準當作上件。請確認這次組裝實際要不要上件，並修正其中一份。")
    m = re.fullmatch(r"(\S+) not in the BOM but the schematic marks it (\S+?)=(\S+) \(not NI\)", r.title)
    if m:
        return (ASK, f"{m.group(1)} 不在 BOM 裡，但線路圖沒有標不上件（標的是 {m.group(3)}）。",
                "兩份文件對要不要上件說法不同。工具目前以 BOM 為準當作不上件。請確認是 BOM 漏列，還是線路圖應該標 NI。")
    return None


def _tie_between_rails(r):
    m = re.fullmatch(r"(\S+) ties (\S+) \(([\d.]+) V\) to (\S+) \(([\d.]+) V\)", r.title)
    if not m:
        return None
    ref, n1, v1, n2, v2 = m.groups()
    guess = "legacy prefix" in r.detail
    return (ASK if guess else FIX, f"{ref} 把 {n1}（{v1}V）和 {n2}（{v2}V）接在一起。",
            "這顆是上件的 0R / bead / fuse。若兩端確實是不同電壓且同時有電，等於兩個電源直接短路。"
            + ("電壓是從 net 名推出來的，尚未驗證，請先確認實際電壓。" if guess else "")
            + "請確認這顆是否應該不上件，或其中一端的 net 名接錯。")


def _cap_row(detail: str):
    """tracking's per-capacitor detail: 'value | n1 v1 V / n2 v2 V | rated X V, stress Y V, required Z V | verdict'."""
    m = re.match(r"(.*?) \| (\S+) (\S+) V / (\S+) (\S+) V \| rated (\S+) V, stress (\S+) V, required (\S+) V", detail)
    return m.groups() if m else None


def _mlcc_derating(r):
    m = re.fullmatch(r"(?:(\d+) x|(\S+)) ([\d.]+) V MLCC on ([\d.]+) V \(required >= ([\d.]+) V\)( \[DNP\])?", r.title)
    if not m:
        return None
    n, ref, rated, stress, need, dnp = m.groups()
    ref = ref or _group_ref(r, n, "這顆電容")
    c = _cap_row(r.detail)
    where = f"這顆（{c[0]}）跨在 {c[1]} 與 {c[3]} 之間，兩端壓差 {stress}V。" if c else ""
    weak = r.severity != "ERROR" or "未驗證" in r.detail or "legacy" in r.detail
    return (ASK if weak or dnp else FIX,
            f"{ref} 是 {rated}V 的 MLCC，兩端壓差 {stress}V，不符合降額規則（規則要 {need}V 以上）" + ("，這顆不上件。" if dnp else "。"),
            f"依 AutoCheck 規則 A（owner 2026-10-08 定案：額定約為工作電壓 2 倍，取常用規格），{stress}V 要用 {need}V 以上的料。"
            "這是降額不足，不是已經超過額定電壓。" + where
            + (f"同樣情況共 {n} 顆。" if n else "")
            + ("工作電壓是從 net 名推出來的或這條線沒有電源來源，尚未驗證，請先確認兩端實際壓差。" if weak else "")
            + f"確實是 {stress}V 的話，請換成 {need}V 以上的料。")


def _non_mlcc_ratio(r):
    m = re.fullmatch(r"(?:(\d+) x|(\S+)) non-MLCC ([\d.]+) V at ([\d.]+) V \((\d+)% of rating\)( \[DNP\])?", r.title)
    if not m:
        return None
    n, ref, rated, stress, pct, dnp = m.groups()
    ref = ref or _group_ref(r, n, "這顆電容")
    return (FYI, f"{ref} 是 {rated}V 的非 MLCC 電容（電解 / polymer / 鉭質），用在 {stress}V 上，用到額定的 {pct}%" + ("，這顆不上件。" if dnp else "。"),
            "這類電容公司還沒有訂降額規則，只列出比例供參考，不判對錯。" + (f"同樣情況共 {n} 顆。" if n else "")
            + "請依該料 datasheet 的降額建議自行判斷。")


def _cap_no_rating(r):
    m = re.fullmatch(r"(\S+) rated voltage not found \((.*)\)", r.title)
    if not m:
        return None
    return (ASK, f"{m.group(1)} 的額定電壓讀不到（線路圖上只寫 {m.group(2)}）。",
            "零件值和 BOM 描述都沒有寫耐壓，所以這顆的耐壓沒有檢查。這是資料不足，不代表電容有問題。"
            "請在零件值補上耐壓後重跑，或自行對照料號規格確認。")


def _cap_unresolved(r):
    m = re.fullmatch(r"(\d+) capacitors not checked: (\d+) net voltages unknown", r.title)
    if m:
        return (ASK, f"有 {m.group(1)} 顆電容的耐壓沒有檢查，因為 {m.group(2)} 條線的電壓不明。",
                "工具從 net 名推不出這些線的電壓，所以上面的電容耐壓都還沒檢查，不代表已經通過。"
                "請在 rail_map_todo.csv 填上電壓後重跑；沒填的線，每條另有一列提示。")
    m = re.fullmatch(r"(\S+): voltage unknown, (\d+) capacitor\(s\) not checked", r.title)
    if m:
        d = re.match(r"caps: (.*?)\. Fill", r.detail)
        caps = d.group(1).replace(", ", "、") if d else ""
        return (FYI, f"{m.group(1)} 的電壓不明，上面 {m.group(2)} 顆電容" + (f"（{caps}）" if caps else "") + "的耐壓沒有檢查。",
                "請到 rail_map_todo.csv 填上這條線的最高電壓後重跑。訊號線也可能需要耐壓檢查；"
                "確定電壓很低、電容耐壓明顯足夠時才可以不填。")
    return None


def _conn_txt(s: str) -> str:
    """'VS28.1=AGND, VS28.2=GND' -> 'VS28 第 1 腳 = AGND、VS28 第 2 腳 = GND'."""
    out = []
    for x in s.split(", "):
        p, _, net = x.partition("=")
        out.append(f"{_pin(p)} = {net}" if net else x)
    return "、".join(out)


def _part_removed(r):
    m = re.fullmatch(r"(\S+) removed from schematic", r.title)
    if not m:
        return None
    d = re.match(r"(.*?) \((.*?)\); was connected: (.*)", r.detail)
    return (ASK, f"新版拿掉了 {m.group(1)}" + (f"（{d.group(1)}）。" if d and d.group(1) else "。"),
            "它原本接的線可能因此斷開，請確認這是刻意的，並列在 change list。"
            + (f"\n舊版接到：{_conn_txt(d.group(3))}" if d else ""))


def _part_added(r):
    m = re.fullmatch(r"(\S+) added to schematic", r.title)
    if not m:
        return None
    d = re.match(r"(.*?) \((.*?)\); connected: (.*)", r.detail)
    return (ASK, f"新版多了 {m.group(1)}" + (f"（{d.group(1)}）。" if d and d.group(1) else "。"),
            "請確認這項新增有列在 change list。" + (f"\n接到：{_conn_txt(d.group(3))}" if d else ""))


def _stuff_changed(r):
    m = re.search(r"(stuffed -> DNP|DNP -> stuffed)", r.title)
    if not m:
        return None
    to_dnp = m.group(1) == "stuffed -> DNP"
    ref = r.refdes[0] if r.refdes else ""
    d = re.match(r"(?:\S+: )?(.*?); BOM [AB]: (\S+) (.*)", r.detail)
    n = re.search(r": (\d+) part\(s\)", r.title)
    many = bool(n) and int(n.group(1)) > 1 and len(r.refdes or []) > 1
    who = _group_ref(r, n.group(1), ref) if many else ref + (f"（{d.group(1)}）" if d and d.group(1) else "")
    return (ASK, who + ("從上件改成不上件。" if to_dnp else "從不上件改成上件。"),
            "請確認這項變更在 change list。"
            + (f"同一頁同方向共 {n.group(1)} 顆一起變，可能是同一項設計變更，請一起確認。" if many else "")
            + (f"\nBOM 料：{d.group(2)} {d.group(3)}" if d and not many else ""))


_SYM_LINE = r"(\S+) (.+?) -> (.+?) \| (.*?)(?: \[(\w+)\])?"


def _sym_line_zh(m) -> str:
    ref, va, vb, bits, kind = m.groups()
    down = re.search(r"rated voltage DOWN (\S+) -> (\S+)", bits)
    return f"{ref}：{va} → {vb}" + ("（耐壓變低）" if down else "") + ("（只是寫法不同）" if kind == "cosmetic" else "")


def _part_symbol_changed(r):
    ref = r.refdes[0] if r.refdes else ""
    refs = list(r.refdes or [])
    g = re.fullmatch(r"p(\S+) (.*): (\d+) symbol/value change\(s\)", r.title)
    if g and len(refs) > 1:     # grouped finding (main page / PDF report): one line per part
        lines = [_sym_line_zh(m) for m in (re.fullmatch(_SYM_LINE, x.strip()) for x in r.detail.splitlines()) if m]
        down = sum("耐壓變低" in x for x in lines)
        return (ASK, f"第 {g.group(1)} 頁（{g.group(2)}）有 {g.group(3)} 顆零件的值或符號變更（{'、'.join(refs[:3])}"
                + (" 等" if len(refs) > 3 else "") + "）" + (f"，其中 {down} 顆耐壓變低。" if down else "。"),
                "請對照 change list 和 BOM，確認新的值、耐壓與封裝都符合設計。"
                + ("\n" + "\n".join(lines) if lines else _raw(r.detail)))
    line = r.detail
    m = re.match(rf"{re.escape(ref)} (.+?) -> (.+?) \| (.*?)(?: \[(\w+)\])?$", line) if ref else None
    if m:
        va, vb, bits, kind = m.groups()
        down = re.search(r"rated voltage DOWN (\S+) -> (\S+)", bits)
        fp = re.search(r"footprint (\S+) -> (\S+?)(?:;|$)", bits)
        return (ASK, f"{ref} 的值從 {va} 改成 {vb}" + ("（耐壓變低）。" if down else "。"),
                "請對照 change list 和 BOM，確認新的值、耐壓與封裝都符合設計。"
                + (f"耐壓從 {down.group(1)} 降到 {down.group(2)}，請確認仍符合耐壓規則。" if down else "")
                + (f"封裝也從 {fp.group(1)} 改成 {fp.group(2)}。" if fp else "")
                + ("只是寫法不同，數值相同。" if kind == "cosmetic" else ""))
    if ref:
        return (ASK, f"{ref} 的符號或封裝有變更。", "請對照 change list 和 BOM 確認。" + _raw(r.detail))
    return None


def _bom_pn_changed(r):
    m = re.search(r"main PN (\S+) -> (\S+)", r.title)
    if not m:
        return None
    ref = r.refdes[0] if r.refdes else ""
    a = re.search(r"^A: (.*)$", r.detail, re.M)
    b = re.search(r"^B: (.*)$", r.detail, re.M)
    n = re.match(r"(\d+) parts:", r.title)
    if "same description" in r.detail:
        tag, why = FYI, "料的規格描述相同，推測只是換供應商。"
    elif "approved alternate" in r.detail:
        tag, why = FYI, "新的主料原本就是舊版核准的替代料。"
    else:
        tag, why = ASK, "料的規格描述不一樣，不只是換供應商，請確認這是刻意的設計變更。"
    who = _group_ref(r, n.group(1), ref) if n else ref
    return (tag, f"{who} 的 BOM 料號從 {m.group(1)} 換成 {m.group(2)}。",
            why + (f"同樣變更共 {n.group(1)} 顆。" if n else "")
            + (f"\n舊：{a.group(1).replace(' | ', '，')}" if a else "") + (f"\n新：{b.group(1).replace(' | ', '，')}" if b else ""))


def _bom_alt_changed(r):
    ref = r.refdes[0] if r.refdes else ""
    d = re.match(r"added (.*?); removed (.*)", r.detail)
    return (FYI, f"{ref} 核准的替代料清單有增減。",
            "主料沒變，只是替代料不同。" + (f"\n新增：{d.group(1)}\n移除：{d.group(2)}" if d else ""))


def _net_renamed(r):
    m = re.fullmatch(r"net (\S+) renamed to (\S+?)( \(auto-generated name!\))?", r.title)
    if not m:
        return None
    na, nb, auto = m.groups()
    same = "identical membership" in r.detail
    if auto:
        return (ASK, f"{na} 這條線在新版變成沒有名字（OrCAD 自動命名 {nb}）。",
                "可能是 net 名被誤刪。請確認，並把名字補回去。")
    if same:
        return (FYI, f"{na} 這條線改名為 {nb}，接的腳完全沒變。", "單純改名不影響電氣。請確認在 change list。")
    return (ASK, f"{na} 這條線改名為 {nb}，而且接的腳也有變。", "請連同這條線上其他腳位變更的項目一起對照 change list。")


def _pin_swap(r):
    ref = r.refdes[0] if r.refdes else ""
    m = re.fullmatch(r"(\S+) pins swapped between (\S+) / (\S+) \(electrically equivalent\)", r.title)
    if m:
        return (FYI, f"{m.group(1)} 兩支腳接的線對調（{m.group(2)} ↔ {m.group(3)}），電氣上沒有差別。",
                "這是沒有極性的兩腳零件，翻面不影響功能，只列出備查。")
    m = re.fullmatch(r"(\S+) pins (\S+) and (\S+) swapped nets \((\S+) <-> (\S+)\)", r.title)
    if m:
        return (ASK, f"{m.group(1)} 的第 {m.group(2)} 腳和第 {m.group(3)} 腳接的線對調了（{m.group(4)} ↔ {m.group(5)}）。",
                "如果不是刻意改的，可能是符號或腳位定義錯。請對照 datasheet 腳位圖。")
    return None


def _net_split(r):
    m = re.fullmatch(r"net (\S+) split: (\d+) pin\(s\) now on (\S+?)( \(auto-generated net name\))?", r.title)
    if not m:
        return None
    na, n, nb, auto = m.groups()
    d = re.match(r"pins: (.*?)(?:\npins remaining on \S+: (.*))?$", r.detail, re.S)
    moved = _pins_txt(d.group(1)) if d else ""
    left = _pins_txt(d.group(2)) if d and d.group(2) else ""
    return (ASK, f"原本在 {na} 上的 {n} 支腳" + (f"（{moved}）" if moved else "") + "，新版改接到"
            + ("一條沒有名字的線" if auto else nb) + "。",
            (f"留在 {na} 上的只剩：{left}。" if left else "")
            + "可能是刻意改線，也可能是線被刪或 net 名打錯造成斷開，請對照 change list。")


def _net_merged(r):
    m = re.fullmatch(r"net (\S+) merged into (\S+?)( \(auto-generated net name\))?", r.title)
    if not m:
        return None
    return (ASK, f"舊版 {m.group(1)} 這條線上的腳，新版全部併入 {m.group(2)}。",
            "可能是刻意合併，也可能是 net 名打錯造成兩條訊號相連。請對照 change list。")


def _pin_moved(r):
    m = re.fullmatch(r"(\d+) pin\(s\) moved (\S+) -> (\S+?)( \(auto-generated net name\))?", r.title)
    if not m:
        return None
    n, na, nb, auto = m.groups()
    d = re.match(r"pins: (.*)", r.detail)
    pins = _pins_txt(d.group(1)) if d else ""
    return (ASK, (pins or f"{n} 支腳") + f"從 {na} 改接到" + ("一條沒有名字的線。" if auto else f" {nb}。"),
            "請確認這是刻意的改線，並列在 change list。")


def _pin_disconnected(r):
    m = re.fullmatch(r"(\S+?)\.(\S+) \((.*)\) no longer connected \(was (\S+)\)", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    return (ASK, f"{_pin(f'{ref}.{num}', name)}舊版接 {net}，新版沒有接任何線。", "請確認這條連線是刻意拿掉的。")


def _pin_connected(r):
    m = re.fullmatch(r"(\S+?)\.(\S+) \((.*)\) newly connected to (\S+)", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    return (ASK, f"{_pin(f'{ref}.{num}', name)}舊版沒接，新版接到 {net}。", "請確認這項新接線在 change list。")


def _pin_isolated(r):
    m = re.fullmatch(r"(\S+?)\.(\S+) \((.*)\) lost every connection: (.*)", r.title)
    if not m:
        return None
    ref, num, name, _ = m.groups()
    d = re.match(r"old companions: (.*?)(?: \.\.\.)?(?:\n|$)", r.detail)
    return (FIX if r.severity == "ERROR" else ASK,
            f"{_pin(f'{ref}.{num}', name)}舊版有接到其他零件，新版它那條線上只剩它自己。",
            "這支腳現在等於斷線。請對照舊版把連線補回來，或確認是刻意斷開。"
            + (f"\n舊版接到：{_pins_txt(d.group(1))}" if d else ""))


def _od(r):
    t, rule = r.title, r.rule
    m = re.match(r"open-drain (\S+): (.*)", t)
    if not m:
        return None
    kn, rest = m.groups()
    od = re.match(r"open-drain pins: (.*?)\. ", r.detail)
    pins = _pins_txt(od.group(1).replace(" ", " (", 1)) if False else ""
    if od:
        pins = "、".join(_pin(x.split(" ")[0], " ".join(x.split(" ")[1:])) for x in od.group(1).split(", "))
    maybe = "Only pin names like" in r.detail
    basis = (f"這條線接 {pins}。" if pins else "") + ("光看腳名無法判定是不是 open-drain，常見其實是推挽訊號的輸入腳。" if maybe
                                                   else "依腳名推測是 open-drain 輸出。")
    if rule == "OD_PULLUP_OFFBOARD":
        v = re.match(r"no pull-up on this board, leaves via (.*)", rest)
        via = "、".join(_pin(x.split(" ")[0], " ".join(x.split(" ")[1:])) for x in v.group(1).split(", ")) if v else ""
        return (ASK, f"{kn} 在本板沒有上拉電阻，並經 {via} 接到對板。",
                basis + "若驅動端是 open-drain，請確認對板有上拉；若是推挽輸出就不需要。" + _raw(r.detail))
    if rule == "OD_NO_PULLUP":
        return (ASK, f"{kn} 在這個 build 沒有有效的上拉。",
                basis + "open-drain 沒有上拉就輸出不了高電位。請確認輸出型態；確實是 open-drain 就要補上拉或把上拉改成上件。"
                + _raw(r.detail))
    if rule == "OD_PULLUP_UNKNOWN":
        v = re.match(r"pull-up rail voltage unknown \((.*)\)", rest)
        if v:
            return (ASK, f"{kn} 的上拉接到 {v.group(1)}，但工具不知道那條電源是幾伏。",
                    basis + "所以這條線的高電位沒有檢查。請在 rail_map.csv 填上電壓後重跑。" + _raw(r.detail))
        if rest.startswith("pull-up value not understood"):
            return (ASK, f"{kn} 有上拉電阻，但工具讀不懂它的阻值寫法。",
                    basis + "所以這條線的電位沒有檢查。請把零件值寫成 10K、4.7K 這類格式。" + _raw(r.detail))
        v = re.match(r"pulled through a resistor to (.*?), which leaves via (.*)", rest)
        if v:      # only this exact title says the pull-up source is off-board (Codex P1 2026-12-03: never guess a topology)
            return (ASK, f"{kn} 經電阻接到 {v.group(1).replace(', ', '、')}，那條線經 {v.group(2).replace(', ', '、')} 出板，上拉電源在對板。",
                    basis + "請確認對板的上拉電源與電壓。" + _raw(r.detail))
        return None
    if rule == "OD_PULLUP_STRONG":
        v = re.match(r"pull-up (\S+) below Rp\(min\) (\S+) at ([\d.]+) V", rest)
        if v:
            return (ASK, f"{kn} 的上拉電阻合計 {v.group(1)}，小於 {v.group(3)}V 時的建議最小值 {v.group(2)}。",
                    "上拉太強，驅動端可能拉不到夠低的電位（以 VOL 0.4V、IOL 3mA 計算）。"
                    "請確認驅動 IC 的吸電流能力，或加大電阻、拿掉重複的上拉。" + _raw(r.detail))
    return None


def _strap(r):
    m = re.fullmatch(r"strap (.*): pull-up and pull-down both stuffed on (\S+)", r.title)
    if not m:
        return None
    return (FIX, f"{m.group(2)} 這支設定腳的上拉和下拉電阻同時上件。",
            "設定腳同時被拉高和拉低，電位落在中間，設定值不確定。請留一邊、另一邊改不上件。"
            "若 datasheet 規定用分壓設定，請告知工具負責人排除這支腳。" + _raw(r.detail))


def _pullup_overvolt(r):
    m = re.fullmatch(r"(\S+) pulled to ([\d.]+) V, above the supply of (.*)", r.title)
    if not m:
        return None
    return (ASK, f"{m.group(1)} 被拉到 {m.group(2)}V，高於接收它的 IC 電源：{m.group(3).replace(' V)', 'V)')}。",
            "可能超過接收腳的耐壓。請查 datasheet 這支腳是否耐壓（例如 5V tolerant）；不是的話請改上拉到接收端的電源。"
            + _raw(r.detail))


def _pullup_backpower(r):
    m = re.fullmatch(r"(\S+) pulled up to (\S+) \((\S+)\) but (\S+) runs on (\S+) \((\S+)\)( \[domains guessed\])?", r.title)
    if not m:
        return None
    kn, rail, _, ref, sup, _, guess = m.groups()
    # guessed domains still need the RD to confirm the sequence: 請確認, never 備查 (Codex P2 2026-12-03)
    return (ASK, f"{kn} 上拉到 {rail}，接收它的 {ref} 用的是較晚上電的 {sup}。",
            f"{ref} 沒電時，電流可能經這支腳倒灌進 IC。" + ("上電順序是從電源名稱推測的，尚未確認。" if guess else "")
            + f"請確認實際上電順序，以及 {ref} 這支腳是否允許。" + _raw(r.detail))


def _decouple(r):
    m = re.fullmatch(r"supply net (\S+): no built capacitor", r.title)
    if m:
        return (ASK, f"{m.group(1)} 供電給 IC，但這條電源上沒有任何上件的電容。",
                "請依 IC datasheet 的建議補去耦電容，或確認是否有電容被設成不上件。" + _raw(r.detail))
    m = re.fullmatch(r"supply net (\S+): caps present but none in (\S+)\.\.(\S+)", r.title)
    if m:
        return (FYI, f"{m.group(1)} 這條 IC 電源只有大電容，沒有 {m.group(2)} 到 {m.group(3)} 的小電容。",
                "高頻雜訊通常靠小電容濾，但容值大小不能單獨決定去耦效果。請依 datasheet 確認去耦配置；沒有特別要求時，常見做法是加一顆 0.1µF。" + _raw(r.detail))
    return None


def _pullup_double(r):
    m = re.fullmatch(r"(\S+): (\d+) built pull-ups \((.*?)\)(.*)", r.title)
    if not m:
        return None
    return (ASK, f"{m.group(1)} 同時有 {m.group(2)} 顆上件的上拉電阻（接到 {m.group(3).replace(', ', '、')}）。",
            "接到不同電源時，可能有電流從一個電源流到另一個；接同一個電源則是合成阻值變小、電流變大。多顆上拉也可能是刻意設計。請確認合成阻值與電源是否合理，不需要的改成不上件。"
            + ("電壓或上電順序工具未驗證。" if m.group(4).strip() else "") + _raw(r.detail))


def _fet(r):
    m = re.fullmatch(r"(\S+) (\S+): Vg (\S+) / Vs (\S+) / Vgs (\S+)", r.title)
    title = r.title
    if m:
        ref, part, vg, vs, vgs = m.groups()
        q = lambda v: "算不出來" if "?" in v else v  # noqa: E731
        title = f"{ref}（{part}）閘極電壓 Vg {q(vg)}、源極 Vs {q(vs)}、Vgs {q(vgs)}。"
    return (FYI, title, "工具只算電阻分壓，不知道 FET 的 Vth 與型式，這張表只供對照 datasheet 的 Vgs 規格，不判對錯。"
            + ("算不出來的通常是閘極由 IC 驅動，請依驅動電路與 datasheet 自行確認 Vgs。" if "?" in r.title else "")
            + "\n" + r.detail)


HANDLERS = {
    "SINGLE_PIN_NET": _single_pin_net, "FLOATING_AFTER_DNP": _floating_after_dnp, "AUTO_NET_NAME": _auto_net_name,
    "CAP_ONLY_NET": _cap_only_net, "TWO_PIN_SHORTED": _two_pin_shorted, "SIMILAR_NET_NAMES": _similar_net_names,
    "GROUND_ISLAND": _ground_island, "BOM_NETLIST_MISMATCH": _bom_netlist_mismatch,
    "BOM_MPN_NOT_FOUND": _bom_mpn_not_found, "BOM_VALUE_MISMATCH": _bom_value_mismatch,
    "BOM_REF_NOT_IN_NETLIST": _bom_ref_not_in_netlist, "BOM_NI_CONFLICT": _bom_ni_conflict,
    "TIE_BETWEEN_RAILS": _tie_between_rails, "MLCC_DERATING": _mlcc_derating, "NON_MLCC_RATIO": _non_mlcc_ratio,
    "CAP_NO_RATING": _cap_no_rating, "CAP_UNRESOLVED": _cap_unresolved, "PART_REMOVED": _part_removed,
    "PART_ADDED": _part_added, "STUFF_CHANGED": _stuff_changed, "PART_SYMBOL_CHANGED": _part_symbol_changed,
    "BOM_PN_CHANGED": _bom_pn_changed, "BOM_ALT_CHANGED": _bom_alt_changed, "NET_RENAMED": _net_renamed,
    "PIN_SWAP_EQUIV": _pin_swap, "PINS_SWAPPED": _pin_swap, "NET_SPLIT": _net_split, "NET_MERGED": _net_merged,
    "PIN_MOVED": _pin_moved, "PIN_DISCONNECTED": _pin_disconnected, "PIN_CONNECTED": _pin_connected,
    "PIN_ISOLATED": _pin_isolated, "OD_PULLUP_OFFBOARD": _od, "OD_NO_PULLUP": _od, "OD_PULLUP_UNKNOWN": _od,
    "OD_PULLUP_STRONG": _od, "STRAP_PU_PD_BOTH": _strap, "PULLUP_OVERVOLT": _pullup_overvolt,
    "PULLUP_BACKPOWER": _pullup_backpower, "DECOUPLE_MISSING": _decouple, "DECOUPLE_NO_SMALL": _decouple,
    "PULLUP_DOUBLE": _pullup_double, "FET_GATE_LEVEL": _fet,
}

# rules whose text is already Chinese: only the action tag is added
TAG_ONLY = {"NET_SHORTED": None, "CTRL_PULL_NONE": ASK, "I2C_ADDR_CONFLICT": ASK, "I2C_ADDR_RESERVED": ASK,
            "I2C_PU_DUPLICATE": ASK, "I2C_NO_PULLUP": ASK, "I2C_SDA_SPLIT": ASK, "I2C_ADDR_PIN_FLOAT": ASK,
            "I2C_ADDR_UNRESOLVED": ASK, "I2C_ADDR_PART_DIFF": ASK, "I2C_LIB_MISSING": FYI,
            "I2C_DECLARED_MISMATCH": ASK, "I2C_UNDECLARED_DEVICE": ASK, "I2C_SECOND_SOURCE_UNCHECKED": FYI}


def parts(row) -> tuple[str, str, str]:
    """(標籤, 說明 without the tag, 細節). Tag "" when the row is not recognised (text = the tool's own); never raises."""
    title, detail = getattr(row, "title", "") or "", getattr(row, "detail", "") or ""
    rule = getattr(row, "rule", "")
    try:
        if rule in HANDLERS:
            got = HANDLERS[rule](row)
            if got:
                return got
        elif rule in TAG_ONLY:
            t = TAG_ONLY[rule] or (FIX if getattr(row, "severity", "") == "ERROR" else ASK)
            return t, _vocab(title), _vocab(detail)
    except Exception:  # noqa: BLE001  (display only: a wording bug must never break a report)
        pass
    return "", title, detail


def render(row, tag: bool = True) -> tuple[str, str]:
    """(說明, 細節) for display, 說明 prefixed with 【tag】. Falls back to the row's own text; never raises."""
    t, zt, zd = parts(row)
    return (f"【{t}】{zt}" if tag and t else zt), zd


def display(row, cfg: dict | None) -> tuple[str, str, str]:
    """(標籤, 說明, 細節) honouring config wording: mode raw -> ("", tool title, tool detail); tag false -> no tag."""
    zh, tag = enabled(cfg)
    if not zh:
        return "", getattr(row, "title", "") or "", getattr(row, "detail", "") or ""
    t, zt, zd = parts(row)
    return (t if tag else ""), zt, zd


# short Chinese labels for table cells (GPT round 2: INFO = 提示, it is NOT "沒問題"; the tag says whether RD must act)
SEV_SHORT = {"ERROR": "錯誤", "WARN": "警告", "INFO": "提示"}
STATUS_SHORT = {"NEW": "新增", "EXISTING": "舊版就有", "CHANGE": "改版差異"}
TAG_ORDER = {FIX: 0, ASK: 1, FYI: 2, "": 3}


def rule_name(rule: str) -> str:
    """Chinese rule name from rules_zh (falls back to the rule code)."""
    try:
        from .rules_zh import RULES
        return RULES[rule][2] if rule in RULES else rule
    except Exception:  # noqa: BLE001
        return rule


def enabled(cfg: dict | None) -> tuple[bool, bool]:
    """(use zh wording, add the action tag) from config wording.mode / wording.tag."""
    w = ((cfg or {}).get("wording") or {})
    return str(w.get("mode", "zh")).lower() != "raw", bool(w.get("tag", True))
