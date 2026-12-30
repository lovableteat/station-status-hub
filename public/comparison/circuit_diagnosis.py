"""Read-only engineering notes for the website. Keep AutoCheck severity and review identity intact."""
import re as _cd_re

from autocheck.model import natkey as _cd_natkey
from autocheck.values import parse_res_loose as _cd_parse_res


def _cd_list(items, maximum=4):
    items = list(dict.fromkeys(items))
    return "、".join(items[:maximum]) + (f" 等 {len(items)} 項" if len(items) > maximum else "")


def _cd_pin(key):
    return ".".join(key)


def _cd_resistor(design, ref):
    if not _cd_re.match(r"^(?:P?R|RS)\d", ref, _cd_re.I) or not design.stuffed(ref):
        return None
    try:
        return _cd_parse_res(design.value(ref))
    except (ValueError, OverflowError):
        return None


def _cd_other(d, pin):
    pins = d.pins_of(pin[0])
    if len(pins) == 2 and pin in pins:
        return next(d.pin_net[p] for p in pins if p != pin)
    return None


def _cd_family(name):
    return _cd_re.sub(r"\d+", "#", name.upper())


def _cd_supply(d, part, rail):
    return any(d.pin_net[p] == rail and _cd_re.match(r"^(?:[AD]?VDD|[AD]?VCC|VIN)(?:_|\d|$)", d.base_pin_name(p), _cd_re.I)
               for p in d.pins_of(part))


def _cd_siblings(b, old, new, signal, ohms, index):
    """Same IC model and physical I/O, same signal family and resistor. Require an actual local supply pin.

    Never infer the chip supplying a signal from digits in its net name alone.
    """
    if not index:
        for part in b.parts:
            if b.value(part) and b.stuffed(part):
                index.setdefault(b.value(part), []).append(part)
    for chip, pad in b.nets.get(signal, []):
        if not b.stuffed(chip) or not _cd_supply(b, chip, old) or _cd_supply(b, chip, new):
            continue
        peers, rails = [], set()
        mixed = False
        for sibling in index.get(b.value(chip), ()):
            if sibling == chip:
                continue
            other = b.pin_net.get((sibling, pad))
            if not other or other == signal or _cd_family(other) != _cd_family(signal):
                continue
            matched = 0
            for key in b.nets[other]:
                if _cd_resistor(b, key[0]) != ohms:
                    continue
                rail = _cd_other(b, key)
                if not rail or _cd_family(rail) != _cd_family(old) or not _cd_supply(b, sibling, rail):
                    mixed = True
                    continue
                peers.append(f"{sibling}.{pad} 經 {key[0]} 接 {rail}")
                rails.add(rail)
                matched += 1
            if matched != 1:
                mixed = True
        if peers:
            distinct = len(rails) == len(peers) >= 2 and old not in rails and not mixed
            return chip, sorted(peers, key=_cd_natkey), distinct, distinct and new in rails
    return "", [], False, False


def _cd_test_path(a, b, gate, old):
    """Trace a grounded N-FET to a test-select input. Never pair the two halves by pin order."""
    fet = gate[0]
    if "N_MOS" not in b.prim(fet).part_name.upper():
        return ""
    names = {p: b.base_pin_name(p) for p in b.pins_of(fet)}
    if list(names.values()).count("G") > 1:
        # Some symbols drop the section numbers in B. Only use A's explicit G2/D2/S2 pairing if
        # the part, physical pin names (apart from the suffix) and nets still agree on both sides.
        value = b.value(fet)
        old_value = _cd_re.sub(r"-(?:\d+-)?GP$", "", a.value(fet))
        if not value or value not in (old_value, a.value(fet)) or set(names) != set(a.pins_of(fet)):
            return ""
        if any(a.pin_net.get(p) != b.pin_net[p] or _cd_re.sub(r"\d+$", "", a.base_pin_name(p)) != n
               for p, n in names.items()):
            return ""
        names = {p: a.base_pin_name(p) for p in names}
    section = names[gate][1:]
    terminals = {role: [p for p, n in names.items() if n == role + section] for role in "GSD"}
    if any(len(matches) != 1 for matches in terminals.values()) or b.pin_net[terminals["S"][0]] != "GND":
        return ""
    control = b.pin_net[terminals["D"][0]]
    if not any(_cd_other(b, p) == old and (_cd_resistor(b, p[0]) or 0) > 0 for p in b.nets[control]):
        return ""
    for sel in b.nets[control]:
        mux = sel[0]
        if b.base_pin_name(sel) != "SEL" or not b.stuffed(mux) or not b.value(mux).startswith("TMUX1119"):
            continue
        inputs = {b.base_pin_name(p): b.pin_net[p] for p in b.pins_of(mux)}
        # TI TMUX1119, table 7-1. SEL high selects S2.
        if inputs.get("VDD") == old and "TEST" in inputs.get("S2", "") and "S1" in inputs:
            return (f"若 {fet} 未導通，{_cd_pin(sel)} 可能被拉高，讓 {mux} 選到測試訊號"
                    f" {inputs['S2']}，漏讀 {inputs['S1']}。請在第一次讀值時確認選擇腳的電位。")
    return ""


def _cd_pull(a, b, key, old, new, index):
    ref = key[0]
    ohms = _cd_resistor(b, ref)
    signal = _cd_other(b, key)
    if not signal or signal in (old, new) or _cd_other(a, key) != signal or not ohms or ohms < 100 or len(b.nets[signal]) > 40:
        return None
    chip, lines, local, crossed = _cd_siblings(b, old, new, signal, ohms, index)
    if not chip:
        return None
    endpoints = [p for p in b.nets[signal] if p[0] != ref and b.stuffed(p[0])]
    value = f"{ohms/1000:g} kΩ" if ohms >= 1000 else f"{ohms:g} Ω"
    example = f"另外 {len(lines)} 路都用各自晶片的電源。" if local else "有其他同型晶片的同一腳經電阻接自己的電源。"
    reason = f"{ref}（{value}）另一端仍是 {signal}，接到 {_cd_list(map(_cd_pin, endpoints))}。{example}"
    summary = f"{chip} 的訊號改由另一顆晶片的電源拉高。" if crossed else f"{chip} 的訊號改由另一組電源拉高。"
    risk = f"若 {chip} 先上電、{new} 還沒供電，"
    gates = (p for p in endpoints if _cd_re.fullmatch(r"G\d*", b.base_pin_name(p)) and b.prim(p[0]))
    path = next(filter(None, (_cd_test_path(a, b, p, old) for p in gates)), "")
    if path:
        kind = "漏液" if "LEAK_DETECT" in signal.upper() else ""
        summary = f"{chip} 的{kind}測試控制線改由另一組電源拉高。"
        risk += f"控制腳尚未輸出時可能無法拉高。{path}"
    elif "SWDIO" in signal.upper():
        summary = f"{chip} 的燒錄資料線改由 {new} 拉高。"
        contacts = [_cd_pin(p) for r, _ in endpoints if _cd_re.match(r"(?:J|CN|CONN)\d", r)
                    for p in b.pins_of(r) if b.pin_net[p] == old == a.pin_net.get(p)]
        if contacts:
            reason += f"燒錄接頭 {_cd_list(contacts)} 也仍接 {old}。"
        risk += f"這顆電阻無法把資料線拉高。請確認燒錄器能否穩定連上 {chip}。"
    else:
        risk += f"這顆電阻無法把 {signal} 拉高。請量兩路電源啟動時的訊號。"
    if local:
        risk += f"若沒有核准改線，建議將 {_cd_pin(key)} 接回 {old}。"
    return "likely" if crossed else "review", summary, reason, risk, lines[:6]


_cd_rewire = {
    "E1": ("電源和地的接法改變，可能使接腳電位相反。", "確認接腳定義、極性與實際上件狀態，排除電源接地的風險。"),
    "E2": ("接腳改用不同電壓的電源。", "核對兩路電壓和該接腳允許的工作範圍。"),
    "E3": ("接腳改用另一組電源。", "即使標示電壓相同，也要確認兩路電源的開關順序和斷電狀態。"),
    "E4": ("原本有供電的腳位可能失去供電。", "沿原供電路徑核對有無漏接或漏裝。"),
}


_cd_checks = {
    "NET_SHORTED": ("原本分開的線在新版接通了。", "檢查是否刻意合併，並核對跨接的零歐姆電阻與磁珠是否要裝。"),
    "TIE_BETWEEN_RAILS": ("不同電壓的電源之間有導通路徑。", "上電前請確認跨接元件的上件設定及兩端實際電壓。"),
    "GROUND_ISLAND": ("網表中找不到這組地接回主地的路徑。", "查明是否刻意隔離，或透過晶片內部、接頭或機殼接地。"),
    "STRAP_PU_PD_BOTH": ("設定腳同時接到電源和地。", "核對兩邊的阻值和上件選項，排除零歐姆電阻同時上件。"),
    "OD_NO_PULLUP": ("訊號可能無法回到高電位。", "檢查晶片內部或外接板是否已有上拉，並量測閒置電位。"),
    "I2C_NO_PULLUP": ("匯流排可能缺少上拉電阻。", "檢查接頭另一側的上拉與實裝狀態，量測訊號上升時間。"),
    "I2C_ADDR_CONFLICT": ("同一路可能有多顆晶片使用同一位址。", "確認位址設定腳及切換器會不會讓兩顆晶片同時回應。"),
    "PULLUP_DOUBLE": ("同一條訊號經電阻接到多路電源。", "確認其中一路關閉時，另一路是否會經電阻回灌。"),
    "BOM_REF_NOT_IN_NETLIST": ("BOM 有這個位號，網表找不到。", "核對機構件、板外零件及兩份檔案的版本。"),
    "BOM_QTY_MISMATCH": ("BOM 數量與列出的位號數不同。", "核對數量、位號範圍和未上件標記。"),
    "BOM_DUP_REFDES": ("BOM 重複列出同一位號。", "確認是否為替代料或重複列入主料。"),
    "BOM_ALT_ORPHAN": ("替代料缺少對應的主料。", "核對 BOM 主料與替代料的分組。"),
}


def _cd_note(a, b, row, index):
    rule, ev = row.get("rule", ""), row.get("evidence") or {}
    hits = {p for p in ev.get("hit", []) if isinstance(p, str)} if isinstance(ev.get("hit"), list) else set()
    pins = [tuple(p.rsplit(".", 1)) for p in row.get("pins", ()) if "." in p]
    if hits:
        pins.sort(key=lambda p: _cd_pin(p) not in hits)
    refs = list(dict.fromkeys([*(p[0] for p in pins), *row.get("refdes", ())]))
    nets = row.get("nets", [])
    title = (row.get("wording") or {}).get("title", "")

    def note(level, summary, reason, action, peers=None):
        return dict(level=level, summary=summary, reason=reason, action=action, refs=refs[:8],
                    before=before, after=after, peers=peers or [])

    def connections(d):
        if not d:
            return ""
        if pins:
            return _cd_list(f"{_cd_pin(p)} → {d.pin_net[p]}" for p in pins[:8] if p in d.pin_net)
        if nets:
            return _cd_list(f"{n}（{len(d.nets[n])} 個接腳）" for n in nets[:8] if n in d.nets)
        return _cd_list(f"{r}　{d.value(r)}" for r in refs[:8] if r in d.parts)

    before, after = connections(a), connections(b)
    if rule in ("PIN_MOVED", "PINS_SWAPPED", "NET_SPLIT", "NET_MERGED", "PIN_ISOLATED"):
        focus = [p for p in pins if not hits or _cd_pin(p) in hits]
        if hits and not focus:
            return note("review", "這一組有其他接腳觸發 ERROR。", f"優先確認 {_cd_list(sorted(hits))}。", "一起核對同組接腳的走線。")
        if a and focus and all(p in a.pin_net and p in b.pin_net for p in focus):
            key = focus[0]
            old, new = a.pin_net[key], b.pin_net[key]
            if rule == "PIN_ISOLATED":
                mates = [_cd_pin(k) for k in a.nets[old] if k != key and a.stuffed(k[0])]
                if mates and not any(k != key and b.stuffed(k[0]) for k in b.nets[new]):
                    return note("likely", f"{_cd_pin(key)} 可能斷線。", f"原本接到 {_cd_list(mates)}，新版找不到其他上件接腳。",
                                "確認新版是否刻意不用這支腳，並查核未上件元件。")
            cls = ev.get("class")
            if old != new and len(focus) == 1:
                if (cls not in _cd_rewire and old not in b.nets and new not in a.nets and len(a.nets[old]) > 1
                        and set(a.nets[old]) == set(b.nets[new])):
                    return note("unlikely", "可能只是線名更改。", "兩版相連的全部接腳一致，舊名稱也已消失。",
                                "確認電源定義、外接板及上件選擇是否也維持相同。")
                if cls == "E3":
                    pull = _cd_pull(a, b, key, old, new, index)
                    if pull:
                        return note(*pull)
            if cls in _cd_rewire:
                summary, action = _cd_rewire[cls]
                return note("review" if cls == "E3" else "likely", summary,
                            ev.get("why") or title or f"{_cd_pin(key)} 從 {old} 改接到 {new}。", action)
    if rule == "MLCC_DERATING" and all(isinstance(ev.get(k), (int, float)) for k in ("stress", "required", "rated")):
        stress, need, rated = ev["stress"], ev["required"], ev["rated"]
        if stress > rated:
            summary = "估算電壓已超過電容額定耐壓。"
        else:
            summary = "電容耐壓的安全餘量低於規則要求。"
        bound = ev.get("upper_bound") or ev.get("weak")
        return note("review" if bound else "likely", summary,
                    f"兩端估計 {stress:g} V，額定 {rated:g} V，規則要求至少 {need:g} V。" +
                    ("採用上限或未確認的電壓，實際值可能更低。" if bound else ""),
                    "確認實裝電容耐壓及兩端的最大電壓。")
    if rule in ("BOM_VALUE_MISMATCH", "BOM_NETLIST_MISMATCH") and refs:
        part = refs[0]
        item = (b.bom or {}).get(part)
        if item and b.value(part):
            return note("review", f"{part} 的圖面和 BOM 規格有出入。",
                        f"圖面寫 {b.value(part)}，BOM 寫 {item.desc}。", "依實裝料號查原廠規格，確認哪一份資料需要更正。")
    if rule in _cd_checks:
        summary, action = _cd_checks[rule]
        level = "likely" if rule in ("NET_SHORTED", "TIE_BETWEEN_RAILS", "STRAP_PU_PD_BOTH") and after else "review"
        return note(level, summary, title or after or row.get("detail", "")[:280], action)
    return note("unknown", "現有資料不足以判斷是否接錯。", title or after or "缺少可核對的接腳或線名。",
                "請對照規則條件、圖面與實際上件資料，再決定是否需要修改。")


def circuit_diagnoses(a, b, rows):
    """Exactly one note per input row. All indexing stays scoped to this run."""
    index, notes = {}, []
    for row in rows:
        try:
            notes.append(_cd_note(a, b, row, index))
        except (KeyError, TypeError, ValueError, AttributeError, IndexError):
            # Incomplete metadata in one custom rule must not hide other independent errors.
            notes.append(dict(level="unknown", summary="這筆接線資料無法解析。", reason="缺少完整的接腳或線名資料。",
                              action="請依原始 ERROR 和線路圖核對。", refs=[], before="", after="", peers=[]))
    return notes
