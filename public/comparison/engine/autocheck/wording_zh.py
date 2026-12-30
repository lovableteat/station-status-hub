"""RD-readable Chinese wording of a tracking row (DISPLAY LAYER ONLY, owner decision 2026-12-03).

Why: RD could not read the tool-generated 說明 / 細節 ("net SNN_GPIO_00 has only one pin ...", "named as an intentional
no-connect"). The Finding / TrackRow text is NOT changed (regression rule: title / detail stay identical, waiver keys
too); this module only renders another text for the Excel 追蹤表 and the web reply page.

Wording rules (owner + ChatGPT review 2026-12-03, docs/autocheck_wording_all_rules_20261203.md):
  說明 = 【行動標籤】which part / pin / net, what was seen. One line.
  細節 = basis -> possible cause or risk -> what to confirm -> when it can be closed. Lists come after.
  A tool guess is written as a guess (net-name prefix, pin name), never as a fact.
  RefDes / pin name / net name stay as written; everything else Chinese. Pin = "U280 第 3 腳（NIC_1）".
  Tags: 請修改 = enough evidence, 請確認 = the tool cannot decide, 備查 = no reply needed. Tag != severity.

render(row) never raises: a rule without a handler, or a title the handler does not recognise, falls back to the
original text. Handlers parse the tool's own f-string titles, so a title change in a check must be mirrored here
(tests/test_wording_zh.py guards the real-data rules).
"""
from __future__ import annotations

import re

from .findings import ABOUT

FIX, ASK, FYI = "請修改", "請確認", "備查"
RAW_HEAD = "工具明細："


def _pin(p: str, name: str = "") -> str:
    """'U280.3' + 'NIC_1' -> 'U280 第 3 腳（NIC_1）'."""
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
    m = re.fullmatch(r"(\S+?)\.(\S+?)(?: \((.*)\))? floats in this build: every other part on (\S+) is DNP", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    d = re.match(r"DNP on this net: (.*?)\. Confirm", r.detail)
    dnp = d.group(1).replace(", ", "、") if d else ""
    o = re.search(r" SKU option, not fitted in (\S+): (.*)\.$", r.detail)
    if o:            # v0.5.2 (spec DC06 / DC10): every part left out is a resistor that another SKU installs
        opts = "；".join(f"{m.group(1)} 在 {m.group(2).replace('/', '、')} 上件" for m in re.finditer(r"(\S+) is installed in ([^;]+)", o.group(2)))
        head = f"{_pin(f'{ref}.{num}', name)}線有拉，但這條線上其他零件在 {o.group(1)} 都不上件（選配未上件）。"
        if r.severity == "INFO":
            return (FYI, head, f"這支連接器腳所在的 {net} 上，其他零件都是選配電阻：{opts}。{o.group(1)} 沒有選這個功能，所以這支腳在這個組態沒有接到任何零件，"
                    "列出來供參考。請順手確認這個組態本來就不用這支腳。")
        return (ASK, head, f"這支腳所在的 {net} 上，其他零件都是選配電阻：{opts}。所以在 {o.group(1)} 這支腳沒有接到任何零件。"
                "請查 datasheet 這支腳能不能這樣不接（有些腳有內部上下拉）；不能的話，這個組態也要有對應的上下拉。")
    return (ASK, f"{_pin(f'{ref}.{num}', name)}線有拉，但這條線上其他零件都不上件。",
            f"這支腳所在的 {net} 上，其他零件" + (f"（{dnp}）" if dnp else "") + "在這個 build 都不上件，所以線路圖上看得到線，板子上這支腳卻沒有接到任何零件。"
            "請查 datasheet 這支腳能不能這樣不接（有些腳有內部上下拉）；不能的話，外部的上下拉電阻要改成上件。")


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
    if "every pin is a fixing pin on the no-connect net" in (r.detail or ""):      # rule fix A (2026-12-14): the new INFO only
        return (FYI, f"{ref} 零件所有腳位都接在不接線的 {net} net（僅供參考，不需回覆）。",
                f"這顆不是被動元件，腳位都是固定腳（腳名 NP 開頭），全部掛在不接線的 {net}，不是被自己短路。不需回覆。")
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
    u = re.fullmatch(r"(\S+) symbol MPN (\S+): BOM row has no manufacturer part number, cannot verify", r.title)
    if u:       # 2026-12-09 rule fix D03 3.4: not a mismatch, the BOM row simply carries no maker part number
        d = re.match(r"BOM main (\S+): (.*)", r.detail)
        return (ASK, f"{u.group(1)} 線路圖上寫 {u.group(2)}，但 BOM 這一列沒有廠商料號，無法核對。",
                (f"BOM 主料：{d.group(1)}（{d.group(2).replace(' | ', '，')}）。" if d else "")
                + "這不是比對不符，是 BOM 沒有可以核對的資料。請補上 BOM 的廠商料號，或人工確認是同一顆料。")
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
    m = re.fullmatch(r"(\S+) marked ([^=]+)=(.+) on the schematic but listed in the BOM \((.+)\)", r.title)
    if m:
        col = f"{m.group(2)} 欄寫 " if m.group(2).startswith("SKU_") else ""
        return (ASK, f"{m.group(1)} 線路圖上標不上件（{col}{m.group(3)}），但 BOM 有列這顆（{m.group(4)}）。",
                "兩份文件對要不要上件說法不同。工具目前以 BOM 為準當作上件。請確認這次組裝實際要不要上件，並修正其中一份。")
    m = re.fullmatch(r"(\S+) not in the BOM but the schematic marks it ([^=]+)=(.+) \(not NI\)", r.title)
    if m and m.group(2).startswith("SKU_"):
        what = "空白，等於上件" if m.group(3) == "(blank)" else f"寫 {m.group(3)}"
        return (ASK, f"{m.group(1)} 不在 BOM 裡，但線路圖的 {m.group(2)} 欄{what}。",
                "兩份文件對要不要上件說法不同。工具目前以 BOM 為準當作不上件。請確認選的 SKU 跟這份 BOM 是同一個組態；是的話，再確認是 BOM 漏列，還是線路圖漏標不上件。")
    if m:
        return (ASK, f"{m.group(1)} 不在 BOM 裡，但線路圖沒有標不上件（標的是 {m.group(3)}）。",
                "兩份文件對要不要上件說法不同。工具目前以 BOM 為準當作不上件。請確認是 BOM 漏列，還是線路圖應該標 NI。")
    return None


def _stuff_mark_conflict(r):
    m = re.fullmatch(r"(\S+) install marks contradict each other: (.+) against (.+)", r.title)
    if not m:
        return None
    return (ASK, f"{m.group(1)} 線路圖的上件標示互相矛盾：{m.group(2).replace(', ', '、')} 說不上件，{m.group(3).replace(', ', '、')} 說上件。",
            "沒有公司 BOM 可以判斷要聽哪一邊，所以每條規則各取最壞的情況：檢查這顆零件本身時當成上件，拿它來證明別處沒問題時當成不上件。"
            + ("矛盾的零件太多，沒有逐一試過每一種上件組合，可能還有沒列出來的問題。" if "not every combination" in r.detail else "")
            + "這次結果不是正式審查結論。請確認實際要不要上件，把寫錯的欄位改正後重跑。")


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
            f"依 AutoCheck 規則 A（v0.5.4 起：額定至少為工作電壓的設定倍數，預設 1.2 倍，直接比額定、不先進位到常用規格），{stress}V 要用 {need}V 以上的料。"
            "這是降額不足，不是已經超過額定電壓。" + where
            + (f"同樣情況共 {n} 顆。" if n else "")
            + ("工作電壓是從 net 名推出來的或這條線沒有電源來源，尚未驗證，請先確認兩端實際壓差。" if weak else "")
            + ("壓差是經串聯電阻追到的上界值，實際應力可能較低。"
               if (getattr(r, "evidence", None) or {}).get("upper_bound") or "以上界值計算" in r.detail else "")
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
            "零件值、BOM 描述和線路圖的零件屬性都讀不到耐壓，所以這顆的耐壓沒有檢查。這是資料不足，不代表電容有問題。"
            "請在零件值補上耐壓後重跑，或自行對照料號規格確認。")


def _cap_rating_conflict(r):
    m = re.fullmatch(r"(\S+) rated voltage sources disagree: (.*)", r.title)
    if not m:
        return None
    seen = re.sub(r"([\d.]+) V\b", r"\1V", m.group(2)).replace("netlist ", "線路圖零件值 ").replace(" / ", "、")
    used = re.match(r"BOM value ([\d.]+) V used", r.detail)
    return (ASK, f"{m.group(1)} 的額定電壓，各份資料寫的不一樣：{seen}。",
            (f"耐壓先用 BOM 的 {used.group(1)}V 檢查，" if used else "沒有 BOM 可以依據，不知道哪個才對，所以這顆的耐壓列為「未定」，沒有檢查，不是通過。")
            + ("但其中一份資料是錯的。" if used else "") + "請確認實際料件的額定電壓，把寫錯的那一份改正後重跑。")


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


def _rail_volt_sku(r):
    m = re.fullmatch(r"(\S+): voltage cannot be derived with (\S+)", r.title)
    d = re.match(r"Without an SKU the tool reads (\S+) V through (.*?) from (\S+); .*? (\d+) capacitor\(s\)", r.detail, re.S)
    if not m or not d:
        return None
    parts = d.group(2).replace(", ", "、")
    return (ASK, f"選定 {m.group(2)} 下，{m.group(1)} 的電壓無法推出，請在 rail_map 填電壓。",
            f"不指定 SKU 時工具是經 {parts} 從 {d.group(3)} 推成 {d.group(1)} V，但 {parts} 在 {m.group(2)} 不上件，那個電壓不能用。"
            f"這條電源上 {d.group(4)} 顆電容的耐壓，還有上拉、power tree 等要用到這個電壓的檢查都沒有做，不是通過。"
            "請先確認這個 SKU 實際由誰供電，必要時在 rail_map.csv 指定電壓後重跑。")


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


# cross-design compare (passive_cmp, 2026-12-07): the two texts in the title are SYMBOL NAMES of two libraries, not values
_X_UNREAD = r"value or size not readable on (.+?): symbol names only, not compared"
_X_DIFFER = r"compared by value \+ size: (.+?) -> (.+?) \((.+?) differ\)"
_X_CONFLICT = r"source conflict on (.+?) \(first source kept\): (.+?)(?:;|$)"
_X_OPEN = r"sources disagree on (.+?): not judged the same"
_X_D1 = (r"value not readable, schematic text part number (\S+) is the same on both revisions and both are not installed "
         r"\(for reference only\)")
_X_WHAT = {"value": "值", "size": "封裝尺寸", "rating": "耐壓"}
_X_FIELD = {"value": "值", "size": "封裝尺寸", "rated voltage": "耐壓"}
_X_SRC = {"netlist": "線路圖 VALUE", "footprint": "footprint", "BOM": "BOM", "BOM spec": "BOM 規格欄", "DSN": "線路圖零件屬性"}
_X_SRC_RX = r"(netlist|footprint|BOM spec|BOM|DSN)"
_X_CONF_ONE = rf"(value|size|rated voltage) {_X_SRC_RX} (\S+) / {_X_SRC_RX} (\S+)"


def _x_conf_fields_zh(txt: str) -> str:
    """'rated voltage 16V / DSN 25V, value ...' -> Chinese; text that is not recognised stays as it is."""
    return re.sub(_X_CONF_ONE, lambda c: f"{_X_FIELD[c.group(1)]}：{_X_SRC[c.group(2)]} 寫 {c.group(3)}，"
                  f"{_X_SRC[c.group(4)]} 寫 {c.group(5).rstrip(',')}" + ("；" if c.group(5).endswith(",") else ""),
                  txt).replace("； ", "；")


def _x_conflict_zh(bits: str) -> str:
    return "".join(f"注意：{c.group(1)} 的資料來源寫的不一樣（{_x_conf_fields_zh(c.group(2))}），本次採用前者，請一併確認哪一邊正確。"
                   for c in re.finditer(_X_CONFLICT, bits))


_GP_GRADE = {"A": "甲級", "B": "乙級"}
_GP_FOOT = "跨零件庫的實際封裝幾何未驗證，請視需要確認。"


def _gp(bits: str):
    """The -GP grading segment of a downgraded row (design D+, checks/gp_suffix.bit), or None."""
    from .checks import gp_suffix
    return gp_suffix.parse(bits)


def _gp_card(ref: str, va: str, vb: str, bits: str, p: dict) -> str:
    """Per-part card text (design r11 section 10.3): explanation, old / new table, MPN verdict, evidence tier, footprint note."""
    from .checks import gp_suffix
    fp = re.search(r"footprint (\S+) -> (\S+?)(?:;|$)", bits)
    rows = [f"{ref}【{_GP_GRADE.get(p['grade'], p['grade'])}】{gp_suffix.explain(p)}",
            "項目｜舊版｜新版",
            f"符號名｜{va}｜{vb}",
            f"BOM 規格｜{p['bomA']}｜{p['bomB']}",
            f"腳數｜{p['na']}｜{p['nb']}",
            f"Footprint｜{fp.group(1) if fp else '-'}｜{fp.group(2) if fp else '-'}",
            f"MPN 判定：{gp_suffix.MPN_ZH.get(p['mpn'], p['mpn'])}；證據層級：{p['tier']}",
            _GP_FOOT]
    return "\n".join(rows)


def _sym_line_zh(m) -> str:
    ref, va, vb, bits, kind = m.groups()
    p = _gp(bits)
    if p:
        from .checks import gp_suffix
        return f"{ref}【{_GP_GRADE.get(p['grade'], p['grade'])}】符號名 {va} → {vb}：{gp_suffix.explain(p)}"
    down = re.search(r"rated voltage DOWN (\S+) -> (\S+)", bits)
    d1 = re.search(_X_D1, bits)
    if d1:
        return f"{ref}：值讀不出，兩版線路圖文字料號相同（{d1.group(1)}）且兩版皆不上件（僅供參考，不需回覆）"
    if re.search(_X_UNREAD, bits):
        return f"{ref}：符號名 {va} → {vb}（讀不出值或尺寸，未比對）"
    xo = re.search(_X_OPEN, bits)
    if xo:
        what = "、".join(_X_WHAT.get(w, w) for w in xo.group(1).split(" + "))
        return f"{ref}：{what}的資料來源互相矛盾，未判定相同（符號名 {va} → {vb}）"
    x = re.search(_X_DIFFER, bits)
    if x:
        return f"{ref}：{x.group(1)} → {x.group(2)}" + ("（耐壓變低）" if down else "")
    return f"{ref}：{va} → {vb}" + ("（耐壓變低）" if down else "") + ("（只是寫法不同）" if kind == "cosmetic" else "")


def _part_symbol_changed(r):
    ref = r.refdes[0] if r.refdes else ""
    refs = list(r.refdes or [])
    g = re.fullmatch(r"p(\S+) (.*): (\d+) symbol/value change\(s\)", r.title)
    if g and len(refs) > 1:     # grouped finding (main page / PDF report): one line per part
        ms = [m for m in (re.fullmatch(_SYM_LINE, x.strip()) for x in r.detail.splitlines()) if m]
        gps = [p for p in (_gp(m.group(4)) for m in ms) if p]
        if gps:                 # design D+: group row of downgraded -GP parts, "甲級 n、乙級 m", one card per part
            na, nb = sum(p["grade"] == "A" for p in gps), sum(p["grade"] == "B" for p in gps)
            other = len(refs) - len(gps)
            cards = [_gp_card(m.group(1), m.group(2), m.group(3), m.group(4), _gp(m.group(4))) if _gp(m.group(4))
                     else _sym_line_zh(m) for m in ms]
            return (ASK if nb or other else FYI,
                    f"-GP 符號名變更｜第 {g.group(1)} 頁（{g.group(2)}）｜甲級 {na}、乙級 {nb}"
                    + (f"、其他 {other} 顆" if other else "") + "。",
                    "疑似換零件庫，工具未判定為換料，已降為 INFO。甲級符合降級確認條件；乙級有疑點，依各顆原因核實。\n\n"
                    + "\n\n".join(cards))
        lines = [_sym_line_zh(m) for m in ms]
        if ms and getattr(r, "severity", "") == "INFO" and all(re.search(_X_D1, m.group(4)) for m in ms):
            return (FYI, f"第 {g.group(1)} 頁（{g.group(2)}）有 {g.group(3)} 顆零件值讀不出，兩版線路圖文字料號相同且兩版皆不上件"
                    f"（僅供參考，不需回覆）（{'、'.join(refs[:3])}" + (" 等" if len(refs) > 3 else "") + "）。",
                    "這些零件兩版都標不上件、沒有 BOM 列，值讀不出；兩版線路圖屬性文字寫的是同一個廠商料號，所以只列參考，不需回覆。\n"
                    + "\n".join(lines))
        down = sum("耐壓變低" in x for x in lines)
        return (ASK, f"第 {g.group(1)} 頁（{g.group(2)}）有 {g.group(3)} 顆零件的值或符號變更（{'、'.join(refs[:3])}"
                + (" 等" if len(refs) > 3 else "") + "）" + (f"，其中 {down} 顆耐壓變低。" if down else "。"),
                "請對照 change list 和 BOM，確認新的值、耐壓與封裝都符合設計。"
                + ("\n" + "\n".join(lines) if lines else _raw(r.detail)))
    line = r.detail
    m = re.match(rf"{re.escape(ref)} (.+?) -> (.+?) \| (.*?)(?: \[(\w+)\])?$", line) if ref else None
    if m:
        va, vb, bits, kind = m.groups()
        p = _gp(bits)
        if p:       # design D+: one downgraded -GP part
            from .checks import gp_suffix
            return (FYI if p["grade"] == "A" else ASK,
                    f"{ref}【-GP {_GP_GRADE.get(p['grade'], p['grade'])}】符號名 {va} → {vb}：{gp_suffix.explain(p)}",
                    _gp_card(ref, va, vb, bits, p))
        down = re.search(r"rated voltage DOWN (\S+) -> (\S+)", bits)
        fp = re.search(r"footprint (\S+) -> (\S+?)(?:;|$)", bits)
        xu, xd = re.search(_X_UNREAD, bits), re.search(_X_DIFFER, bits)
        d1 = re.search(_X_D1, bits)
        if d1 and getattr(r, "severity", "") == "INFO":      # rule fix D1 group 2 (2026-12-14)
            return (FYI, f"{ref} 值讀不出，兩版線路圖文字料號相同且兩版皆不上件（僅供參考，不需回覆）。",
                    f"依據：這顆兩版都標不上件、沒有 BOM 列，值讀不出；兩版線路圖屬性文字寫的是同一個廠商料號 {d1.group(1)}。"
                    f"符號名 舊：{va}；新：{vb}。不需回覆。")
        if xu:      # nothing was compared: never word a symbol name as a value
            return (ASK, f"{ref} 讀不出 {xu.group(1)} 的值或尺寸，兩版沒有比對（符號名 舊：{va}；新：{vb}）。",
                    f"依據：兩版用不同的零件庫，{xu.group(1)} 這顆在 BOM 和線路圖零件屬性裡都讀不出值或封裝尺寸，只剩符號名；"
                    "符號名不是值，工具不解讀，所以這一筆不代表值有改。"
                    "請人工對照兩版這顆的值、封裝（電容再加耐壓）；確認相同即可結案，不同請依設計變更處理。"
                    + _x_conflict_zh(bits))
        xo = re.search(_X_OPEN, bits)
        if xo:      # one side's own sources disagree: the verdict depends on which one is right
            what = "、".join(_X_WHAT.get(w, w) for w in xo.group(1).split(" + "))
            return (ASK, f"{ref} 的{what}資料來源互相矛盾，兩版沒有判定相同（符號名 舊：{va}；新：{vb}）。",
                    f"依據：兩版用不同的零件庫，改用「值 + 封裝尺寸」比對（電容另比耐壓）。這顆的{what}在不同資料來源"
                    "寫的不一樣，用其中一邊比是相同、用另一邊比是不同，所以工具不下結論。"
                    + _x_conflict_zh(bits).replace("，本次採用前者，請一併確認哪一邊正確。", "。")
                    + "請先查出正確規格，再確認兩版是否相同；相同即可結案，不同請依設計變更處理。")
        if xd:
            what = "、".join(_X_WHAT.get(w, w) for w in xd.group(3).split(" + "))
            return (ASK, f"{ref} 兩版的{what}不同：{xd.group(1)} → {xd.group(2)}" + ("（耐壓變低）。" if down else "。"),
                    "依據：兩版用不同的零件庫，改用「值 + 封裝尺寸」比對（電容另比耐壓）。"
                    "請對照 change list 和 BOM，確認新的值、耐壓與封裝都符合設計。"
                    + (f"耐壓從 {down.group(1)} 降到 {down.group(2)}，請確認仍符合耐壓規則。" if down else "")
                    + _x_conflict_zh(bits))
        return (ASK, f"{ref} 的值從 {va} 改成 {vb}" + ("（耐壓變低）。" if down else "。"),
                "請對照 change list 和 BOM，確認新的值、耐壓與封裝都符合設計。"
                + (f"耐壓從 {down.group(1)} 降到 {down.group(2)}，請確認仍符合耐壓規則。" if down else "")
                + (f"封裝也從 {fp.group(1)} 改成 {fp.group(2)}。" if fp else "")
                + ("只是寫法不同，數值相同。" if kind == "cosmetic" else ""))
    if ref:
        return (ASK, f"{ref} 的符號或封裝有變更。", "請對照 change list 和 BOM 確認。" + _raw(r.detail))
    return None


def _spec_source_conflict(r):
    ref = r.refdes[0] if r.refdes else ""
    m = re.match(r"(\S+) sources disagree: (.+)$", r.title)
    if not m:
        return None
    ref = ref or m.group(1)
    sides, fields = [], []
    for seg in m.group(2).split("; "):
        s = re.match(r"(.+?) ((?:value|size|rated voltage) .+)$", seg)
        if not s:
            return None
        one = []
        for c in re.finditer(_X_CONF_ONE, s.group(2)):
            f = _X_FIELD[c.group(1)]
            fields.append(f)
            one.append(f"{f}：{_X_SRC[c.group(2)]} 寫 {c.group(3)}，{_X_SRC[c.group(4)]} 寫 {c.group(5).rstrip(',')}")
        if not one:
            return None
        sides.append((s.group(1), "；".join(one)))
    what = "、".join(dict.fromkeys(fields))
    who = "、".join(lb for lb, _ in sides)
    c = re.search(r"^compare: (.*)$", r.detail, re.M)
    how = c.group(1) if c else ""
    if how.startswith("not judged the same"):
        eff = "用其中一邊比是相同、用另一邊比是不同，所以這顆兩版是否相同工具沒有下結論（另有一列零件值或封裝變更）。"
    elif "differ with either source" in how:
        eff = "不論哪一邊正確，這顆兩版都不同（另有一列零件值或封裝變更）。"
    elif how.startswith("same with either source"):
        eff = "不論哪一邊正確，都不影響這次兩版比對的結論。"
    else:
        eff = "這顆兩版沒有用值比對出結論。"
    return (ASK, f"{ref} 在 {who} 的{what}資料不一致（" + "；".join(f"{lb} {t}" for lb, t in sides) + "）。",
            f"依據：{who} 自己的資料來源（線路圖 VALUE、footprint、BOM 文字、線路圖零件屬性）寫的{what}不一樣，其中一邊是錯的，"
            f"工具無法判斷哪一邊正確。{eff}"
            "請查出這顆的正確規格並修正錯的那一邊；若不一致出在對方提供的參考設計，請向提供者確認。確認正確規格後即可結案。")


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
    mm = re.search(r"^manufacturer part number differs: (.*) -> (.*)$", r.detail, re.M)
    mu = re.search(r"^manufacturer part number not readable on (.*): compared by company PN only$", r.detail, re.M)
    if mm:
        tag, why = ASK, f"兩版的原廠料號不同（舊：{mm.group(1)}；新：{mm.group(2)}），請確認是不是換了不同的料。"
    elif mu:
        why += f"{mu.group(1)} 的 BOM 讀不出原廠料號，這列只用公司料號比對，請人工確認是否同一顆料。"
    ms = re.search(r"^manufacturer part number may differ \(suspected part change\): (.*) -> (.*); (.*) has symbol evidence only$",
                   r.detail, re.M)
    mc = re.search(r"^manufacturer part number candidates do not match and the list may be incomplete on (.*): not judged "
                   r"\((.*) -> (.*)\)$", r.detail, re.M)
    if ms:
        tag, why = ASK, (f"疑似換料：舊版的原廠料號是 {ms.group(1)}，新版是 {ms.group(2)}，兩邊對不上。"
                         f"{ms.group(3)} 只有線路圖符號上的料號可以參考（BOM 沒有），所以不直接判定為不同，請確認。")
    elif mc:
        tag, why = ASK, (f"兩版 BOM 的原廠料號沒有相同的（舊：{mc.group(2)}；新：{mc.group(3)}），"
                         f"但 {mc.group(1)} 的料號清單可能不完整，無法判定是否換料，請人工確認。")
    lo = re.search(r"^low-ohm resistor: value and size are the same, manufacturer part number differs: (.*) -> (.*)$", r.detail, re.M)
    if lo:
        tag, why = ASK, (f"低阻值電阻的值與尺寸相同，但原廠料號不同（舊：{lo.group(1)}；新：{lo.group(2)}），"
                         "請確認溫度係數等其他規格。")
    bo = re.search(r"^(compared by value \+ size: (.*) -> (.*) \((.*) differ\)|sources disagree on (.*): not judged the same|"
                   r"value or size not readable on (.*): not compared); part not in the (.*) netlist, BOM spec only, "
                   r"connectivity not verified$", r.detail, re.M)
    if bo:
        if bo.group(2):
            tag, why = ASK, f"兩版 BOM 的規格不同：{bo.group(2)} 改成 {bo.group(3)}，請確認是刻意的設計變更。"
        elif bo.group(5):
            tag, why = ASK, "同一版的資料來源互相矛盾，無法判定兩版規格是否相同，請人工確認。"
        else:
            tag, why = ASK, f"{bo.group(6)} 的 BOM 讀不出值或尺寸，兩版沒有比對，請人工確認。"
        why += f"這顆零件不在 {bo.group(7)} 的 netlist，只比對了 BOM 規格，連線沒有驗證。"
    mv = re.search(r"^manufacturer part number: symbol part numbers match, BOM of (.*) carries none \(not verified\)$", r.detail, re.M)
    if mv:
        why += f"兩版線路圖符號上的原廠料號一致，但 {mv.group(1)} 的 BOM 沒有原廠料號，未能用 BOM 核實。"
    mo = re.search(r"^manufacturer part number lists overlap but are not identical: (.*) -> (.*)$", r.detail, re.M)
    if mo:
        why += f"兩版有共同的原廠料號，但核准的料號清單不完全一樣（舊：{mo.group(1)}；新：{mo.group(2)}）。"
    for lab in re.findall(r"^BOM and symbol part numbers disagree on (.*)$", r.detail, re.M):
        why += f"另外，{lab} 自己的 BOM 料號和線路圖符號料號對不上。"
    who = _group_ref(r, n.group(1), ref) if n else ref
    return (tag, f"{who} 的公司料號從 {m.group(1)} 換成 {m.group(2)}。",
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
    m = re.fullmatch(r"(\S+?)\.(\S+?)(?: \((.*)\))? no longer connected \(was (\S+)\)", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    return (ASK, f"{_pin(f'{ref}.{num}', name)}舊版接 {net}，新版沒有接任何線。", "請確認這條連線是刻意拿掉的。")


def _pin_connected(r):
    m = re.fullmatch(r"(\S+?)\.(\S+?)(?: \((.*)\))? newly connected to (\S+)", r.title)
    if not m:
        return None
    ref, num, name, net = m.groups()
    return (ASK, f"{_pin(f'{ref}.{num}', name)}舊版沒接，新版接到 {net}。", "請確認這項新接線在 change list。")


_SYM_PINS = (
    (r"(\S+) symbol pin numbers changed: (\d+) pin\(s\) renumbered, all on (\S+), no connection change found", FYI,
     lambda m: f"{m.group(1)} symbol 腳號變更，改號腳未發現接線變化（{m.group(2)} 支改號腳都接在 {m.group(3)}；僅供參考，不需回覆）。",
     "新舊 symbol 的腳號不同，但改號的腳新舊都接在同一條 net，不管腳序怎麼對應，接線都一樣。"),
    (r"(\S+) symbol pin numbers changed: (\d+) pin\(s\) renumbered over (\d+) nets, pin order cannot be checked pin by pin", ASK,
     lambda m: f"{m.group(1)} symbol 腳號變更，無法逐腳核對，請人工確認腳序（{m.group(2)} 支改號腳，分接 {m.group(3)} 條 net）。",
     "新舊 symbol 的腳號不同，改號腳接的 net 種類與數量新舊相同，但分接兩條以上的 net：若其中兩支腳的訊號對調，工具看不出來。"
     "請對照 datasheet 與新 symbol 確認每支腳接的 net 正確；確認後即可結案。"),
    (r"(\S+) symbol gained (\d+) ground / thermal-pad pin\(s\) on (.+)", FYI,
     lambda m: f"{m.group(1)} symbol 新增 {m.group(2)} 支接地或散熱墊腳（接 {m.group(3)}；僅供參考，不需回覆）。",
     "新 symbol 比舊的多出接地 / 散熱墊腳，舊腳號都還在；新增腳的腳名是 GND_n 或 E-PAD_n，而且接在這顆原本地腳的同一條地。"),
    (r"(\S+) symbol gained (\d+) pin\(s\), all grounded: confirm what the new pins are", ASK,
     lambda m: f"{m.group(1)} 新增腳位且皆接地，請確認新增腳位功能（新增 {m.group(2)} 支）。",
     "新 symbol 多出的腳都接地，但從腳名看不出是地腳或散熱墊，或接的地與這顆原本的地腳不是同一條。請確認這些腳的功能與接法。"),
    (r"(\S+) symbol pin numbers changed: (\d+) pin\(s\) added, (\d+) removed, connections differ", ASK,
     lambda m: f"{m.group(1)} symbol 腳號變更，新增 {m.group(2)} 支、消失 {m.group(3)} 支腳，接線不同，請確認。",
     "新舊 symbol 的腳號不同，而且新增與消失的腳接的 net 對不起來（有腳被刪、腳數改變，或接的 net 種類數量不同）。請逐腳對照下列清單確認。"),
)
_SYM_PINS_LINES = (("old-only pins", "舊版才有的腳"), ("new-only pins", "新版才有的腳"), ("why not INFO: ", "未列為參考的原因："),
                   ("pins per net, old -> new: ", "各 net 的腳數（舊 → 新）："))


def _symbol_pins_changed(r):
    for rx, tag, title, why in _SYM_PINS:
        m = re.fullmatch(rx, r.title)
        if not m:
            continue
        lines = []
        for ln in (r.detail or "").split("\n"):
            if ln.startswith("this part also has a net change"):
                lines.append("本顆另有共用腳號改接，見該筆。")
            elif ln.startswith("pin-by-pin results are keyed"):
                lines.append("逐腳結果以腳號為基準，symbol 換過，腳號相同不代表功能相同。")
            else:
                for en, zh in _SYM_PINS_LINES:
                    if ln.startswith(en):
                        ln = zh + ln[len(en):]
                        break
                lines.append(ln.replace("pin name is not GND_n / E-PAD_n", "腳名不是 GND_n / E-PAD_n")
                               .replace("ground net differs from the part's existing ground pins", "接的地與這顆原有地腳不同")
                               .replace("(unconnected)", "（沒有接線）"))
        return tag, title(m), why + "\n" + "\n".join(lines)
    return None


def _pin_isolated(r):
    m = re.fullmatch(r"(\S+?)\.(\S+?)(?: \((.*)\))? lost every connection: (.*)", r.title)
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
                basis + ("open-drain 沒有上拉就輸出不了高電位，而且圖上沒有留任何上拉電阻的位置，改上件救不回來。請確認輸出型態；確實是 open-drain 就要加位置。"
                         if "No resistor position" in r.detail else
                         "open-drain 沒有上拉就輸出不了高電位。請確認輸出型態；確實是 open-drain 就要補上拉或把上拉改成上件。")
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
    return (FIX if getattr(r, "severity", "") == "ERROR" else ASK, f"{m.group(2)} 這支設定腳的上拉和下拉電阻同時上件。",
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


def _pc_note(detail: str) -> str:
    """DC02: the PC capacitors a decoupling row did not count."""
    m = re.search(r"PC capacitor\(s\) on this net, (not counted by the current setting|value not readable, not counted): (\d+)", detail)
    if not m:
        return ""
    return (f"未找到符合目前設定的去耦電容（net 上另有 PC 電容 {m.group(2)} 顆，目前設定不採計）。" if m.group(1).startswith("not") else
            f"net 上另有 PC 電容 {m.group(2)} 顆，容值讀不出來，不當去耦證據。")


def _decouple(r):
    m = re.fullmatch(r"supply net (\S+): no built capacitor", r.title)
    if m:
        return (ASK, f"{m.group(1)} 供電給 IC，但這條電源上沒有任何上件的電容。",
                _pc_note(r.detail) + "請依 IC datasheet 的建議補去耦電容，或確認是否有電容被設成不上件。" + _raw(r.detail))
    m = re.fullmatch(r"supply net (\S+): caps present but none in (\S+)\.\.(\S+)", r.title)
    if m:
        return (ASK if r.severity == "WARN" else FYI, f"{m.group(1)} 這條 IC 電源只有大電容，沒有 {m.group(2)} 到 {m.group(3)} 的小電容。",
                _pc_note(r.detail) + "高頻雜訊通常靠小電容濾，但容值大小不能單獨決定去耦效果。請依 datasheet 確認去耦配置；沒有特別要求時，常見做法是加一顆 0.1µF。" + _raw(r.detail))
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
    "STUFF_MARK_CONFLICT": _stuff_mark_conflict,
    "TIE_BETWEEN_RAILS": _tie_between_rails, "MLCC_DERATING": _mlcc_derating, "NON_MLCC_RATIO": _non_mlcc_ratio,
    "CAP_NO_RATING": _cap_no_rating, "CAP_RATING_CONFLICT": _cap_rating_conflict, "CAP_UNRESOLVED": _cap_unresolved, "RAIL_VOLT_SKU": _rail_volt_sku, "PART_REMOVED": _part_removed,
    "PART_ADDED": _part_added, "STUFF_CHANGED": _stuff_changed, "PART_SYMBOL_CHANGED": _part_symbol_changed,
    "SPEC_SOURCE_CONFLICT": _spec_source_conflict,
    "BOM_PN_CHANGED": _bom_pn_changed, "BOM_ALT_CHANGED": _bom_alt_changed, "NET_RENAMED": _net_renamed,
    "PIN_SWAP_EQUIV": _pin_swap, "PINS_SWAPPED": _pin_swap, "NET_SPLIT": _net_split, "NET_MERGED": _net_merged,
    "PIN_MOVED": _pin_moved, "PIN_DISCONNECTED": _pin_disconnected, "PIN_CONNECTED": _pin_connected,
    "SYMBOL_PINS_CHANGED": _symbol_pins_changed,
    "PIN_ISOLATED": _pin_isolated, "OD_PULLUP_OFFBOARD": _od, "OD_NO_PULLUP": _od, "OD_PULLUP_UNKNOWN": _od,
    "OD_PULLUP_STRONG": _od, "STRAP_PU_PD_BOTH": _strap, "PULLUP_OVERVOLT": _pullup_overvolt,
    "PULLUP_BACKPOWER": _pullup_backpower, "DECOUPLE_MISSING": _decouple, "DECOUPLE_NO_SMALL": _decouple,
    "PULLUP_DOUBLE": _pullup_double, "FET_GATE_LEVEL": _fet,
}

# rules whose text is already Chinese: only the action tag is added
TAG_ONLY = {"NET_SHORTED": None, "CTRL_PULL_NONE": ASK, "I2C_ADDR_CONFLICT": ASK, "I2C_ADDR_RESERVED": ASK,
            "I2C_PU_DUPLICATE": ASK, "I2C_NO_PULLUP": ASK, "I2C_RISE_BUDGET": ASK, "I2C_SDA_SPLIT": ASK, "I2C_ADDR_PIN_FLOAT": ASK,
            "I2C_ADDR_UNRESOLVED": ASK, "I2C_ADDR_PART_DIFF": ASK, "I2C_LIB_MISSING": FYI,
            "I2C_DECLARED_MISMATCH": ASK, "I2C_UNDECLARED_DEVICE": ASK, "I2C_SECOND_SOURCE_UNCHECKED": FYI}


_QUOTED = re.compile(r"(?<![\w\\])\\([^\\\s()（）]+)\\(?![\w\\])")


def unquote(text: str) -> str:
    r"""Display only (owner 2026-12-09): some netlists write a pin name between backslashes (\CLKOUT/SYNCE_CLK\, \A0\), the drawing
    shows CLKOUT/SYNCE_CLK. An OrCAD overbar name (R\S\T\) has no backslash in front and is left alone."""
    return _QUOTED.sub(r"\1", text) if "\\" in text else text


def parts(row) -> tuple[str, str, str]:
    """(標籤, 說明 without the tag, 細節). Tag "" when the row is not recognised (text = the tool's own); never raises."""
    row, mark = _unmarked(row)
    row, given = _given(row)
    t, zt, zd = _parts(row)
    return t, unquote(zt), mark + unquote(zd).replace(mark, "") + given if mark else unquote(zd) + given


def _unmarked(row) -> tuple[object, str]:
    """(row without the mark a rule file put in front of its detail, the mark). v0.6.0 stage C (rulefile/host.py): an exception
    lowered the row, or a new rule stands for it. The wording below reads the tool detail from its first character, so it is
    given the detail as the check wrote it (re-check 2026-12-23 N-2: with the mark in front a sentence went missing); the mark
    goes in front of the display detail, once. A row without such a mark comes back as it is."""
    d = getattr(row, "detail", "") or ""
    if not d.startswith("〔") or not (getattr(row, "evidence", None) or {}):
        return row, ""
    try:
        from .rulefile.host import MARK_RX
        m = re.match(MARK_RX, d)
        if not m:
            return row, ""
        import copy
        out = copy.copy(row)
        out.detail = d[m.end():]
        return out, m.group(0)
    except Exception:  # noqa: BLE001
        return row, ""


def _given(row) -> tuple[object, str]:
    """(row without the last detail line of stuffing._assume, that line in Chinese): the finding holds only for one state of parts whose
    install marks contradict each other."""
    from .stuffing import ASSUMED
    detail = getattr(row, "detail", "") or ""
    head, sep, tail = detail.rpartition(ASSUMED)
    if not sep or (head and not head.endswith("\n")) or "\n" in tail:
        return row, ""
    import copy
    out = copy.copy(row)
    out.detail = head[:-1]
    txt = "、".join(re.sub(r" on (.+)$", r"（\1）", x.removesuffix(" not installed").removesuffix(" installed"))
                   + (" 不上件" if x.endswith(" not installed") else " 上件" if x.endswith(" installed") else "") for x in tail.rstrip(".").split(", "))
    return out, ("\n" if out.detail else "") + f"這筆的前提：{txt}。這幾顆的上件標示互相矛盾，請先確認實際組態。"


# v0.5.5: marks a check puts behind its title (checks/rewire.py, checks/stuffstate.py, netrules PULLUP_OVERVOLT). The handlers read the
# title without them; they go behind the Chinese sentence unchanged. Two tool lines of a re-wired pin are said in Chinese instead.
_MARKS = re.compile(r"(?:〔[^〔〕]*〕)+$")
_TOOL_LINES = re.compile(r"\n(?:judged: \S+(?:, because of (?P<hit>.*))?|drawn the other way round as well: (?P<flip>.*) \(pin numbers of (?P<rev>.*)\))(?=\n|$)")


def _marked(row, rule: str):
    """(the row as the handlers know it, marks, Chinese lines for the details)"""
    title, detail = getattr(row, "title", "") or "", getattr(row, "detail", "") or ""
    m, ev = _MARKS.search(title), getattr(row, "evidence", None) or {}
    lines = [ev["why"]] if ev.get("class") and ev.get("why") else []
    for t in _TOOL_LINES.finditer(detail):
        if t["hit"]:
            lines.append(f"判定依據是 {t['hit'].replace(', ', '、')}，同一筆的其他腳沒有這麼嚴重。")
        if t["flip"]:
            lines.append(f"{t['flip'].replace(', ', '、')} 在圖上也換了方向，腳號以 {t['rev']} 版為準。")
    if not m and not lines:
        return row, "", ""
    import copy
    out = copy.copy(row)
    out.title, out.detail = _MARKS.sub("", title), _TOOL_LINES.sub("", detail)
    return out, m.group(0) if m else "", "".join(lines)


def _parts(row) -> tuple[str, str, str]:
    title, detail = getattr(row, "title", "") or "", getattr(row, "detail", "") or ""
    rule = getattr(row, "rule", "")
    try:
        if rule in HANDLERS:
            plain, marks, more = _marked(row, rule)
            got = HANDLERS[rule](plain)
            if got:
                tag, zt, zd = got
                if (getattr(row, "evidence", None) or {}).get("class") and marks:
                    sev = getattr(row, "tool_severity", "") or getattr(row, "severity", "")
                    tag = FYI if sev == "INFO" else tag                    # an ERROR too is a question: the change may be meant
                return tag, zt + marks, more + zd
        elif rule in TAG_ONLY:
            t = TAG_ONLY[rule] or (FIX if getattr(row, "severity", "") == "ERROR" else ASK)
            return t, _vocab(title), _vocab(detail)
        elif about := (getattr(row, "evidence", None) or {}).get(ABOUT):      # v0.6.0: a rule-file row is titled with the name of its
            return "", f"{about}：{title}", detail                            # rule only; which net or pin it is about goes in front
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
