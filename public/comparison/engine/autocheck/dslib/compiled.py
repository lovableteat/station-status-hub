"""Shape check of the compiled library, shared by the publisher (before the file goes live) and the engine (when the config
loads): a file that is not whole is refused before a board is read, instead of failing inside a rule (Codex round 1 #25)."""
from __future__ import annotations

import math
import re

COMPILED_FORMAT = "autocheck-ds-compiled"
COMPILED_VERSION = 1


def _need(ok: bool, where: str, what: str) -> None:
    if not ok:
        raise TypeError(f"datasheet 編譯檔 {where}：{what}")


def _num(v) -> bool:
    return v is None or (isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v))


def same_text(s) -> str:
    """Texts that differ only in case or blanks are the same (P2-3)."""
    return " ".join(str(s or "").split()).casefold()


def same_rx(p: str) -> str:
    """A part number regex, which the engine reads without case: letters upper, escapes (\\d is not \\D) as they are."""
    return re.sub(r"\\.|[^\\]+", lambda m: m[0] if m[0].startswith("\\") else m[0].upper(), p.strip())


def check(data) -> dict:
    _need(isinstance(data, dict) and data.get("format") == COMPILED_FORMAT, "檔頭", "不是 autocheck ds compile 產生的檔")
    _need(data.get("format_version") == COMPILED_VERSION, "檔頭",
          f"格式版本 {data.get('format_version')!r}，這版程式只認 {COMPILED_VERSION}，請重新編譯")
    for k in ("parts", "i2c", "i2c_seed"):
        _need(isinstance(data.get(k), list), k, "要是清單")
    seen = set()
    for i, p in enumerate(data["parts"], 1):
        w = f"parts 第 {i} 筆"
        _need(isinstance(p, dict) and isinstance(p.get("part_id"), str) and p["part_id"] not in seen, w, "part_id 缺或重複")
        seen.add(p["part_id"])
        _need(bool(p.get("mpn_full") or p.get("mpn_regex")), w, "沒有料號")
        re.compile(p.get("mpn_regex") or "")
        _need(isinstance(p.get("packages"), dict) and isinstance(p.get("params"), list), w, "packages / params 缺")
        for n, pk in p["packages"].items():
            _need(isinstance(pk, dict) and isinstance(pk.get("pin_set"), list) and isinstance(pk.get("pins"), dict)
                  and isinstance(pk.get("domains"), dict) and isinstance(pk.get("codes"), list), f"{w} 封裝 {n}",
                  "codes / pin_set / pins / domains 缺")
            for num, f in pk["pins"].items():
                _need(isinstance(num, str) and isinstance(f, dict) and bool(f.get("name")), f"{w} 封裝 {n} 腳 {num}", "腳名缺")
                _need(not f.get("domain") or f["domain"] in pk["domains"], f"{w} 封裝 {n} 腳 {num}", "電源域不存在")
            for did, dom in pk["domains"].items():
                _need(isinstance(dom, dict) and isinstance(dom.get("pins"), list) and bool(dom["pins"])
                      and all(x in pk["pins"] for x in dom["pins"]), f"{w} 封裝 {n} 電源域 {did}", "電源腳缺或沒簽核")
        for j, r in enumerate(p["params"], 1):
            _need(isinstance(r, dict) and bool(r.get("param")) and isinstance(r.get("pins"), list)
                  and isinstance(r.get("cond"), dict), f"{w} 參數第 {j} 列", "欄位缺")
            vc = r.get("vcc")
            _need(vc is None or (isinstance(vc, list) and len(vc) == 2 and all(_num(x) and x is not None for x in vc)),
                  f"{w} 參數第 {j} 列", "VCC 條件要是兩個數")
            _need(all(_num(r.get(c)) for c in ("min", "typ", "max", "min_ratio", "max_ratio")) and all(_num(x) for x in r["cond"].values()),
                  f"{w} 參數第 {j} 列", "數值要是有限的數")
    from ..checks.i2c_map import DS_ORIGIN, PORT_KEYS, _entry, port_regex_error
    for k in ("i2c", "i2c_seed"):
        for i, e in enumerate(data[k], 1):
            _need(isinstance(e, dict) and bool(e.get("name")) and bool(e.get("mpn")), f"{k} 第 {i} 筆", "名稱或料號缺")
            _need(isinstance(e.get("occupies") or [], list), f"{k} 第 {i} 筆", "occupies 要是清單")
            x = _entry(e, DS_ORIGIN if k == "i2c" else "內建")          # read it exactly as the engine will (Codex r2 #7)
            _need(all(a is None or 0 <= a <= 0x7F for a in [x.base, x.fixed, *x.occupies, *(x.table or {}).values()]),
                  f"{k} 第 {i} 筆", "位址要在 0x00~0x7F")
            _need(not x.occupies or x.fixed is not None, f"{k} 第 {i} 筆", "occupies 只能配固定位址 fixed（位址腳的料不寫 occupies）")
            _need(not x.occupies or (x.fixed in x.occupies and len(set(x.occupies)) == len(x.occupies)
                                     and all(type(a) is int for a in e["occupies"])),
                  f"{k} 第 {i} 筆", "occupies 要是整數、不重複、含主位址")
            _need(e.get("fmax_khz") is None or (type(e["fmax_khz"]) is int and e["fmax_khz"] > 0),
                  f"{k} 第 {i} 筆", "fmax_khz 要是大於 0 的整數")
            for key in PORT_KEYS:
                why = port_regex_error(e[key]) if key in e else ""
                _need(not why, f"{k} 第 {i} 筆", f"{key} {why}")
            _need(k == "i2c_seed" or e.get("part_id") in seen, f"{k} 第 {i} 筆", "part_id 不在 parts")
    return data
